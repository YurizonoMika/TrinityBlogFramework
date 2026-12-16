// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 YurizonoMika (https://github.com/YurizonoMika)

import { Router } from 'express'
import multer from 'multer'
import AdmZip from 'adm-zip'
import crypto from 'node:crypto'
import os from 'node:os'
import {
  readdirSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  existsSync,
  statSync,
  rmSync,
} from 'node:fs'
import { join, relative, dirname, extname } from 'node:path'
import { db, allSettings, setSetting, UPLOAD_DIR, DATA_DIR, migrateLegacyUserData } from '../db.js'
import { requireAuth, requireAdmin } from '../auth.js'
import { resetCache } from '../nintendo.js'
import { PLUGINS_DIR, pluginType, reloadAllPlugins } from '../plugins.js'
import { SDK_VERSION, compareSemver } from '../sdk.js'

const router = Router()
const APP_ID = 'trinity-blog-framework'
const BACKUP_VERSION = 2
const TTL_MS = 20 * 60 * 1000
const BACKUP_TMP_DIR = join(os.tmpdir(), 'trinity-backup')
mkdirSync(BACKUP_TMP_DIR, { recursive: true })

const INCOMPRESSIBLE_EXTS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.gif',
  '.avif',
  '.mp3',
  '.mp4',
  '.webm',
  '.ogg',
  '.woff',
  '.woff2',
  '.zip',
  '.gz',
  '.br',
  '.pdf',
])

const MANAGED_DATA_DIRS = new Set(['users', 'themes', 'plugin-data', 'plugins'])

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    mkdirSync(BACKUP_TMP_DIR, { recursive: true })
    cb(null, BACKUP_TMP_DIR)
  },
  filename: (_req, _file, cb) => {
    cb(null, `upload-${Date.now()}-${crypto.randomBytes(6).toString('hex')}.zip`)
  },
})

const upload = multer({
  storage,
  limits: { fileSize: 500 * 1024 * 1024 },
})

/** Active export jobs and inspected import staging records. */
const exportJobs = new Map()
const stagedImports = new Map()

function safeRemoveFile(filePath) {
  if (!filePath) return
  try {
    rmSync(filePath, { force: true })
  } catch {
    /* ignore */
  }
}

setInterval(() => {
  const now = Date.now()
  for (const [id, job] of exportJobs) {
    if (job.downloading) continue
    if (now - job.createdAt > TTL_MS) {
      safeRemoveFile(job.filePath)
      exportJobs.delete(id)
    }
  }
  for (const [token, rec] of stagedImports) {
    if (now - rec.createdAt > TTL_MS) {
      safeRemoveFile(rec.filePath)
      stagedImports.delete(token)
    }
  }
}, 5 * 60 * 1000).unref?.()

function decodeOriginalName(raw) {
  const s = String(raw || 'backup.zip')
  try {
    const decoded = Buffer.from(s, 'latin1').toString('utf8')
    return decoded.includes('\uFFFD') ? s : decoded
  } catch {
    return s
  }
}

function safeJoin(base, rel) {
  if (!rel || rel.includes('..')) return null
  const clean = rel.replace(/^\/+/, '')
  if (!clean) return null
  const parts = clean.split('/').filter(Boolean)
  if (parts.some((p) => p === '.' || p === '..')) return null
  return join(base, ...parts)
}

