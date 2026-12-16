// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 YurizonoMika (https://github.com/YurizonoMika)

import { Router } from 'express'
import sharp from 'sharp'
import { readdirSync, statSync, renameSync, rmSync, existsSync } from 'node:fs'
import { join, extname, resolve, sep } from 'node:path'
import { db, getSetting, setSetting, getUserSetting, setUserSetting, primaryUserId, UPLOAD_DIR } from '../db.js'
import { requireAuth, requireAdmin, hashPassword, verifyPassword, publicUser, isAdminUser, sessionUser } from '../auth.js'
import { getHomeTheme } from '../plugins.js'
import { extractSeedColor, resolveThemeSource } from '../seed.js'
import { pageUsername } from '../scope.js'
import { themeExists } from '../themes.js'
import { resetNintendoConfig, getNintendoServerConfig, setNintendoServerConfig } from '../nintendo.js'
import {
  getStorageOverview,
  listUploadEntries,
  deleteUploadFiles,
  cleanOrphanUploads,
  clearPluginStorage,
  vacuumDatabase,
} from '../storage.js'

const router = Router()

/** Admin may act on another user via ?userId=; everyone else acts on themselves. */
function targetUser(req) {
  if (isAdminUser(req.user) && req.query.userId) {
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(req.query.userId))
    if (u) return u
  }
  return req.user
}

function userIntegrations(userId) {
  return getUserSetting(userId, 'integrations', {})
}

/** Per-user homepage banner / welcome copy (falls back to site settings on the client). */
export function userHomepage(userId) {
  const hp = getUserSetting(userId, 'homepage', {})
  return {
    banner: hp?.banner || '',
    subtitle: hp?.subtitle || '',
    description: hp?.description || '',
  }
}

export function publicProfileFor(user) {
  if (!user) return null
  return {
    id: user.id,
    display_name: user.display_name,
    username: user.username,
    avatar: user.avatar,
    bio: user.bio,
    // email is private — never exposed on public profiles
    role: user.role,
    links: getUserSetting(user.id, 'links', []),
    tags: getUserSetting(user.id, 'tags', []),
  }
}

function buildPublic(profileUser) {
  const integrations = profileUser ? userIntegrations(profileUser.id) : {}
  return {
    site: getSetting('site', {}),
    profile: publicProfileFor(profileUser),
    homepage: profileUser ? userHomepage(profileUser.id) : { banner: '', subtitle: '', description: '' },
    categories: profileUser ? getUserSetting(profileUser.id, 'categories', []) : [],
    integrations: {
      github: { username: integrations.github?.username || '' },
      steam: { steamId: integrations.steam?.steamId || '' },
      nintendo: { friendCode: integrations.nintendo?.friendCode || '' },
    },
  }
}

// public: site + a user's public profile (defaults to the site owner)
router.get('/public', (req, res) => {
  const username = pageUsername(req)
  let user
  if (username) {
    user = db.prepare('SELECT * FROM users WHERE username = ?').get(String(username))
  } else {
    user = db.prepare('SELECT * FROM users WHERE id = ?').get(primaryUserId())
  }
  if (!user) {
    return res.json({
      site: getSetting('site', {}),
      profile: null,
      homepage: { banner: '', subtitle: '', description: '' },
      categories: [],
      integrations: {},
    })
  }
  const data = buildPublic(user)
  if (req.query.includeHomeTheme === '1') {
    const id = getUserSetting(user.id, 'homepage', {})?.homeThemeId
    res.set('Cache-Control', 'private, no-store')
    const theme = getHomeTheme(user.id, id, sessionUser(req)?.id === user.id)
    data.homeTheme = theme
      ? { ...theme, options: getUserSetting(user.id, 'home_theme_options', {})?.[id] || {} }
      : null
  }
  res.json(data)
})

router.get('/', requireAuth, (req, res) => {
  const target = targetUser(req)
  res.json({
    site: getSetting('site', {}),
    integrations: userIntegrations(target.id),
    links: getUserSetting(target.id, 'links', []),
    tags: getUserSetting(target.id, 'tags', []),
    categories: getUserSetting(target.id, 'categories', []),
    theme: getUserSetting(target.id, 'theme', ''),
    themeOptions: getUserSetting(target.id, 'theme_options', {}),
    profile: publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(target.id)),
    homepage: {
      ...userHomepage(target.id),
      homeThemeId: getUserSetting(target.id, 'homepage', {})?.homeThemeId || '',
    },
    isAdmin: isAdminUser(req.user),
    nintendoServer: isAdminUser(req.user) ? getNintendoServerConfig() : undefined,
  })
})

