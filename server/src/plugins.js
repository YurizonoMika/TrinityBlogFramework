// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 YurizonoMika (https://github.com/YurizonoMika)

import vm from 'node:vm'
import { randomUUID } from 'node:crypto'
import AdmZip from 'adm-zip'
import { SDK_VERSION, compareSemver, sdkSatisfies } from './sdk.js'
import { sendPluginNotification } from './notifications.js'
import {
  readFileSync,
  writeFileSync,
  readdirSync,
  existsSync,
  mkdirSync,
  rmSync,
  renameSync,
  statSync,
  cpSync,
} from 'node:fs'
import { join, dirname, basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  getSetting,
  setSetting,
  getUserSetting,
  setUserSetting,
  db,
  DATA_DIR,
  primaryUserId,
} from './db.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
export const PLUGINS_DIR = process.env.HOMEPAGE_PLUGINS_DIR || join(__dirname, '..', 'plugins')
// per-user plugin code + storage: DATA_DIR/users/<userId>/plugins/<pluginId>/
const USERS_DIR = join(DATA_DIR, 'users')

mkdirSync(PLUGINS_DIR, { recursive: true })
mkdirSync(USERS_DIR, { recursive: true })

const ID_RE = /^[a-z0-9][a-z0-9-]*$/

export { SDK_VERSION, compareSemver, sdkSatisfies }
const SCRIPT_TIMEOUT = 1500

const API_AUTHS = new Set(['public', 'owner', 'admin', 'token'])
const API_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'])
const API_NAME_RE = /^[a-z0-9][a-z0-9_-]*$/i
const API_MAX_ENDPOINTS = 50

/** A plugin declares server-side notification push by requesting this permission. */
function declaresNotifications(manifest) {
  return (
    Array.isArray(manifest?.permissions) &&
    manifest.permissions.map(String).includes('notifications:send')
  )
}

/** Normalize + validate the `api` block of a plugin manifest. Throws on error. */
function normalizeApiDeclarations(manifest) {
  const raw = manifest?.api
  if (raw == null) return []
  if (!Array.isArray(raw)) throw new Error('plugin.json 的 api 必须是数组')
  if (raw.length > API_MAX_ENDPOINTS) throw new Error(`api 端点最多 ${API_MAX_ENDPOINTS} 个`)

  const permissions = Array.isArray(manifest.permissions) ? manifest.permissions.map(String) : []
  const names = new Set()
  const routes = new Set()
  const endpoints = []

  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('api 端点必须是对象')
    }
    const name = String(item.name || '').trim()
    if (!name || name.length > 64 || !API_NAME_RE.test(name)) {
      throw new Error('api 端点的 name 无效（只允许字母、数字、下划线和连字符）')
    }
    if (names.has(name)) throw new Error(`api 端点 name 重复：${name}`)
    names.add(name)

    const path = String(item.path || name).trim().replace(/^\/+|\/+$/g, '')
    if (!path || path.length > 200) throw new Error(`api 端点 ${name} 的 path 无效`)
    const segments = path.split('/')
    if (segments.some((s) => !s || s === '.' || s === '..')) {
      throw new Error(`api 端点 ${name} 的 path 无效`)
    }
    const paramNames = new Set()
    for (const segment of segments) {
      if (segment.startsWith(':')) {
        const param = segment.slice(1)
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(param) || paramNames.has(param)) {
          throw new Error(`api 端点 ${name} 的 path 参数无效`)
        }
        paramNames.add(param)
      } else if (!/^[A-Za-z0-9._~-]+$/.test(segment)) {
        throw new Error(`api 端点 ${name} 的 path 包含非法字符`)
      }
    }

    const rawMethods = item.methods == null
      ? ['GET']
      : Array.isArray(item.methods)
        ? item.methods
        : [item.methods]
    const methods = [...new Set(rawMethods.map((m) => String(m).toUpperCase()))]
    if (!methods.length || methods.some((m) => !API_METHODS.has(m))) {
      throw new Error(`api 端点 ${name} 的 methods 无效`)
    }
    for (const method of methods) {
      const key = `${path}:${method}`
      if (routes.has(key)) throw new Error(`api 端点路径重复：${path} ${method}`)
      routes.add(key)
    }

    const auth = item.auth == null ? 'owner' : String(item.auth)
    if (!API_AUTHS.has(auth)) throw new Error(`api 端点 ${name} 的 auth 无效`)
    if (auth === 'token' && !permissions.includes('token')) {
      throw new Error(`api 端点 ${name} 使用 token 认证，但 plugin.json 未申请 token 权限`)
    }

    endpoints.push({ name, path, methods, auth, cors: item.cors === true })
  }
  return endpoints
}

function safeApiDeclarations(manifest) {
  try {
    return normalizeApiDeclarations(manifest)
  } catch {
    return []
  }
}

function normalizeRequestPath(path) {
  return String(path || '').replace(/^\/+|\/+$/g, '')
}

function matchApiPath(pattern, actual) {
  const expected = String(pattern).split('/')
  const parts = String(actual).split('/')
  if (expected.length !== parts.length) return null
  const params = {}
  for (let i = 0; i < expected.length; i++) {
    const segment = expected[i]
    if (segment.startsWith(':')) {
      if (!parts[i]) return null
      params[segment.slice(1)] = parts[i]
    } else if (segment !== parts[i]) {
      return null
    }
  }
  return params
}

function apiSpecificity(path) {
  const segments = String(path).split('/')
  const literals = segments.filter((s) => !s.startsWith(':')).length
  return literals * 1000 + String(path).length
}

// in-memory runtime registry: `${userId}:${id}` -> { manifest, dir, registrations }
const runtime = new Map()

function userPluginsRoot(userId) {
  return join(USERS_DIR, String(userId), 'plugins')
}
export function pluginDir(userId, id) {
  return join(userPluginsRoot(userId), id)
}
function usernameOf(userId) {
  const u = db.prepare('SELECT username FROM users WHERE id = ?').get(userId)
  return u ? u.username : ''
}