function emptyDirContents(dir) {
  if (!existsSync(dir)) return
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    try {
      rmSync(join(dir, entry.name), { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  }
}

function isProtectedDbFile(name) {
  return name.startsWith('homepage.db') || name.startsWith('.')
}

function walkTree(baseDir, zipPrefix, category, out) {
  if (!existsSync(baseDir)) return
  for (const entry of readdirSync(baseDir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue
    const full = join(baseDir, entry.name)
    const zipPath = `${zipPrefix}/${entry.name}`
    if (entry.isDirectory()) {
      walkTree(full, zipPath, category, out)
    } else if (entry.isFile()) {
      try {
        const st = statSync(full)
        out.push({ full, zipPath, size: st.size, category })
      } catch {
        /* skip unreadable file */
      }
    }
  }
}

function parseJsonSafe(raw, fallback = null) {
  try {
    return JSON.parse(raw)
  } catch {
    return fallback
  }
}

function estimateCompressedSize(size, name) {
  const ext = extname(name).toLowerCase()
  const ratio = INCOMPRESSIBLE_EXTS.has(ext) ? 1.0 : 0.35
  return Math.round(size * ratio) + 96
}

/** Collect all database tables, disk trees, summary metadata, and size estimates. */
function collectBackupPlan() {
  const settings = allSettings()
  delete settings._jwt_secret // keep each site's own session secret

  const users = db.prepare('SELECT * FROM users ORDER BY id').all()
  const userSettings = db.prepare('SELECT * FROM user_settings ORDER BY user_id, key').all()
  const posts = db.prepare('SELECT * FROM posts ORDER BY id').all()
  const moments = db.prepare('SELECT * FROM moments ORDER BY id').all()
  const cards = db.prepare('SELECT * FROM cards ORDER BY user_id, position').all()
  const notifications = db.prepare('SELECT * FROM notifications ORDER BY id').all()
  const notificationReads = db
    .prepare('SELECT * FROM notification_reads ORDER BY notification_id, user_id')
    .all()

  const files = []
  try {
    walkTree(UPLOAD_DIR, 'uploads', 'uploads', files)
  } catch {
    /* ignore */
  }
  try {
    walkTree(join(DATA_DIR, 'users'), 'userdata/users', 'plugins', files)
  } catch {
    /* ignore */
  }
  try {
    walkTree(join(DATA_DIR, 'themes'), 'userdata/themes', 'themes', files)
  } catch {
    /* ignore */
  }
  try {
    walkTree(join(DATA_DIR, 'plugin-data'), 'userdata/plugin-data', 'pluginData', files)
  } catch {
    /* ignore */
  }

  // Extra data files directly under DATA_DIR (e.g. nxapi-config.json), excluding DB & managed trees
  try {
    if (existsSync(DATA_DIR)) {
      for (const entry of readdirSync(DATA_DIR, { withFileTypes: true })) {
        if (isProtectedDbFile(entry.name) || MANAGED_DATA_DIRS.has(entry.name)) continue
        const full = join(DATA_DIR, entry.name)
        const zipPath = `userdata/extra/${entry.name}`
        if (entry.isDirectory()) {
          walkTree(full, zipPath, 'other', files)
        } else if (entry.isFile()) {
          try {
            const st = statSync(full)
            files.push({ full, zipPath, size: st.size, category: 'other' })
          } catch {
            /* skip */
          }
        }
      }
    }
  } catch {
    /* ignore */
  }

  // Legacy PLUGINS_DIR (if any files remain)
  try {
    if (existsSync(PLUGINS_DIR) && readdirSync(PLUGINS_DIR).length) {
      walkTree(PLUGINS_DIR, 'plugins', 'plugins', files)
    }
  } catch {
    /* ignore */
  }

  // Extract metadata lists for themes / plugins / miniapps
  const themesList = []
  const pluginsList = []
  const miniappsList = []

  for (const f of files) {
    const themeMatch = f.zipPath.match(/^userdata\/themes\/([^/]+)\/theme\.json$/)
    if (themeMatch) {
      try {
        const meta = parseJsonSafe(readFileSync(f.full, 'utf-8'), {})
        themesList.push({
          id: String(meta?.id || themeMatch[1]),
          name: String(meta?.name || themeMatch[1]),
          version: String(meta?.version || ''),
        })
      } catch {
        /* ignore */
      }
      continue
    }

    const userPluginMatch = f.zipPath.match(/^userdata\/users\/([^/]+)\/plugins\/([^/]+)\/plugin\.json$/)
    const legacyPluginMatch = !userPluginMatch && f.zipPath.match(/^plugins\/([^/]+)\/plugin\.json$/)
    const m = userPluginMatch || legacyPluginMatch
    if (m) {
      try {
        const manifest = parseJsonSafe(readFileSync(f.full, 'utf-8'), {})
        const id = String(manifest?.id || (userPluginMatch ? userPluginMatch[2] : legacyPluginMatch[1]))
        const type = pluginType(manifest || {})
        const item = {
          id,
          name: String(manifest?.name || id),
          version: String(manifest?.version || ''),
          type,
          ownerId: userPluginMatch ? Number(userPluginMatch[1]) || userPluginMatch[1] : null,
        }
        if (type === 'miniapp') miniappsList.push(item)
        else pluginsList.push(item)
      } catch {
        /* ignore */
      }
    }
  }

  const breakdown = {
    uploads: { files: 0, bytes: 0 },
    themes: { files: 0, bytes: 0 },
    plugins: { files: 0, bytes: 0 },
    pluginData: { files: 0, bytes: 0 },
    other: { files: 0, bytes: 0 },
  }

  let totalRawBytes = 0
  let estimatedZipBytes = 0
  for (const f of files) {
    totalRawBytes += f.size
    estimatedZipBytes += estimateCompressedSize(f.size, f.zipPath)
    const bucket = breakdown[f.category] || breakdown.other
    bucket.files += 1
    bucket.bytes += f.size
  }

  const site = settings.site && typeof settings.site === 'object' ? settings.site : {}
  const summary = {
    siteTitle: String(site.title || ''),
    siteSubtitle: String(site.subtitle || ''),
    counts: {
      users: users.length,
      posts: posts.length,
      publishedPosts: posts.filter((p) => p.status === 'published').length,
      draftPosts: posts.filter((p) => p.status !== 'published').length,
      moments: moments.length,
      cards: cards.length,
      notifications: notifications.length,
      notificationReads: notificationReads.length,
      siteSettings: Object.keys(settings).length,
      userSettings: userSettings.length,
      themes: themesList.length,
      plugins: pluginsList.length,
      miniapps: miniappsList.length,
      uploadFiles: breakdown.uploads.files,
      uploadBytes: breakdown.uploads.bytes,
      sharedPluginDataFiles: breakdown.pluginData.files,
      otherDataFiles: breakdown.other.files,
      totalFiles: files.length,
    },
    themesList,
    pluginsList,
    miniappsList,
    totalRawBytes,
  }

  const backup = {
    app: APP_ID,
    version: BACKUP_VERSION,
    sdkVersion: SDK_VERSION,
    exportedAt: new Date().toISOString(),
    summary,
    data: {
      settings,
      users,
      userSettings,
      posts,
      moments,
      cards,
      notifications,
      notificationReads,
    },
  }

  const dataJsonBuf = Buffer.from(JSON.stringify(backup, null, 2), 'utf-8')
  totalRawBytes += dataJsonBuf.length
  estimatedZipBytes += Math.round(dataJsonBuf.length * 0.35) + 512

  return {
    backup,
    dataJsonBuf,
    files,
    breakdown,
    totalRawBytes,
    estimatedZipBytes,
  }
}

const PHASE_LABELS = {
  uploads: '正在打包上传文件…',
  themes: '正在打包主题资源…',
  plugins: '正在打包插件与小程序…',
  pluginData: '正在打包共享插件数据…',
  other: '正在打包其他站点数据…',
}

function publicJob(job) {
  return {
    id: job.id,
    status: job.status,
    phase: job.phase,
    progress: job.progress,
    processedFiles: job.processedFiles,
    totalFiles: job.totalFiles,
    processedBytes: job.processedBytes,
    totalRawBytes: job.totalRawBytes,
    estimatedZipBytes: job.estimatedZipBytes,
    finalBytes: job.finalBytes,
    filename: job.filename,
    error: job.error,
    breakdown: job.breakdown,
  }
}

function yieldTick() {
  return new Promise((resolve) => setImmediate(resolve))
}

async function runExportJob(job, plan) {
  try {
    const zip = new AdmZip()
    job.phase = '正在导出数据库记录…'
    job.progress = 0.03
    zip.addFile('data.json', plan.dataJsonBuf)
    job.processedBytes += plan.dataJsonBuf.length
    job.progress = plan.files.length ? 0.05 : 0.8

    let batchBytes = 0
    for (let i = 0; i < plan.files.length; i++) {
      if (job.cancelled) {
        safeRemoveFile(job.filePath)
        exportJobs.delete(job.id)
        return
      }
      const f = plan.files[i]
      job.phase = PHASE_LABELS[f.category] || '正在打包站点文件…'
      try {
        zip.addFile(f.zipPath, readFileSync(f.full))
      } catch {
        /* skip unreadable file */
      }
      job.processedFiles = i + 1
      job.processedBytes += f.size
      batchBytes += f.size
      job.progress = 0.05 + 0.75 * ((i + 1) / plan.files.length)

      if ((i + 1) % 12 === 0 || batchBytes >= 4 * 1024 * 1024) {
        batchBytes = 0
        await yieldTick()
      }
    }

    if (job.cancelled) {
      safeRemoveFile(job.filePath)
      exportJobs.delete(job.id)
      return
    }

    job.phase = '正在写入备份压缩包…'
    job.progress = 0.85
    await yieldTick()

    await zip.writeZipPromise(job.filePath)

    if (job.cancelled) {
      safeRemoveFile(job.filePath)
      exportJobs.delete(job.id)
      return
    }

    job.finalBytes = statSync(job.filePath).size
    job.progress = 1
    job.phase = '打包完成'
    job.status = 'ready'
  } catch (err) {
    safeRemoveFile(job.filePath)
    job.status = 'error'
    job.error = String(err?.message || err || '打包失败')
    job.phase = '打包失败'
  }
}

/** Inspect a backup zip on disk and build preview metadata without mutating site state. */
function inspectBackupZip(filePath, filename, zipBytes) {
  let zip
  try {
    zip = new AdmZip(filePath)
  } catch {
    throw new Error('无效的 zip 文件')
  }

  const entry = zip.getEntry('data.json')
  if (!entry) throw new Error('压缩包内缺少 data.json')

  let backup
  try {
    backup = JSON.parse(entry.getData().toString('utf-8'))
  } catch {
    throw new Error('data.json 解析失败')
  }
  if (!backup || backup.app !== APP_ID || !backup.data) {
    throw new Error('不是本软件的备份文件')
  }

  const data = backup.data
  const settings = data.settings && typeof data.settings === 'object' ? data.settings : {}
  const users = Array.isArray(data.users) ? data.users : []
  const userSettings = Array.isArray(data.userSettings) ? data.userSettings : []
  const posts = Array.isArray(data.posts) ? data.posts : []
  const moments = Array.isArray(data.moments) ? data.moments : []
  const cards = Array.isArray(data.cards) ? data.cards : []
  const notifications = Array.isArray(data.notifications) ? data.notifications : []

  const themesList = []
  const pluginsList = []
  const miniappsList = []
  let uploadFiles = 0
  let uploadBytes = 0
  let sharedPluginDataFiles = 0
  let otherDataFiles = 0
  let totalFiles = 0

  for (const item of zip.getEntries()) {
    if (item.isDirectory) continue
    const name = item.entryName
    if (name === 'data.json') continue
    totalFiles++
    const size = Number(item.header?.size || 0)

    if (name.startsWith('uploads/')) {
      uploadFiles++
      uploadBytes += size
      continue
    }
    if (name.startsWith('userdata/plugin-data/')) {
      sharedPluginDataFiles++
      continue
    }
    if (name.startsWith('userdata/extra/')) {
      otherDataFiles++
      continue
    }

    const themeMatch = name.match(/^userdata\/themes\/([^/]+)\/theme\.json$/)
    if (themeMatch) {
      const meta = parseJsonSafe(item.getData().toString('utf-8'), {})
      themesList.push({
        id: String(meta?.id || themeMatch[1]),
        name: String(meta?.name || themeMatch[1]),
        version: String(meta?.version || ''),
      })
      continue
    }

    const userPluginMatch = name.match(/^userdata\/users\/([^/]+)\/plugins\/([^/]+)\/plugin\.json$/)
    const legacyPluginMatch = !userPluginMatch && name.match(/^plugins\/([^/]+)\/plugin\.json$/)
    const m = userPluginMatch || legacyPluginMatch
    if (m) {
      const manifest = parseJsonSafe(item.getData().toString('utf-8'), {})
      const id = String(manifest?.id || (userPluginMatch ? userPluginMatch[2] : legacyPluginMatch[1]))
      const type = pluginType(manifest || {})
      const record = {
        id,
        name: String(manifest?.name || id),
        version: String(manifest?.version || ''),
        type,
        ownerId: userPluginMatch ? Number(userPluginMatch[1]) || userPluginMatch[1] : null,
      }
      if (type === 'miniapp') miniappsList.push(record)
      else pluginsList.push(record)
    }
  }

  const backupVersion = Number(backup.version || 1)
  const sdkVersion = backup.sdkVersion ? String(backup.sdkVersion) : null
  const warnings = []
  if (backupVersion < BACKUP_VERSION) {
    warnings.push('该备份来自旧版导出格式（v1），导入时会自动兼容并保留现有空缺字段的默认值。')
  }
  if (sdkVersion && compareSemver(sdkVersion, SDK_VERSION) > 0) {
    warnings.push(`备份来自更高版本框架（SDK ${sdkVersion}，当前 ${SDK_VERSION}），部分新特性可能无法完全生效。`)
  }

  const siteRaw = settings.site && typeof settings.site === 'object' ? settings.site : {}
  const preview = {
    filename,
    zipBytes,
    backupVersion,
    sdkVersion,
    currentSdkVersion: SDK_VERSION,
    exportedAt: backup.exportedAt || null,
    site: {
      title: String(siteRaw.title || ''),
      subtitle: String(siteRaw.subtitle || ''),
      hasLogo: Boolean(siteRaw.logo),
      hasFavicon: Boolean(siteRaw.favicon),
    },
    counts: {
      users: users.length,
      posts: posts.length,
      publishedPosts: posts.filter((p) => p.status === 'published').length,
      draftPosts: posts.filter((p) => p.status !== 'published').length,
      moments: moments.length,
      cards: cards.length,
      notifications: notifications.length,
      siteSettings: Object.keys(settings).filter((k) => k !== '_jwt_secret').length,
      userSettings: userSettings.length,
      themes: themesList.length,
      plugins: pluginsList.length,
      miniapps: miniappsList.length,
      uploadFiles,
      uploadBytes,
      sharedPluginDataFiles,
      otherDataFiles,
      totalFiles,
    },
    usersList: users.slice(0, 20).map((u) => ({
      username: String(u.username || ''),
      displayName: String(u.display_name || ''),
      role: String(u.role || 'user'),
    })),
    themesList,
    pluginsList,
    miniappsList,
    warnings,
  }

  return { zip, backup, preview }
}

/** Restore entire site state from an open AdmZip + parsed data.json. */
function restoreBackupFromZip(zip, backup) {
  const {
    settings = {},
    users = [],
    userSettings = [],
    posts = [],
    moments = [],
    cards = [],
    notifications = [],
    notificationReads = [],
  } = backup.data

  db.exec('BEGIN')
  try {
    db.exec('DELETE FROM notification_reads')
    db.exec('DELETE FROM notifications')
    db.exec('DELETE FROM moments')
    db.exec('DELETE FROM posts')
    db.exec('DELETE FROM cards')
    db.exec('DELETE FROM user_settings')
    db.exec("DELETE FROM settings WHERE key != '_jwt_secret'")
    db.exec('DELETE FROM users')

    let siteSettingsCount = 0
    for (const [key, value] of Object.entries(settings)) {
      if (key === '_jwt_secret') continue
      setSetting(key, value)
      siteSettingsCount++
    }

    const insUser = db.prepare(
      `INSERT INTO users (id, username, password_hash, display_name, email, avatar, bio, role, permissions, plugin_permissions, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    for (const u of users) {
      insUser.run(
        u.id,
        u.username,
        u.password_hash,
        u.display_name || '',
        u.email || '',
        u.avatar || '',
        u.bio || '',
        u.role || 'user',
        typeof u.permissions === 'string' ? u.permissions : JSON.stringify(u.permissions || {}),
        typeof u.plugin_permissions === 'string'
          ? u.plugin_permissions
          : JSON.stringify(u.plugin_permissions || []),
        u.created_at || new Date().toISOString()
      )
    }

    const insUserSetting = db.prepare(
      'INSERT OR REPLACE INTO user_settings (user_id, key, value) VALUES (?, ?, ?)'
    )
    for (const s of userSettings) {
      if (s == null || s.user_id == null || !s.key) continue
      insUserSetting.run(s.user_id, s.key, typeof s.value === 'string' ? s.value : JSON.stringify(s.value))
    }

    const insPost = db.prepare(
      `INSERT INTO posts (id, title, slug, summary, content, cover, tags, category, status, author_id, views, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    for (const p of posts) {
      insPost.run(
        p.id,
        p.title,
        p.slug,
        p.summary || '',
        p.content || '',
        p.cover || '',
        typeof p.tags === 'string' ? p.tags : JSON.stringify(p.tags || []),
        p.category || '',
        p.status || 'published',
        p.author_id ?? null,
        p.views || 0,
        p.created_at || new Date().toISOString(),
        p.updated_at || new Date().toISOString()
      )
    }

    const insMoment = db.prepare(
      `INSERT INTO moments (id, content, images, author_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    for (const m of moments) {
      insMoment.run(
        m.id,
        m.content || '',
        typeof m.images === 'string' ? m.images : JSON.stringify(m.images || []),
        m.author_id ?? null,
        m.created_at || new Date().toISOString(),
        m.updated_at || new Date().toISOString()
      )
    }

    const insCard = db.prepare(
      `INSERT INTO cards (id, user_id, type, title, config, position, width, visible, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    for (const c of cards) {
      insCard.run(
        c.id,
        c.user_id ?? null,
        c.type,
        c.title || '',
        typeof c.config === 'string' ? c.config : JSON.stringify(c.config || {}),
        c.position || 0,
        c.width || 'half',
        c.visible ? 1 : 0,
        c.created_at || new Date().toISOString(),
        c.updated_at || new Date().toISOString()
      )
    }

    const insNotif = db.prepare(
      `INSERT INTO notifications (id, plugin_id, owner_id, audience, user_id, icon, title, content, actions, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    for (const n of notifications) {
      insNotif.run(
        n.id,
        n.plugin_id || '',
        n.owner_id ?? null,
        n.audience || 'user',
        n.user_id ?? null,
        n.icon || '',
        n.title || '',
        n.content || '',
        typeof n.actions === 'string' ? n.actions : JSON.stringify(n.actions || []),
        n.created_at || new Date().toISOString()
      )
    }

    const insNotifRead = db.prepare(
      `INSERT OR REPLACE INTO notification_reads (notification_id, user_id, read_at)
       VALUES (?, ?, ?)`
    )
    for (const r of notificationReads) {
      if (r == null || r.notification_id == null || r.user_id == null) continue
      insNotifRead.run(r.notification_id, r.user_id, r.read_at || new Date().toISOString())
    }

    db.exec('COMMIT')

    // Never leave the site without a super admin or with orphan legacy ownership
    db.exec(
      `UPDATE users SET role = 'super'
       WHERE id = (SELECT MIN(id) FROM users)
         AND NOT EXISTS (SELECT 1 FROM users WHERE role = 'super')`
    )
    db.exec(
      `UPDATE cards SET user_id = (SELECT MIN(id) FROM users)
       WHERE user_id IS NULL AND EXISTS (SELECT 1 FROM users)`
    )
    db.exec(
      `UPDATE posts SET author_id = (SELECT MIN(id) FROM users)
       WHERE author_id IS NULL AND EXISTS (SELECT 1 FROM users)`
    )
    db.exec(
      `UPDATE moments SET author_id = (SELECT MIN(id) FROM users)
       WHERE author_id IS NULL AND EXISTS (SELECT 1 FROM users)`
    )
    migrateLegacyUserData()

    // Clear managed directories before restoring so stale files do not linger
    emptyDirContents(UPLOAD_DIR)
    emptyDirContents(join(DATA_DIR, 'users'))
    emptyDirContents(join(DATA_DIR, 'themes'))
    emptyDirContents(join(DATA_DIR, 'plugin-data'))
    emptyDirContents(PLUGINS_DIR)
    if (existsSync(DATA_DIR)) {
      for (const entry of readdirSync(DATA_DIR, { withFileTypes: true })) {
        if (isProtectedDbFile(entry.name) || MANAGED_DATA_DIRS.has(entry.name)) continue
        try {
          rmSync(join(DATA_DIR, entry.name), { recursive: true, force: true })
        } catch {
          /* ignore */
        }
      }
    }

    let files = 0
    let userDataFiles = 0
    let themeFiles = 0
    let pluginDataFiles = 0
    let otherDataFiles = 0
    let pluginFiles = 0

    for (const item of zip.getEntries()) {
      if (item.isDirectory) continue
      const entryName = item.entryName

      if (entryName.startsWith('uploads/')) {
        const target = safeJoin(UPLOAD_DIR, entryName.slice('uploads/'.length))
        if (!target) continue
        try {
          mkdirSync(dirname(target), { recursive: true })
          writeFileSync(target, item.getData())
          files++
        } catch {
          /* skip */
        }
        continue
      }

      if (entryName.startsWith('userdata/extra/')) {
        const rel = entryName.slice('userdata/extra/'.length)
        const firstSeg = rel.split('/')[0] || ''
        if (isProtectedDbFile(firstSeg)) continue
        const target = safeJoin(DATA_DIR, rel)
        if (!target) continue
        try {
          mkdirSync(dirname(target), { recursive: true })
          writeFileSync(target, item.getData())
          otherDataFiles++
        } catch {
          /* skip */
        }
        continue
      }

      if (entryName.startsWith('userdata/')) {
        const rel = entryName.slice('userdata/'.length)
        const firstSeg = rel.split('/')[0] || ''
        if (isProtectedDbFile(firstSeg)) continue
        const target = safeJoin(DATA_DIR, rel)
        if (!target) continue
        try {
          mkdirSync(dirname(target), { recursive: true })
          writeFileSync(target, item.getData())
          if (rel.startsWith('themes/')) themeFiles++
          else if (rel.startsWith('plugin-data/')) pluginDataFiles++
          else userDataFiles++
        } catch {
          /* skip */
        }
        continue
      }

      if (entryName.startsWith('plugins/')) {
        const target = safeJoin(PLUGINS_DIR, entryName.slice('plugins/'.length))
        if (!target) continue
        try {
          mkdirSync(dirname(target), { recursive: true })
          writeFileSync(target, item.getData())
          pluginFiles++
        } catch {
          /* skip */
        }
      }
    }

    resetCache()
    reloadAllPlugins()

    return {
      users: users.length,
      posts: posts.length,
      moments: moments.length,
      cards: cards.length,
      notifications: notifications.length,
      siteSettings: siteSettingsCount,
      userSettings: userSettings.length,
      files,
      userDataFiles,
      themeFiles,
      pluginDataFiles,
      otherDataFiles,
      plugins: pluginFiles,
    }
  } catch (err) {
    try {
      db.exec('ROLLBACK')
    } catch {
      /* ignore */
    }
    throw err
  }
}

router.use(requireAuth, requireAdmin)

// Start an asynchronous full-site backup job with estimated size and live progress
router.post('/jobs', (req, res) => {
  const plan = collectBackupPlan()
  const id = crypto.randomBytes(12).toString('hex')
  const filename = `trinity-backup-${new Date().toISOString().slice(0, 10)}.zip`
  const filePath = join(BACKUP_TMP_DIR, `job-${id}.zip`)

  const job = {
    id,
    userId: req.user.id,
    status: 'packing',
    phase: '正在准备备份…',
    progress: 0,
    processedFiles: 0,
    totalFiles: plan.files.length,
    processedBytes: 0,
    totalRawBytes: plan.totalRawBytes,
    estimatedZipBytes: plan.estimatedZipBytes,
    finalBytes: 0,
    filename,
    filePath,
    error: null,
    breakdown: plan.breakdown,
    createdAt: Date.now(),
    cancelled: false,
    downloading: false,
  }
  exportJobs.set(id, job)

  setImmediate(() => {
    runExportJob(job, plan)
  })

  res.json({ job: publicJob(job) })
})

router.get('/jobs/:id', (req, res) => {
  const job = exportJobs.get(req.params.id)
  if (!job) return res.status(404).json({ error: '备份任务不存在或已过期' })
  res.json({ job: publicJob(job) })
})

router.get('/jobs/:id/download', (req, res) => {
  const job = exportJobs.get(req.params.id)
  if (!job || job.status !== 'ready' || !existsSync(job.filePath)) {
    return res.status(404).json({ error: '备份文件不存在或尚未完成打包' })
  }
  job.downloading = true
  res.download(job.filePath, job.filename, (err) => {
    job.downloading = false
    if (err && !res.headersSent) {
      res.status(500).json({ error: '下载失败' })
    }
  })
})

router.delete('/jobs/:id', (req, res) => {
  const job = exportJobs.get(req.params.id)
  if (!job) return res.json({ ok: true })
  job.cancelled = true
  if (!job.downloading) {
    safeRemoveFile(job.filePath)
    exportJobs.delete(job.id)
  }
  res.json({ ok: true })
})

// Legacy synchronous full-site export endpoint (kept for direct URL / script compatibility)
router.get('/export', (req, res) => {
  const plan = collectBackupPlan()
  const zip = new AdmZip()
  zip.addFile('data.json', plan.dataJsonBuf)
  for (const f of plan.files) {
    try {
      zip.addFile(f.zipPath, readFileSync(f.full))
    } catch {
      /* skip unreadable files */
    }
  }
  const filename = `trinity-backup-${new Date().toISOString().slice(0, 10)}.zip`
  res.setHeader('Content-Type', 'application/zip')
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
  res.send(zip.toBuffer())
})

// Upload and inspect a backup ZIP before confirming restore
router.post('/inspect', upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: '没有收到文件' })
  const filePath = req.file.path
  const filename = decodeOriginalName(req.file.originalname)
  try {
    const { preview } = inspectBackupZip(filePath, filename, req.file.size)
    const token = crypto.randomBytes(16).toString('hex')
    stagedImports.set(token, { token, filePath, filename, createdAt: Date.now() })
    res.json({ token, preview })
  } catch (err) {
    safeRemoveFile(filePath)
    res.status(400).json({ error: String(err?.message || err) })
  }
})

router.delete('/inspect/:token', (req, res) => {
  const rec = stagedImports.get(req.params.token)
  if (rec) {
    safeRemoveFile(rec.filePath)
    stagedImports.delete(req.params.token)
  }
  res.json({ ok: true })
})

// Restore from a staged inspect token OR a direct multipart upload
router.post('/import', upload.single('file'), (req, res) => {
  const token = typeof req.body?.token === 'string' ? req.body.token.trim() : ''
  let filePath = null
  let cleanupToken = ''

  if (token) {
    const rec = stagedImports.get(token)
    if (!rec || !existsSync(rec.filePath)) {
      return res.status(404).json({ error: '备份预览已过期，请重新选择备份文件' })
    }
    filePath = rec.filePath
    cleanupToken = token
  } else if (req.file) {
    filePath = req.file.path
  } else {
    return res.status(400).json({ error: '没有收到备份文件或预览凭证' })
  }

  try {
    const { zip, backup } = inspectBackupZip(filePath, 'backup.zip', statSync(filePath).size)
    const counts = restoreBackupFromZip(zip, backup)
    res.json({ ok: true, counts })
  } catch (err) {
    const msg = String(err?.message || err)
    const isClient =
      msg.includes('无效') || msg.includes('缺少') || msg.includes('解析') || msg.includes('不是本软件')
    res.status(isClient ? 400 : 500).json({ error: '导入失败：' + msg })
  } finally {
    if (cleanupToken) stagedImports.delete(cleanupToken)
    safeRemoveFile(filePath)
  }
})

export default router