// per-user homepage banner / welcome copy
router.put('/homepage', requireAuth, (req, res) => {
  const target = targetUser(req)
  const { banner, subtitle, description, homeThemeId } = req.body || {}
  const current = getUserSetting(target.id, 'homepage', {})
  if (homeThemeId !== undefined && homeThemeId !== '' &&
      (typeof homeThemeId !== 'string' || !getHomeTheme(target.id, homeThemeId, true))) {
    return res.status(400).json({ error: '主屏幕主题不存在或未启用' })
  }
  const next = {
    homeThemeId: homeThemeId ?? current.homeThemeId ?? '',
    banner: banner !== undefined ? String(banner || '') : current.banner || '',
    subtitle: subtitle !== undefined ? String(subtitle || '') : current.subtitle || '',
    description: description !== undefined ? String(description || '') : current.description || '',
  }
  res.json({ homepage: setUserSetting(target.id, 'homepage', next) })
})

// per-user saved options for an installed home-theme plugin
router.put('/home-theme-options', requireAuth, (req, res) => {
  const target = targetUser(req)
  const { themeId, options } = req.body || {}
  if (typeof themeId !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(themeId)) {
    return res.status(400).json({ error: '无效的主屏幕主题 id' })
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    return res.status(400).json({ error: 'options 必须是 JSON 对象' })
  }
  const serialized = JSON.stringify(options)
  if (Buffer.byteLength(serialized, 'utf8') > 16 * 1024) {
    return res.status(400).json({ error: '主屏幕主题配置大小不能超过 16 KiB' })
  }
  const current = getUserSetting(target.id, 'home_theme_options', {})
  const safeCurrent = current && typeof current === 'object' && !Array.isArray(current) ? current : {}
  const parsed = JSON.parse(serialized)
  const next = { ...safeCurrent, [themeId]: parsed }
  setUserSetting(target.id, 'home_theme_options', next)
  res.json({ options: parsed })
})

// server-level nxapi provider config (owner only)
router.put('/nintendo-server', requireAuth, requireAdmin, (req, res) => {
  res.json({ nintendoServer: setNintendoServerConfig(req.body || {}) })
})

// site-wide appearance (owner only)
router.put('/site', requireAuth, requireAdmin, async (req, res) => {
  const current = getSetting('site', {})
  const next = { ...current, ...(req.body || {}) }
  if (next.themeMode === 'dynamic') {
    const source = resolveThemeSource(next)
    const seed = source ? await extractSeedColor(source) : null
    if (seed) next.themeSeedColor = seed
    else delete next.themeSeedColor
  } else {
    delete next.themeSeedColor
  }
  res.json({ site: setSetting('site', next) })
})

router.put('/integrations', requireAuth, (req, res) => {
  const target = targetUser(req)
  const current = userIntegrations(target.id)
  const incoming = req.body || {}
  const next = { ...current }
  for (const key of ['github', 'steam']) {
    if (incoming[key]) next[key] = { ...(current[key] || {}), ...incoming[key] }
  }
  if (incoming.nintendo) {
    const n = incoming.nintendo
    next.nintendo = {
      ...(current.nintendo || {}),
      friendCode: n.friendCode ?? current.nintendo?.friendCode ?? '',
      games: Array.isArray(n.games) ? n.games : current.nintendo?.games || [],
    }
    if (isAdminUser(req.user)) {
      const creds = {}
      for (const k of ['zncaApiUrl', 'clientId', 'clientSecret', 'provider', 'remoteConfig', 'configUrl']) {
        if (n[k] !== undefined) creds[k] = n[k]
      }
      if (Object.keys(creds).length) setNintendoServerConfig(creds)
    }
  }
  setUserSetting(target.id, 'integrations', next)
  resetNintendoConfig()
  res.json({
    integrations: next,
    nintendoServer: isAdminUser(req.user) ? getNintendoServerConfig() : undefined,
  })
})

router.put('/links', requireAuth, (req, res) => {
  const target = targetUser(req)
  const links = Array.isArray(req.body?.links) ? req.body.links : []
  res.json({ links: setUserSetting(target.id, 'links', links) })
})

router.put('/tags', requireAuth, (req, res) => {
  const target = targetUser(req)
  const tags = Array.isArray(req.body?.tags) ? req.body.tags : []
  res.json({ tags: setUserSetting(target.id, 'tags', tags) })
})