/* ------------------------------------------------------------------ */
/* per-plugin state (stored in the user's settings)                    */
/* ------------------------------------------------------------------ */

export function getPluginStates(userId) {
  return getUserSetting(userId, 'plugins', {}) || {}
}

function setPluginStates(userId, states) {
  setUserSetting(userId, 'plugins', states)
  invalidatePluginCache(userId)
}

/* ------------------------------------------------------------------ */
/* plugin storage (per user + plugin)                                  */
/* ------------------------------------------------------------------ */

function safeName(name) {
  const n = basename(String(name || ''))
  if (!n || n === '.' || n === '..' || n.includes('/') || n.includes('\\')) {
    throw new Error('无效的文件名')
  }
  return n
}

export function pluginStorageDir(userId, id) {
  if (!ID_RE.test(id)) throw new Error('无效的插件 id')
  const dir = join(pluginDir(userId, id), 'storage')
  mkdirSync(dir, { recursive: true })
  return dir
}

export function listPluginStorage(userId, id) {
  const dir = pluginStorageDir(userId, id)
  return readdirSync(dir)
    .filter((n) => !n.startsWith('.'))
    .map((name) => {
      const st = statSync(join(dir, name))
      return { name, size: st.size, mtime: st.mtimeMs }
    })
    .sort((a, b) => b.mtime - a.mtime)
}

export function pluginStorageStats(userId, id) {
  const files = listPluginStorage(userId, id)
  return { count: files.length, bytes: files.reduce((s, f) => s + f.size, 0) }
}

export function savePluginStorageFile(userId, id, name, buffer) {
  writeFileSync(join(pluginStorageDir(userId, id), safeName(name)), buffer)
}

export function deletePluginStorageFile(userId, id, name) {
  rmSync(join(pluginStorageDir(userId, id), safeName(name)), { force: true })
}

export function deletePluginStorageBefore(userId, id, beforeMs) {
  const dir = pluginStorageDir(userId, id)
  let removed = 0
  for (const f of readdirSync(dir)) {
    const p = join(dir, f)
    if (statSync(p).mtimeMs < beforeMs) {
      rmSync(p, { force: true })
      removed++
    }
  }
  return removed
}

export function pluginStoragePath(userId, id, name) {
  const p = join(pluginStorageDir(userId, id), safeName(name))
  return existsSync(p) ? p : null
}

function readManifest(dir) {
  const file = join(dir, 'plugin.json')
  if (!existsSync(file)) return null
  try {
    return JSON.parse(readFileSync(file, 'utf-8'))
  } catch {
    return null
  }
}

/* ------------------------------------------------------------------ */
/* miniapps: a plugin with `type: "miniapp"` is launchable from posts    */
/* and the miniapp center; its ui.ux/ui.js is the app surface.           */
/* ------------------------------------------------------------------ */

const MINIAPP_LAUNCH_MODES = ['card', 'fullscreen', 'both']

export function pluginType(manifest) {
  return ['miniapp', 'home-theme'].includes(manifest.type) ? manifest.type : 'plugin'
}

const HOME_FILES = { 'home.css': 256 * 1024, 'home.html': 512 * 1024, 'home.js': 1024 * 1024, 'cards.css': 128 * 1024 }
const HOME_CHROME_MODES = ['default', 'immersive']

function homeThemeMeta(manifest) {
  const raw = manifest?.homeTheme && typeof manifest.homeTheme === 'object' && !Array.isArray(manifest.homeTheme)
    ? manifest.homeTheme
    : {}
  return {
    chrome: HOME_CHROME_MODES.includes(raw.chrome) ? raw.chrome : 'default',
  }
}

// The same file checks apply to ZIP inspection and reloads from disk after a restore.
function readHomeTheme(read) {
  const files = {}
  for (const [name, max] of Object.entries(HOME_FILES)) {
    const file = read(name)
    if (!file) continue
    if (file.size > max) throw new Error(`${name} 不能超过 ${max / 1024} KiB`)
    const bytes = file.data()
    if (bytes.length > max || !bytes.toString('utf8').trim()) throw new Error(`${name} 为空或超出大小限制`)
    files[name] = bytes.toString('utf8')
  }
  if (!files['home.css'] && !files['home.html'] && !files['home.js']) {
    throw new Error('主屏幕主题需要 home.css、home.html 或 home.js')
  }
  return {
    css: files['home.css'] || '',
    html: files['home.html'] || '',
    hasScript: !!files['home.js'],
    cardsCss: files['cards.css'] || '',
  }
}

/** Resolve the selected plugin in the page owner's runtime, never the viewer's. */
export function getHomeTheme(userId, id, canSeePrivate) {
  if (!id) return null
  const entry = runtime.get(`${userId}:${id}`)
  if (!entry?.homeTheme) return null
  const state = getPluginStates(userId)[id]
  if (!state?.enabled || (!canSeePrivate && !state.visitor)) return null
  return { id, ...entry.homeTheme, visitor: Boolean(state.visitor) }
}

/** Normalized miniapp metadata (lenient: invalid values fall back to defaults). */
function miniappMeta(manifest) {
  const m = manifest.miniapp && typeof manifest.miniapp === 'object' && !Array.isArray(manifest.miniapp)
    ? manifest.miniapp
    : {}
  const accent = String(m.accent || '')
  return {
    // a Material icon name, or a path to a bundled asset (contains '/' or '.')
    icon: String(m.icon || 'extension'),
    accent: /^#[0-9a-fA-F]{6}$/.test(accent) ? accent : '',
    summary: String(m.summary || manifest.description || ''),
    launch: MINIAPP_LAUNCH_MODES.includes(m.launch) ? m.launch : 'both',
    // the app requests browser-fullscreen support: the shell shows a
    // fullscreen toggle in its title bar (Fullscreen API)
    fullscreen: m.fullscreen === true,
    // shell body layout: edge-to-edge for canvas / game apps
    layout: m.layout === 'bleed' ? 'bleed' : 'padded',
  }
}

/** Strict validation used at install time so bad manifests fail early. */
function validatePluginType(manifest, zip, rootPrefix) {
  if (manifest.type !== undefined && pluginType(manifest) !== manifest.type) {
    throw new Error('plugin.json 的 type 只能是 "plugin"、"miniapp" 或 "home-theme"')
  }
  if (manifest.type === 'home-theme') {
    readHomeTheme((name) => {
      const file = zip.getEntry(rootPrefix + name)
      return file && !file.isDirectory && { size: file.header.size, data: () => file.getData() }
    })
    if (['app.js', 'ui.js', 'ui.ux'].some((name) => zip.getEntry(rootPrefix + name)) ||
        manifest.permissions?.length || manifest.api?.length || manifest.miniapp) {
      throw new Error('主屏幕主题使用 home.html、home.css 和 home.js，请移除普通插件入口、权限、API 和小程序声明')
    }
    if (manifest.homeTheme !== undefined) {
      const ht = manifest.homeTheme
      if (!ht || typeof ht !== 'object' || Array.isArray(ht)) {
        throw new Error('plugin.json 的 homeTheme 必须是对象')
      }
      if (ht.chrome !== undefined && !HOME_CHROME_MODES.includes(ht.chrome)) {
        throw new Error(`homeTheme.chrome 只能是 ${HOME_CHROME_MODES.join(' / ')}`)
      }
    }
    return
  }
  if (manifest.miniapp === undefined) return
  const m = manifest.miniapp
  if (typeof m !== 'object' || m === null || Array.isArray(m)) {
    throw new Error('plugin.json 的 miniapp 必须是对象')
  }
  if (m.launch !== undefined && !MINIAPP_LAUNCH_MODES.includes(m.launch)) {
    throw new Error(`miniapp.launch 只能是 ${MINIAPP_LAUNCH_MODES.join(' / ')}`)
  }
  if (m.fullscreen !== undefined && typeof m.fullscreen !== 'boolean') {
    throw new Error('miniapp.fullscreen 必须是布尔值')
  }
  if (m.launch === 'card' && m.fullscreen === true) {
    throw new Error('miniapp.launch 为 card 时不能同时声明 fullscreen: true（语义冲突）')
  }
  if (m.layout !== undefined && m.layout !== 'padded' && m.layout !== 'bleed') {
    throw new Error('miniapp.layout 只能是 "padded" 或 "bleed"')
  }
  if (m.accent !== undefined && !/^#[0-9a-fA-F]{6}$/.test(String(m.accent))) {
    throw new Error('miniapp.accent 必须是 #rrggbb 格式的颜色')
  }
  if (m.icon !== undefined) {
    const icon = String(m.icon)
    if (icon.includes('..')) {
      throw new Error('miniapp.icon 路径不允许包含 ..')
    }
    // asset-like icons (contain '/' or '.') must exist in the package
    if (zip && /[/.]/.test(icon) && !zip.getEntry(rootPrefix + icon.replace(/^\/+/, ''))) {
      throw new Error(`miniapp.icon 指向的文件不存在：${icon}`)
    }
  }
}

const pluginMetaCache = new Map() // `${userId}:${id}` -> { dirMtime, rev, hasUi, hasJs }
const runtimeManifestCache = new Map() // `${userId}:${visitor}` -> { at, value }
const RUNTIME_MANIFEST_TTL = 2000

function invalidatePluginCache(userId, id) {
  const prefix = userId == null ? null : `${userId}:`
  for (const key of [...pluginMetaCache.keys()]) {
    if (!prefix || key.startsWith(prefix)) pluginMetaCache.delete(key)
  }
  for (const key of [...runtimeManifestCache.keys()]) {
    if (!prefix || key.startsWith(prefix)) runtimeManifestCache.delete(key)
  }
}

function pluginMeta(userId, id) {
  const dir = pluginDir(userId, id)
  let dirMtime = 0
  try {
    dirMtime = statSync(dir).mtimeMs
  } catch {
    return { rev: '0', hasUi: false, hasJs: false }
  }
  const key = `${userId}:${id}`
  const cached = pluginMetaCache.get(key)
  if (cached && cached.dirMtime === dirMtime) return cached

  let rev = '0'
  let hasUi = false
  let hasJs = false
  try {
    let max = 0
    for (const f of readdirSync(dir, { withFileTypes: true })) {
      if (!f.isFile()) continue
      max = Math.max(max, statSync(join(dir, f.name)).mtimeMs)
      if (f.name === 'ui.ux') hasUi = true
      else if (f.name === 'ui.js') hasJs = true
    }
    rev = String(Math.round(max))
  } catch {
    /* defaults */
  }
  const meta = { dirMtime, rev, hasUi, hasJs }
  pluginMetaCache.set(key, meta)
  return meta
}

/* ------------------------------------------------------------------ */
/* listing / import / delete / state                                   */
/* ------------------------------------------------------------------ */