// per-user theme (each user applies a theme to their own pages/plugins)
router.put('/theme', requireAuth, (req, res) => {
  const target = targetUser(req)
  const id = String(req.body?.theme || '').trim()
  if (id && !themeExists(id)) return res.status(400).json({ error: '主题不存在' })
  setUserSetting(target.id, 'theme', id)
  if (req.body && req.body.options && typeof req.body.options === 'object') {
    const clean = {}
    for (const [k, v] of Object.entries(req.body.options)) {
      if (!/^[a-z0-9-]+$/i.test(k)) continue
      clean[k] = typeof v === 'boolean' || typeof v === 'number' ? v : String(v ?? '').slice(0, 300)
    }
    setUserSetting(target.id, 'theme_options', clean)
  }
  res.json({ theme: id, themeOptions: getUserSetting(target.id, 'theme_options', {}) })
})

// per-user blog categories (each user manages their own)
router.put('/categories', requireAuth, (req, res) => {
  const target = targetUser(req)
  const raw = Array.isArray(req.body?.categories) ? req.body.categories : []
  const categories = [...new Set(raw.map((c) => String(c).trim()).filter(Boolean))]
  res.json({ categories: setUserSetting(target.id, 'categories', categories) })
})

router.put('/profile', requireAuth, (req, res) => {
  const target = targetUser(req)
  const { display_name, email, avatar, bio } = req.body || {}
  db.prepare(`UPDATE users SET display_name = ?, email = ?, avatar = ?, bio = ? WHERE id = ?`).run(
    display_name ?? target.display_name,
    email ?? target.email,
    avatar ?? target.avatar,
    bio ?? target.bio,
    target.id
  )
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(target.id)
  res.json({ profile: publicUser(user) })
})

// self-service account changes
router.put('/account', requireAuth, (req, res) => {
  const { username, currentPassword, newPassword } = req.body || {}
  const user = req.user

  if (newPassword) {
    if (!currentPassword || !verifyPassword(currentPassword, user.password_hash)) {
      return res.status(400).json({ error: '当前密码不正确' })
    }
    if (String(newPassword).length < 6) {
      return res.status(400).json({ error: '新密码至少需要 6 位' })
    }
  }

  const nextUsername = username?.trim() || user.username
  if (nextUsername !== user.username) {
    if (!/^[A-Za-z0-9_-]{3,32}$/.test(nextUsername)) {
      return res.status(400).json({ error: '用户名格式不正确' })
    }
    const exists = db
      .prepare('SELECT id FROM users WHERE username = ? AND id != ?')
      .get(nextUsername, user.id)
    if (exists) return res.status(409).json({ error: '用户名已被占用' })
  }

  db.prepare(`UPDATE users SET username = ?, password_hash = ? WHERE id = ?`).run(
    nextUsername,
    newPassword ? hashPassword(newPassword) : user.password_hash,
    user.id
  )
  const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id)
  res.json({ profile: publicUser(updated) })
})

/* ---------------- storage ---------------- */

router.get('/storage', requireAuth, (req, res) => {
  const isAdmin = isAdminUser(req.user)
  const targetId = isAdmin && req.query.userId ? Number(req.query.userId) : req.user.id
  res.json(getStorageOverview({ userId: targetId, isAdmin }))
})

router.get('/storage/files', requireAuth, requireAdmin, (req, res) => {
  res.json(
    listUploadEntries({
      orphan: req.query.orphan === '1' || req.query.orphan === 'true',
      query: req.query.q,
      type: req.query.type,
      sort: req.query.sort,
      offset: req.query.offset,
      limit: req.query.limit,
    })
  )
})

router.delete('/storage/file', requireAuth, requireAdmin, (req, res) => {
  const result = deleteUploadFiles([req.query.path])
  if (!result.removed) return res.status(404).json({ error: '文件不存在或无法删除' })
  res.json({ ...result, storage: getStorageOverview({ isAdmin: true }) })
})

router.post('/storage/files/delete', requireAuth, requireAdmin, (req, res) => {
  const paths = req.body?.paths
  if (!Array.isArray(paths) || !paths.length) return res.status(400).json({ error: '请选择要删除的文件' })
  if (paths.length > 200) return res.status(400).json({ error: '一次最多删除 200 个文件' })
  const result = deleteUploadFiles(paths)
  res.json({ ...result, storage: getStorageOverview({ isAdmin: true }) })
})