export function listPlugins(userId) {
  const states = getPluginStates(userId)
  const root = userPluginsRoot(userId)
  const ids = existsSync(root)
    ? readdirSync(root).filter((d) => existsSync(join(root, d, 'plugin.json')))
    : []
  return ids.map((id) => {
    const manifest = readManifest(pluginDir(userId, id)) || { id, name: id }
    const state = states[id] || {}
    const reg = runtime.get(`${userId}:${id}`)?.registrations
    const meta = pluginMeta(userId, id)
    return {
      id,
      owner: usernameOf(userId),
      name: manifest.name || id,
      version: manifest.version || '0.0.0',
      description: manifest.description || '',
      author: manifest.author || '',
      type: pluginType(manifest),
      miniapp: pluginType(manifest) === 'miniapp' ? miniappMeta(manifest) : null,
      capabilities: manifest.capabilities || {},
      requestedPermissions: manifest.permissions || [],
      notifications: declaresNotifications(manifest),
      api: reg?.api || safeApiDeclarations(manifest),
      hasUi: meta.hasUi,
      hasJs: meta.hasJs,
      hasSources: existsSync(join(pluginDir(userId, id), 'sources')),
      hasHomeScript: manifest.type === 'home-theme' && existsSync(join(pluginDir(userId, id), 'home.js')),
      hasApp: existsSync(join(pluginDir(userId, id), 'app.js')),
      rev: meta.rev,
      enabled: state.enabled === undefined ? false : Boolean(state.enabled),
      visitor: Boolean(state.visitor),
      locked: Boolean(state.locked),
      permissions: Array.isArray(state.permissions) ? state.permissions : [],
      token: (getUserSetting(userId, 'plugin_tokens', {}) || {})[id] || '',
      loaded: runtime.has(`${userId}:${id}`),
      error: state.error || null,
      widgets: reg?.widgets || [],
      pages: reg?.pages || [],
      postModules: reg?.postModules || [],
      editorTools: reg?.editorTools || [],
      overlays: reg?.overlays || [],
      topbars: reg?.topbars || [],
      footer: reg?.footer || [],
      notificationSettings: reg?.notificationSettings || [],
      cardSources: reg ? Object.keys(reg.cardSources).map((s) => ({ id: s })) : [],
    }
  })
}

/** Parse + validate a plugin ZIP without installing it. */
export function parsePluginPackage(buffer) {
  let zip
  try {
    zip = new AdmZip(buffer)
  } catch {
    throw new Error('无效的 zip 文件')
  }
  let rootPrefix = ''
  let entry = zip.getEntry('plugin.json')
  if (!entry) {
    const candidates = zip.getEntries().filter((e) => !e.isDirectory && /^[^/]+\/plugin\.json$/.test(e.entryName))
    if (candidates.length === 1) {
      entry = candidates[0]
      rootPrefix = candidates[0].entryName.replace(/plugin\.json$/, '')
    }
  }
  if (!entry) throw new Error('插件包缺少 plugin.json')

  let manifest
  try {
    manifest = JSON.parse(entry.getData().toString('utf-8'))
  } catch {
    throw new Error('plugin.json 解析失败')
  }
  const id = String(manifest.id || '').trim()
  if (!ID_RE.test(id)) throw new Error('plugin.json 的 id 无效（只允许小写字母、数字、连字符）')
  if (!manifest.name) throw new Error('plugin.json 缺少 name')
  validatePluginType(manifest, zip, rootPrefix)
  normalizeApiDeclarations(manifest)
  return { zip, manifest, id, rootPrefix }
}

/** Read a plugin package's metadata for a pre-install confirmation dialog. */
export function inspectPlugin(buffer, ownerId = null) {
  const { manifest, id, zip, rootPrefix } = parsePluginPackage(buffer)
  const minSdkVersion = String(manifest.minSdkVersion || manifest.sdkVersion || '')
  const existing = ownerId != null ? listPlugins(ownerId).find((p) => p.id === id) : null
  return {
    id,
    name: manifest.name,
    version: manifest.version || '0.0.0',
    description: manifest.description || '',
    author: manifest.author || '',
    type: pluginType(manifest),
    miniapp: pluginType(manifest) === 'miniapp' ? miniappMeta(manifest) : null,
    permissions: Array.isArray(manifest.permissions) ? manifest.permissions.map(String) : [],
    api: normalizeApiDeclarations(manifest),
    minSdkVersion,
    sdkVersion: SDK_VERSION,
    sdkOk: sdkSatisfies(minSdkVersion),
    // installing a package whose id already exists is an update
    hasHomeScript: manifest.type === 'home-theme' && !!zip.getEntry(rootPrefix + 'home.js'),
    update: Boolean(existing),
    existingVersion: existing ? existing.version : null,
  }
}

export function importPlugin(userId, buffer) {
  const { zip, manifest, id, rootPrefix } = parsePluginPackage(buffer)

  const minSdkVersion = String(manifest.minSdkVersion || manifest.sdkVersion || '')
  if (!sdkSatisfies(minSdkVersion)) {
    throw new Error(`该插件要求 SDK 版本 ≥ ${minSdkVersion}，当前站点 SDK 为 ${SDK_VERSION}，无法安装`)
  }

  const dir = pluginDir(userId, id)
  const storageDir = join(dir, 'storage')
  const hadStorage = existsSync(storageDir)
  // Updating a plugin must never delete the owner's uploaded files / plugin
  // storage. Move it aside before replacing the code, then put it back.
  const storageBackup = hadStorage
    ? join(
        userPluginsRoot(userId),
        `.storage-backup-${id}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
      )
    : ''
  if (storageBackup) {
    try {
      renameSync(storageDir, storageBackup)
    } catch (err) {
      throw new Error(`无法保留插件存储：${String(err?.message || err)}`)
    }
  }

  try {
    rmSync(dir, { recursive: true, force: true })
    mkdirSync(dir, { recursive: true })
    invalidatePluginCache(userId, id)

    for (const item of zip.getEntries()) {
      if (item.isDirectory) continue
      let name = item.entryName.replace(/^\.?\//, '')
      if (rootPrefix && name.startsWith(rootPrefix)) name = name.slice(rootPrefix.length)
      if (!name || name.includes('..')) continue
      // User storage always wins over anything bundled in the package.
      if (storageBackup && (name === 'storage' || name.startsWith('storage/'))) continue
      const target = join(dir, name)
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, item.getData())
    }

    if (storageBackup) {
      rmSync(storageDir, { recursive: true, force: true })
      renameSync(storageBackup, storageDir)
    }
  } catch (err) {
    // Do not leave the user's storage stranded if extraction failed midway.
    if (storageBackup && existsSync(storageBackup)) {
      try {
        rmSync(storageDir, { recursive: true, force: true })
        renameSync(storageBackup, storageDir)
      } catch {
        /* keep the backup for manual recovery */
      }
    }
    throw err
  }

  // Installing is the owner's approval step: grant the permissions the plugin
  // requested, limited to what the installer is allowed to grant (admins may
  // grant anything; other users only the permissions an admin pre-approved for
  // them via `plugin_permissions`). The owner can still revoke any of these in
  // the plugin manager afterwards.
  const requested = Array.isArray(manifest.permissions) ? manifest.permissions.map(String) : []
  const granted = grantablePermissions(userId, requested)
  const states = getPluginStates(userId)
  const prev = states[id]
  if (!prev) {
    states[id] = { enabled: false, visitor: false, permissions: granted, permissionsApproved: true }
    setPluginStates(userId, states)
  } else {
    const set = new Set(prev.permissions || [])
    for (const p of granted) set.add(p)
    states[id] = { ...prev, permissions: [...set], permissionsApproved: true }
    setPluginStates(userId, states)
  }
  if (getPluginStates(userId)[id]?.enabled) loadPlugin(userId, id)
  return listPlugins(userId).find((p) => p.id === id)
}

/** The subset of `requested` permissions `userId` is permitted to grant. */
function grantablePermissions(userId, requested) {
  const role = db.prepare('SELECT role FROM users WHERE id = ?').get(userId)?.role
  if (role === 'admin' || role === 'super') return [...requested]
  const allowed = new Set(getUserSetting(userId, 'plugin_permissions', []) || [])
  return requested.filter((p) => allowed.has(p))
}

export function deletePlugin(userId, id) {
  if (!ID_RE.test(id)) throw new Error('无效的插件 id')
  rmSync(pluginDir(userId, id), { recursive: true, force: true })
  runtime.delete(`${userId}:${id}`)
  invalidatePluginCache(userId, id)
  const states = getPluginStates(userId)
  delete states[id]
  setPluginStates(userId, states)
  const homepage = getUserSetting(userId, 'homepage', {})
  if (homepage?.homeThemeId === id) setUserSetting(userId, 'homepage', { ...homepage, homeThemeId: '' })
}

export function updatePluginState(userId, id, patch) {
  const states = getPluginStates(userId)
  const current = states[id] || { enabled: false, visitor: false, permissions: [] }
  const next = { ...current }
  if (patch.enabled !== undefined) next.enabled = Boolean(patch.enabled)
  if (patch.visitor !== undefined) next.visitor = Boolean(patch.visitor)
  if (patch.locked !== undefined) next.locked = Boolean(patch.locked)
  if (patch.permissions !== undefined && Array.isArray(patch.permissions)) {
    next.permissions = [...new Set(patch.permissions.map(String))]
    // an explicit edit means the admin has reviewed the permissions — never
    // auto-grant (or re-grant) after this
    next.permissionsApproved = true
  }
  states[id] = next
  setPluginStates(userId, states)

  if (patch.token !== undefined) {
    const tokens = getUserSetting(userId, 'plugin_tokens', {}) || {}
    tokens[id] = String(patch.token)
    setUserSetting(userId, 'plugin_tokens', tokens)
  }
  if (next.enabled) loadPlugin(userId, id)
  else runtime.delete(`${userId}:${id}`)
  return listPlugins(userId).find((p) => p.id === id)
}

/* ------------------------------------------------------------------ */
/* sandbox (scoped to the owning user)                                 */
/* ------------------------------------------------------------------ */

/** Only http(s) to *public* hosts — blocks SSRF to loopback / private networks /
 *  cloud metadata endpoints. */
export function assertPublicHttpUrl(url) {
  let u
  try {
    u = new URL(String(url || ''))
  } catch {
    throw new Error('无效的 URL')
  }
  if (!/^https?:$/.test(u.protocol)) throw new Error('仅允许 http(s) URL')
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('不允许访问内网地址')
  }
  if (/^(127|0|10)\./.test(host) || /^(?:\d+\.)?169\.254\./.test(host)) {
    throw new Error('不允许访问内网地址')
  }
  if (/^192\.168\./.test(host)) throw new Error('不允许访问内网地址')
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) throw new Error('不允许访问内网地址')
  if (host === '::1' || host.startsWith('::ffff:127.') || host.startsWith('fd') || host.startsWith('fe80')) {
    throw new Error('不允许访问内网地址')
  }
  return u
}

function buildSandbox(userId, pluginId, manifest, dir, registrations) {
  const permissions = getPluginStates(userId)[pluginId]?.permissions || []
  const api = {
    id: pluginId,
    manifest,
    log: (...args) => console.log(`[plugin:${userId}:${pluginId}]`, ...args),
    permissions,
    hasPermission: (p) => permissions.includes(p),

    registerRoute(name, handler) {
      if (typeof handler === 'function') registrations.routes[name] = handler
    },
    registerApi(name, handler) {
      const n = String(name || '').trim()
      if (!registrations.api.some((endpoint) => endpoint.name === n)) {
        api.log(`registerApi("${n}") 未在 plugin.json 的 api 中声明，已忽略`)
        return
      }
      if (typeof handler === 'function') registrations.apis[n] = handler
    },
    registerCardSource(id, handler) {
      if (typeof handler === 'function') registrations.cardSources[id] = handler
    },
    registerPage(def) {
      registrations.pages.push({ id: String(def.id || 'index'), title: def.title || manifest.name, icon: def.icon || 'extension' })
    },
    registerSettings(def) {
      registrations.settings.push({
        id: String(def.id || 'settings'),
        title: def.title || manifest.name,
        icon: def.icon || 'settings',
        adminOnly: def.adminOnly === true,
      })
    },
    registerNotificationSettings(def = {}) {
      registrations.notificationSettings.push({
        id: String(def.id || 'notifications'),
        title: def.title || manifest.name,
        icon: def.icon || 'notifications',
      })
    },
    registerWidget(def) {
      registrations.widgets.push({ id: String(def.id || 'main'), title: def.title || manifest.name })
    },
    registerOverlay(def = {}) {
      registrations.overlays.push({ id: String(def.id || 'main'), pages: def.pages || ['*'] })
    },
    registerTopbar(def = {}) {
      registrations.topbars.push({ id: String(def.id || 'main'), title: def.title || manifest.name })
    },
    registerFooter(def = {}) {
      registrations.footer.push({ id: String(def.id || 'main'), title: def.title || manifest.name })
    },
    registerPostModule(def) {
      registrations.postModules.push({ id: String(def.id || 'main'), title: def.title || manifest.name })
    },
    registerEditorTool(def) {
      registrations.editorTools.push({
        id: String(def.id || 'main'),
        label: def.label || manifest.name,
        icon: def.icon || 'extension',
        ui: def.ui === true,
      })
    },
  }

  // content is scoped to the owning user
  if (permissions.includes('posts:read')) {
    api.getPosts = (opts = {}) =>
      db
        .prepare(
          `SELECT id, title, slug, summary, category, tags, created_at FROM posts
           WHERE author_id = ? ${opts.all ? '' : "AND status = 'published'"} ORDER BY datetime(created_at) DESC LIMIT ?`
        )
        .all(userId, Math.min(Number(opts.limit) || 20, 100))
        .map((p) => ({ ...p, tags: JSON.parse(p.tags || '[]') }))
  }
  if (permissions.includes('moments:read')) {
    api.getMoments = (opts = {}) =>
      db
        .prepare('SELECT id, content, images, created_at FROM moments WHERE author_id = ? ORDER BY datetime(created_at) DESC LIMIT ?')
        .all(userId, Math.min(Number(opts.limit) || 20, 100))
        .map((m) => ({ ...m, images: JSON.parse(m.images || '[]') }))
  }
  if (permissions.includes('settings:read')) {
    api.getSiteSettings = () => getSetting('site', {})
    api.getProfile = () => {
      const u = db
        .prepare('SELECT display_name, username, avatar, bio FROM users WHERE id = ?')
        .get(userId)
      return u || null
    }
  }
  if (permissions.includes('net:fetch')) {
    api.fetch = (url, options = {}) => {
      try {
        assertPublicHttpUrl(url)
      } catch (err) {
        return Promise.reject(err)
      }
      // callers may pass their own signal or timeoutMs (e.g. long AI requests;
      // the vm sandbox has no AbortSignal); default 10s, capped at 5 minutes
      const requested = Number(options.timeoutMs)
      const ms = Number.isFinite(requested) && requested > 0 ? Math.min(requested, 300000) : 10000
      const signal = options.signal || AbortSignal.timeout(ms)
      return fetch(String(url), { ...options, signal })
    }
  }
  if (permissions.includes('token')) {
    api.token = (getUserSetting(userId, 'plugin_tokens', {}) || {})[pluginId] || ''
  }
  if (declaresNotifications(manifest) && permissions.includes('notifications:send')) {
    api.notify = (payload = {}) => sendPluginNotification(userId, pluginId, payload)
  }
  if (permissions.includes('storage')) {
    api.storage = storageApiFor(userId, pluginId)
    api.shared = sharedApiFor(pluginId)
  }
  return { plugin: api, console: { log: api.log, error: api.log, warn: api.log } }
}

/** Site-wide (shared across all users/visitors) JSON store for a plugin:
 *  `DATA_DIR/plugin-data/<pluginId>/`. Used by plugins whose data is global,
 *  e.g. interactive forms where any visitor submits to the form's owner. */
function sharedApiFor(pluginId) {
  const dir = join(DATA_DIR, 'plugin-data', pluginId)
  mkdirSync(dir, { recursive: true })
  const list = () =>
    readdirSync(dir)
      .filter((n) => !n.startsWith('.'))
      .map((name) => {
        const st = statSync(join(dir, name))
        return { name, size: st.size, mtime: st.mtimeMs }
      })
  return {
    list,
    read: (name) => readFileSync(join(dir, safeName(name)), 'utf-8'),
    write: (name, data) => {
      writeFileSync(join(dir, safeName(name)), data)
      return true
    },
    remove: (name) => {
      rmSync(join(dir, safeName(name)), { force: true })
      return true
    },
    readJSON: (name, fallback = null) => {
      try {
        return JSON.parse(readFileSync(join(dir, safeName(name)), 'utf-8'))
      } catch {
        return fallback
      }
    },
    writeJSON: (name, obj) => {
      writeFileSync(join(dir, safeName(name)), JSON.stringify(obj, null, 2))
      return true
    },
  }
}

/** The storage API bound to a specific user + plugin (also used by admin cross-user reads). */
function storageApiFor(userId, pluginId) {
  const dir = pluginStorageDir(userId, pluginId)
  return {
    list: () => listPluginStorage(userId, pluginId),
    stats: () => pluginStorageStats(userId, pluginId),
    read: (name) => readFileSync(join(dir, safeName(name)), 'utf-8'),
    write: (name, data) => {
      writeFileSync(join(dir, safeName(name)), data)
      return true
    },
    remove: (name) => {
      rmSync(join(dir, safeName(name)), { force: true })
      return true
    },
    readJSON: (name, fallback = null) => {
      try {
        return JSON.parse(readFileSync(join(dir, safeName(name)), 'utf-8'))
      } catch {
        return fallback
      }
    },
    writeJSON: (name, obj) => {
      writeFileSync(join(dir, safeName(name)), JSON.stringify(obj, null, 2))
      return true
    },
    url: (name) => `/api/plugins/${pluginId}/storage/${encodeURIComponent(safeName(name))}?username=${encodeURIComponent(usernameOf(userId))}`,
  }
}

function loadPlugin(userId, id) {
  runtime.delete(`${userId}:${id}`)
  const dir = pluginDir(userId, id)
  const manifest = readManifest(dir)
  if (!manifest) return markError(userId, id, 'plugin.json 缺失')
  const minSdkVersion = String(manifest.minSdkVersion || manifest.sdkVersion || '')
  if (!sdkSatisfies(minSdkVersion)) {
    return markError(userId, id, `需要 SDK ≥ ${minSdkVersion}，当前站点 SDK 为 ${SDK_VERSION}`)
  }
  const appPath = join(dir, 'app.js')
  if (manifest.type !== 'home-theme' && !existsSync(appPath)) return markError(userId, id, 'app.js 缺失')

  let api
  try {
    api = normalizeApiDeclarations(manifest)
  } catch (err) {
    return markError(userId, id, String(err?.message || err))
  }

  const registrations = { routes: {}, apis: {}, api, cardSources: {}, pages: [], widgets: [], overlays: [], topbars: [], footer: [], postModules: [], editorTools: [], settings: [], notificationSettings: [] }
  try {
    let homeTheme = null
    if (manifest.type === 'home-theme') {
      homeTheme = readHomeTheme((name) => {
        const path = join(dir, name)
        return existsSync(path) && { size: statSync(path).size, data: () => readFileSync(path) }
      })
      Object.assign(homeTheme, homeThemeMeta(manifest))
      // A revision in the path also invalidates relative module imports on update.
      homeTheme.assetBase = `/api/plugins/home-theme/${userId}/${id}/${randomUUID()}/`
    } else {
      const sandbox = buildSandbox(userId, id, manifest, dir, registrations)
      const context = vm.createContext(sandbox)
      const code = readFileSync(appPath, 'utf-8')
      vm.runInContext(code, context, { filename: `plugin:${userId}/${id}/app.js`, timeout: SCRIPT_TIMEOUT })
    }
    runtime.set(`${userId}:${id}`, { manifest, dir, registrations, userId, homeTheme })
    clearError(userId, id)
  } catch (err) {
    markError(userId, id, String(err?.message || err))
  }
}

function markError(userId, id, message) {
  const states = getPluginStates(userId)
  states[id] = { ...(states[id] || {}), error: message }
  setPluginStates(userId, states)
  runtime.delete(`${userId}:${id}`)
}
function clearError(userId, id) {
  const states = getPluginStates(userId)
  if (states[id]?.error) {
    delete states[id].error
    setPluginStates(userId, states)
  }
}

/** One-time: move pre-multi-user global plugins + state into the admin's user dir. */
function migrateLegacyPlugins() {
  const admin = primaryUserId()
  if (admin == null) return
  const root = userPluginsRoot(admin)
  const adminHas = existsSync(root) && readdirSync(root).some((d) => existsSync(join(root, d, 'plugin.json')))
  if (!adminHas && existsSync(PLUGINS_DIR)) {
    mkdirSync(root, { recursive: true })
    for (const d of readdirSync(PLUGINS_DIR, { withFileTypes: true })) {
      if (!d.isDirectory() || !existsSync(join(PLUGINS_DIR, d.name, 'plugin.json'))) continue
      try {
        cpSync(join(PLUGINS_DIR, d.name), join(root, d.name), { recursive: true })
      } catch {
        /* ignore */
      }
    }
  }
  // state / tokens are migrated independently (copy-if-absent) so they aren't
  // lost if the plugin code was already moved on an earlier boot
  if (getUserSetting(admin, 'plugins', null) == null) {
    const states = getSetting('plugins', {})
    if (states && Object.keys(states).length) setUserSetting(admin, 'plugins', states)
  }
  if (getUserSetting(admin, 'plugin_tokens', null) == null) {
    const tokens = getSetting('plugin_tokens', {})
    if (tokens && Object.keys(tokens).length) setUserSetting(admin, 'plugin_tokens', tokens)
  }
}

/**
 * One-time: plugins installed before "install grants requested permissions"
 * existed have `permissions: []` even though their manifest requested some, so
 * their storage / fetch APIs never existed. Grant the requested permissions
 * now, exactly as a fresh install would. Once a state carries the
 * `permissionsApproved` marker (set on install, explicit permission edits, or
 * this backfill) it is never touched again — so revocations stick.
 */
function backfillPluginPermissions() {
  for (const u of db.prepare('SELECT id FROM users').all()) {
    const states = getPluginStates(u.id)
    let changed = false
    for (const [id, state] of Object.entries(states)) {
      if (!state || state.permissionsApproved) continue
      const dir = pluginDir(u.id, id)
      if (!existsSync(join(dir, 'plugin.json'))) {
        // plugin code is gone — mark so we don't keep re-checking it
        states[id] = { ...state, permissionsApproved: true }
        changed = true
        continue
      }
      const manifest = readManifest(dir) || {}
      const requested = Array.isArray(manifest.permissions) ? manifest.permissions.map(String) : []
      const set = new Set(state.permissions || [])
      for (const p of grantablePermissions(u.id, requested)) set.add(p)
      states[id] = { ...state, permissions: [...set], permissionsApproved: true }
      changed = true
    }
    if (changed) setPluginStates(u.id, states)
  }
}

/** One-time: move pre-multi-user plugin STORAGE into the admin's per-user storage. */
function migrateLegacyPluginStorage() {
  const admin = primaryUserId()
  const legacy = join(DATA_DIR, 'plugins')
  if (admin == null || !existsSync(legacy)) return
  for (const d of readdirSync(legacy, { withFileTypes: true })) {
    if (!d.isDirectory() || !ID_RE.test(d.name)) continue
    const srcRoot = join(legacy, d.name)
    let dstRoot
    try {
      dstRoot = pluginStorageDir(admin, d.name)
    } catch {
      continue
    }
    for (const f of readdirSync(srcRoot, { withFileTypes: true })) {
      if (!f.isFile()) continue
      const target = join(dstRoot, f.name)
      if (existsSync(target)) continue
      try {
        cpSync(join(srcRoot, f.name), target)
      } catch {
        /* ignore */
      }
    }
  }
}

export function loadAllPlugins() {
  migrateLegacyPlugins()
  migrateLegacyPluginStorage()
  backfillPluginPermissions()
  for (const u of db.prepare('SELECT id FROM users').all()) {
    const states = getPluginStates(u.id)
    for (const [id, state] of Object.entries(states)) {
      if (state.enabled && existsSync(pluginDir(u.id, id))) loadPlugin(u.id, id)
    }
  }
}

/** Clear all in-memory plugin runtimes and caches, then reload from disk (e.g. after backup restore). */
export function reloadAllPlugins() {
  runtime.clear()
  invalidatePluginCache(null)
  loadAllPlugins()
}

/* ------------------------------------------------------------------ */
/* runtime access                                                      */
/* ------------------------------------------------------------------ */

export function getRuntimeManifest(canSeePrivate, userId) {
  const key = `${userId}:${canSeePrivate ? 1 : 0}`
  const now = Date.now()
  const cached = runtimeManifestCache.get(key)
  if (cached && now - cached.at < RUNTIME_MANIFEST_TTL) return cached.value

  const states = getPluginStates(userId)
  const owner = usernameOf(userId)
  const plugins = []
  for (const [rk, entry] of runtime.entries()) {
    if (entry.userId !== userId) continue
    const id = rk.slice(`${userId}:`.length)
    const state = states[id] || {}
    if (!state.enabled) continue
    // a plugin only runs in the owner's own session unless it is published to visitors
    if (!canSeePrivate && !state.visitor) continue
    const { manifest, registrations } = entry
    const meta = pluginMeta(userId, id)
    plugins.push({
      id,
      owner,
      name: manifest.name || id,
      version: manifest.version || '0.0.0',
      rev: meta.rev,
      hasUi: meta.hasUi,
      hasJs: meta.hasJs,
      assetBase: `/api/plugins/${id}/asset`,
      type: pluginType(manifest),
      ...(entry.homeTheme ? { hasHomeScript: entry.homeTheme.hasScript, visitor: Boolean(state.visitor), description: manifest.description || '' } : {}),
      miniapp: pluginType(manifest) === 'miniapp' ? miniappMeta(manifest) : null,
      capabilities: manifest.capabilities || {},
      pages: registrations.pages,
      settings: registrations.settings,
      widgets: registrations.widgets,
      overlays: registrations.overlays,
      topbars: registrations.topbars,
      footer: registrations.footer,
      postModules: registrations.postModules,
      editorTools: registrations.editorTools,
      notificationSettings: registrations.notificationSettings,
      notifications: declaresNotifications(manifest),
      api: registrations.api || [],
      cardSources: Object.keys(registrations.cardSources).map((s) => ({ id: s })),
    })
  }
  runtimeManifestCache.set(key, { at: now, value: plugins })
  return plugins
}

export function hasCardSource(userId, id, source) {
  return Boolean(runtime.get(`${userId}:${id}`)?.registrations.cardSources[source])
}

export async function getCardData(userId, id, source, params = {}) {
  const handler = runtime.get(`${userId}:${id}`)?.registrations.cardSources[source]
  if (!handler) throw new Error('数据源不存在')
  return await handler(params)
}

export async function callRoute(userId, id, name, req) {
  const handler = runtime.get(`${userId}:${id}`)?.registrations.routes[name]
  if (!handler) throw new Error('接口不存在')
  return await handler(req)
}

/** Find the public API endpoint matching `path` + `method` for a plugin.
 *  Returns null when the path is not declared, otherwise an object describing
 *  the endpoint, path params, handler and allowed methods. */
export function resolveApiEndpoint(userId, id, path, method) {
  const entry = runtime.get(`${userId}:${id}`)
  if (!entry) return null
  const actual = normalizeRequestPath(path)
  if (!actual) return null

  const matches = []
  for (const endpoint of entry.registrations.api || []) {
    const params = matchApiPath(endpoint.path, actual)
    if (params) matches.push({ endpoint, params })
  }
  if (!matches.length) return null
  // exact (literal) paths win over parameterised ones
  matches.sort((a, b) => apiSpecificity(b.endpoint.path) - apiSpecificity(a.endpoint.path))

  const wanted = String(method || 'GET').toUpperCase()
  let chosen = matches.find((m) => m.endpoint.methods.includes(wanted))
  // a HEAD request is satisfied by a GET endpoint; Express suppresses the body
  if (!chosen && wanted === 'HEAD') {
    chosen = matches.find((m) => m.endpoint.methods.includes('GET'))
  }
  const allowed = [...new Set(matches.flatMap((m) => m.endpoint.methods))]
  const best = chosen || matches[0]
  return {
    endpoint: best.endpoint,
    params: chosen ? chosen.params : best.params,
    handler: entry.registrations.apis?.[best.endpoint.name] || null,
    methodMatched: Boolean(chosen),
    allowed,
  }
}

export async function callApi(userId, id, name, req, reply) {
  const handler = runtime.get(`${userId}:${id}`)?.registrations.apis?.[name]
  if (!handler) throw new Error('接口不存在')
  return await handler(req, reply)
}

export function getPluginToken(userId, id) {
  return (getUserSetting(userId, 'plugin_tokens', {}) || {})[id] || ''
}

export function getPluginUi(userId, id) {
  const file = join(pluginDir(userId, id), 'ui.ux')
  if (!existsSync(file)) return null
  return sanitizeTemplate(readFileSync(file, 'utf-8'))
}

/** Mirror of the client-side template filter: strip scripts, event handlers and
 *  javascript: URLs — used for the plugin's `ui.ux` before it reaches the browser. */
export function sanitizeTemplate(html) {
  let out = String(html || '')
  out = out.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '')
  out = out.replace(/<script\b[^>]*\/?>/gi, '')
  // event handlers with single, double or bare quotes
  out = out.replace(/\s+on[a-zA-Z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/g, '')
  // javascript: URLs in href / src / action / formaction etc.
  out = out.replace(
    /(\s(?:href|src|action|formaction|xlink:href)\s*=\s*)(["'])\s*javascript:[^"']*\2/gi,
    '$1$2#$2'
  )
  return out
}

export function pluginAssetPath(userId, id, relPath) {
  const clean = String(relPath || '').replace(/^\/+/, '')
  if (!clean || clean.includes('..')) return null
  const p = join(pluginDir(userId, id), clean)
  return existsSync(p) ? p : null
}