router.post('/storage/clean-orphans', requireAuth, requireAdmin, (req, res) => {
  const result = cleanOrphanUploads()
  res.json({ ...result, storage: getStorageOverview({ isAdmin: true }) })
})

router.post('/storage/vacuum', requireAuth, requireAdmin, (req, res) => {
  const result = vacuumDatabase()
  res.json({ ...result, storage: getStorageOverview({ isAdmin: true }) })
})

router.post('/storage/plugin/:id/clear', requireAuth, requireAdmin, (req, res) => {
  try {
    const owner = req.query.username
      ? db.prepare('SELECT id FROM users WHERE username = ?').get(String(req.query.username))
      : { id: primaryUserId() }
    const result = clearPluginStorage(owner?.id ?? primaryUserId(), req.params.id)
    res.json({ ...result, storage: getStorageOverview({ isAdmin: true }) })
  } catch (err) {
    res.status(400).json({ error: String(err.message || err) })
  }
})

/* ---------------- image compression ---------------- */

const COMPRESS_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.avif'])
// never touch the gallery (the gallery plugin keeps its own storage outside
// uploads; this also guards a/the folder if one is ever placed in uploads)
const GALLERY_RE = /(^|\/)(gallery|图库)(\/|$)/i

function walkImages(dir, prefix, out) {
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue
    const abs = join(dir, entry.name)
    const rel = prefix ? prefix + '/' + entry.name : entry.name
    if (entry.isDirectory()) {
      walkImages(abs, rel, out)
      continue
    }
    if (!entry.isFile() || GALLERY_RE.test(rel)) continue
    if (!COMPRESS_EXT.has(extname(entry.name).toLowerCase())) continue
    try {
      out.push({ path: rel, size: statSync(abs).size })
    } catch {
      /* ignore */
    }
  }
}

function safeUploadPath(rel) {
  const clean = String(rel || '').replace(/\\/g, '/')
  if (!clean || clean.includes('..')) return null
  const base = resolve(UPLOAD_DIR)
  const abs = resolve(base, clean)
  if (abs !== base && !abs.startsWith(base + sep)) return null
  return abs
}

/** Re-encode an image in place with high-quality settings. Returns sizes. */
async function compressInPlace(abs) {
  const ext = extname(abs).toLowerCase()
  const before = statSync(abs).size
  const tmp = abs + '.compress-' + process.pid + '-' + Date.now()
  let pipeline = sharp(abs).rotate()
  if (ext === '.jpg' || ext === '.jpeg') {
    pipeline = pipeline.jpeg({ quality: 85, mozjpeg: true })
  } else if (ext === '.png') {
    pipeline = pipeline.png({ compressionLevel: 9, palette: true, quality: 92, effort: 7, dither: 1 })
  } else if (ext === '.webp') {
    pipeline = pipeline.webp({ quality: 88, effort: 4 })
  } else if (ext === '.avif') {
    pipeline = pipeline.avif({ quality: 60, effort: 4 })
  } else {
    return { compressed: false, before, after: before }
  }
  try {
    await pipeline.toFile(tmp)
    const after = statSync(tmp).size
    // only replace when it actually helps, and never grow the file
    if (after > 0 && after < before) {
      renameSync(tmp, abs)
      return { compressed: true, before, after }
    }
    rmSync(tmp, { force: true })
    return { compressed: false, before, after: before }
  } catch (err) {
    rmSync(tmp, { force: true })
    throw err
  }
}

router.get('/storage/compressible', requireAuth, requireAdmin, (req, res) => {
  const files = []
  walkImages(UPLOAD_DIR, '', files)
  res.json({
    files,
    total: files.length,
    bytes: files.reduce((sum, f) => sum + f.size, 0),
  })
})

router.post('/storage/compress-image', requireAuth, requireAdmin, async (req, res) => {
  const rel = String((req.body && req.body.path) || '')
  const abs = safeUploadPath(rel)
  if (!abs) return res.status(400).json({ error: '无效路径' })
  if (!existsSync(abs)) return res.status(404).json({ error: '文件不存在' })
  if (!COMPRESS_EXT.has(extname(abs).toLowerCase()) || GALLERY_RE.test(rel)) {
    return res.status(400).json({ error: '该文件不支持压缩' })
  }
  try {
    const result = await compressInPlace(abs)
    res.json({ ok: true, path: rel, ...result })
  } catch (err) {
    res.status(400).json({ error: String(err.message || err) })
  }
})

export default router
