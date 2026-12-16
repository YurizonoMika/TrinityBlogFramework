// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 YurizonoMika (https://github.com/YurizonoMika)

import crypto from 'node:crypto'
import { getSetting, setSetting } from './db.js'
import {
  assertPublicHttpUrl,
  importPlugin,
  inspectPlugin,
  pluginType,
  sdkSatisfies,
  SDK_VERSION,
} from './plugins.js'
import { importTheme, inspectTheme } from './themes.js'

export const DEFAULT_PLUGIN_REPOSITORY =
  'https://cdn.jsdelivr.net/gh/YurizonoMika/TrinityPlugins@latest'

const LEGACY_PLUGIN_REPOSITORIES = new Set([
  'https://github.com/yurizonomika/trinityplugins',
  'https://github.com/yurizonomika/trinityplugins/',
  'https://github.com/yurizonomika/trinityplugins.git',
  'https://cdn.jsdelivr.net/gh/yurizonomika/trinityplugins@main',
  'https://cdn.jsdelivr.net/gh/yurizonomika/trinityplugins@main/',
])

const MAX_INDEX_BYTES = 2 * 1024 * 1024
const MAX_ZIP_BYTES = 60 * 1024 * 1024
const MAX_PLUGINS = 500
const MAX_REDIRECTS = 5

/** Read a downloaded body with a hard size limit. */
async function readLimitedBody(res, maxBytes, label) {
  const declared = Number(res.headers.get('content-length') || 0)
  if (declared > maxBytes) throw new Error(`${label}过大`)
  if (!res.body) throw new Error(`${label}为空`)
  const reader = res.body.getReader()
  const chunks = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maxBytes) {
      try {
        await reader.cancel()
      } catch {
        /* ignore */
      }
      throw new Error(`${label}超过大小限制`)
    }
    chunks.push(Buffer.from(value))
  }
  return Buffer.concat(chunks)
}

/** Fetch a public URL, validating every redirect target to avoid SSRF. */
async function fetchPublicBuffer(input, { maxBytes, timeoutMs = 15000, accept = '*/*' } = {}) {
  let current = assertPublicHttpUrl(input).href
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    let res
    try {
      res = await fetch(current, {
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          Accept: accept,
          'User-Agent': 'TrinityBlogFramework/1.0',
        },
      })
    } catch (err) {
      const name = String(err?.name || '')
      if (name === 'TimeoutError' || name === 'AbortError') throw new Error('请求超时')
      throw new Error(`请求失败：${String(err?.message || err)}`)
    }

    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const location = res.headers.get('location')
      if (!location) throw new Error('仓库返回了无效重定向')
      const next = new URL(location, current)
      assertPublicHttpUrl(next)
      current = next.href
      continue
    }
    if (!res.ok) throw new Error(`请求失败（HTTP ${res.status}）`)
    return readLimitedBody(res, maxBytes, '仓库响应')
  }
  throw new Error('重定向次数过多')
}

/**
 * Candidate index.json URLs for a repository address.
 *
 * GitHub Raw is tried first. The jsDelivr mirror is a fallback for networks
 * (notably some mainland China hosts) where raw.githubusercontent.com is not
 * reachable. Direct .json/base URLs have only one candidate.
 */
export function repositoryIndexCandidates(input) {
  const raw = String(input || '').trim()
  if (!raw) throw new Error('请输入模块仓库地址')
  let url
  try {
    url = assertPublicHttpUrl(raw)
  } catch (err) {
    throw new Error(String(err?.message || err))
  }

  const host = url.hostname.toLowerCase()
  if (host === 'github.com') {
    const parts = url.pathname.split('/').filter(Boolean)
    if (parts.length < 2) throw new Error('GitHub 仓库地址格式不正确')
    const owner = parts[0]
    const repo = parts[1].replace(/\.git$/i, '')
    if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo)) {
      throw new Error('GitHub 仓库地址格式不正确')
    }

    if (parts[2] === 'blob' && parts.length >= 5) {
      const branch = parts[3]
      const file = parts.slice(4).join('/')
      if (!file.toLowerCase().endsWith('.json')) throw new Error('GitHub 文件地址必须指向 .json')
      return dedupeCandidates([
        {
          label: 'GitHub Raw',
          url: assertPublicHttpUrl(
            `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${file}`
          ).href,
        },
        {
          label: 'jsDelivr',
          url: assertPublicHttpUrl(
            `https://cdn.jsdelivr.net/gh/${owner}/${repo}@${branch}/${file}`
          ).href,
        },
      ])
    }

    if (parts[2] === 'tree' && parts.length >= 4) {
      const branch = parts[3]
      const sub = parts.slice(4).join('/')
      const suffix = sub ? `${sub.replace(/\/+$/, '')}/index.json` : 'index.json'
      return dedupeCandidates([
        {
          label: 'GitHub Raw',
          url: assertPublicHttpUrl(
            `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${suffix}`
          ).href,
        },
        {
          label: 'jsDelivr',
          url: assertPublicHttpUrl(
            `https://cdn.jsdelivr.net/gh/${owner}/${repo}@${branch}/${suffix}`
          ).href,
        },
      ])
    }

    const base = `https://raw.githubusercontent.com/${owner}/${repo}/HEAD/index.json`
    const cdnHosts = ['cdn.jsdelivr.net', 'fastly.jsdelivr.net', 'gcore.jsdelivr.net']
    const cdnCandidates = []
    for (const branch of ['main', 'master']) {
      for (const host of cdnHosts) {
        cdnCandidates.push({
          label: `jsDelivr ${host.replace('.jsdelivr.net', '')} (${branch})`,
          url: assertPublicHttpUrl(`https://${host}/gh/${owner}/${repo}@${branch}/index.json`).href,
        })
      }
    }
    return dedupeCandidates([
      { label: 'GitHub Raw', url: assertPublicHttpUrl(base).href },
      ...cdnCandidates,
    ])
  }

  if (url.pathname.toLowerCase().endsWith('.json')) {
    return [{ label: 'Direct', url: url.href }]
  }
  url.pathname = `${url.pathname.replace(/\/+$/, '')}/index.json`
  url.search = ''
  url.hash = ''
  return [{ label: 'Direct', url: url.href }]
}

function dedupeCandidates(list) {
  const seen = new Set()
  return list.filter((item) => {
    if (seen.has(item.url)) return false
    seen.add(item.url)
    return true
  })
}

function normalizeRepositoryUrl(input) {
  return repositoryIndexCandidates(input)[0].url
}

function stringField(value, max = 500) {
  return String(value ?? '').slice(0, max)
}

function optionalBoolean(value) {
  return value === true
}

function sanitizeMiniapp(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  return {
    icon: stringField(raw.icon, 200),
    accent: /^#[0-9a-fA-F]{6}$/.test(String(raw.accent || '')) ? String(raw.accent) : '',
    summary: stringField(raw.summary, 500),
    launch: ['card', 'fullscreen', 'both'].includes(raw.launch) ? raw.launch : 'both',
    fullscreen: optionalBoolean(raw.fullscreen),
    layout: raw.layout === 'bleed' ? 'bleed' : 'padded',
  }
}

function parsePluginIndex(buffer, indexUrl, sourceUrl) {
  let data
  try {
    data = JSON.parse(buffer.toString('utf8'))
  } catch {
    throw new Error('仓库 index.json 不是有效的 JSON')
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('仓库 index.json 格式不正确')
  }
  if (Number(data.schemaVersion || 1) !== 1) {
    throw new Error(`不支持的模块仓库格式版本：${data.schemaVersion}`)
  }

  const pluginItems = Array.isArray(data.plugins) ? data.plugins : []
  const themeItems = Array.isArray(data.themes) ? data.themes : []
  if (!Array.isArray(data.plugins) && !Array.isArray(data.themes)) {
    throw new Error('仓库 index.json 缺少 plugins 或 themes 数组')
  }
  if (pluginItems.length + themeItems.length > MAX_PLUGINS) {
    throw new Error(`模块数量超过上限（${MAX_PLUGINS}）`)
  }

  const base = new URL(indexUrl)
  const seen = new Set()
  const plugins = []
  const themes = []

  for (const item of pluginItems) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('仓库中存在无效的模块条目')
    }
    const id = stringField(item.id, 80).trim()
    if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) throw new Error(`模块 id 无效：${id || '(空)'}`)
    if (seen.has(id)) throw new Error(`模块 id 重复：${id}`)
    seen.add(id)

    const downloadRaw = stringField(item.download, 2000).trim()
    if (!downloadRaw) throw new Error(`模块 ${id} 缺少 download`)
    const download = new URL(downloadRaw, base)
    assertPublicHttpUrl(download)

    const sha256 = stringField(item.sha256, 64).toLowerCase()
    if (!/^[a-f0-9]{64}$/.test(sha256)) throw new Error(`模块 ${id} 的 sha256 无效`)

    const type = pluginType(item)
    plugins.push({
      id,
      name: stringField(item.name, 120).trim() || id,
      version: stringField(item.version, 50).trim() || '0.0.0',
      type,
      miniapp: type === 'miniapp' ? sanitizeMiniapp(item.miniapp) : null,
      description: stringField(item.description, 1000),
      author: stringField(item.author, 120),
      permissions: Array.isArray(item.permissions)
        ? item.permissions.map((p) => stringField(p, 80)).filter(Boolean).slice(0, 50)
        : [],
      minSdkVersion: stringField(item.minSdkVersion, 50),
      downloadUrl: download.href,
      sha256,
      size: Math.max(0, Number(item.size) || 0),
    })
  }

  for (const item of themeItems) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('仓库中存在无效的主题条目')
    }
    const id = stringField(item.id, 80).trim()
    if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) throw new Error(`主题 id 无效：${id || '(空)'}`)
    if (seen.has(id)) throw new Error(`主题 id 重复：${id}`)
    seen.add(id)

    const downloadRaw = stringField(item.download, 2000).trim()
    if (!downloadRaw) throw new Error(`主题 ${id} 缺少 download`)
    const download = new URL(downloadRaw, base)
    assertPublicHttpUrl(download)

    const sha256 = stringField(item.sha256, 64).toLowerCase()
    if (!/^[a-f0-9]{64}$/.test(sha256)) throw new Error(`主题 ${id} 的 sha256 无效`)

    let preview = ''
    const previewRaw = stringField(item.preview, 2000).trim()
    if (previewRaw) {
      const previewUrl = new URL(previewRaw, base)
      assertPublicHttpUrl(previewUrl)
      preview = previewUrl.href
    }

    themes.push({
      id,
      name: stringField(item.name, 120).trim() || id,
      version: stringField(item.version, 50).trim() || '0.0.0',
      author: stringField(item.author, 120),
      description: stringField(item.description, 1000),
      minSdkVersion: stringField(item.minSdkVersion, 50),
      preview,
      downloadUrl: download.href,
      sha256,
      size: Math.max(0, Number(item.size) || 0),
    })
  }

  return {
    schemaVersion: 1,
    name: stringField(data.name, 160).trim() || '模块仓库',
    description: stringField(data.description, 1000),
    updatedAt: stringField(data.updatedAt, 80),
    url: indexUrl,
    sourceUrl: sourceUrl || indexUrl,
    plugins,
    themes,
  }
}

/** Fetch and validate a plugin repository index. */
export async function fetchPluginRepository(input) {
  const candidates = repositoryIndexCandidates(input)
  const errors = []
  for (const candidate of candidates) {
    try {
      const buffer = await fetchPublicBuffer(candidate.url, {
        maxBytes: MAX_INDEX_BYTES,
        timeoutMs: 12000,
        accept: 'application/json',
      })
      const index = parsePluginIndex(buffer, candidate.url, String(input || '').trim())
      index.fetchedVia = candidate.label
      return index
    } catch (err) {
      errors.push(`${candidate.label}: ${String(err?.message || err)}`)
    }
  }
  throw new Error(`无法获取模块仓库（已尝试 ${candidates.length} 个地址）：${errors.join('；')}`)
}


/** Download one theme from the repository, verify its digest, and install/update it. */
export async function installThemeFromRepository(input, id) {
  const wanted = String(id || '').trim()
  if (!/^[a-z0-9][a-z0-9-]*$/.test(wanted)) throw new Error('主题 id 无效')

  const index = await fetchPluginRepository(input)
  const entry = index.themes.find((t) => t.id === wanted)
  if (!entry) throw new Error('模块仓库中未找到该主题')
  if (!sdkSatisfies(entry.minSdkVersion)) {
    throw new Error(`该主题要求 SDK 版本 ≥ ${entry.minSdkVersion}，当前站点 SDK 版本为 ${SDK_VERSION}`)
  }

  const buffer = await fetchPublicBuffer(entry.downloadUrl, {
    maxBytes: MAX_ZIP_BYTES,
    timeoutMs: 60000,
    accept: 'application/zip,application/octet-stream',
  })

  const digest = crypto.createHash('sha256').update(buffer).digest('hex')
  if (digest !== entry.sha256) {
    throw new Error('主题包 SHA-256 校验失败，已取消安装')
  }

  const inspected = inspectTheme(buffer)
  if (inspected.id !== wanted) {
    throw new Error(`主题 id 不一致：索引为 ${wanted}，压缩包为 ${inspected.id}`)
  }

  const theme = importTheme(buffer)
  return {
    theme,
    repository: {
      name: index.name,
      url: index.sourceUrl || index.url,
      indexUrl: index.url,
    },
  }
}

export function getPluginRepositoryUrl() {
  const stored = String(getSetting('plugin_repository', '') || '').trim()
  if (!stored) return DEFAULT_PLUGIN_REPOSITORY
  // Migrate the previous official GitHub Raw default to the jsDelivr mirror.
  if (LEGACY_PLUGIN_REPOSITORIES.has(stored.toLowerCase())) return DEFAULT_PLUGIN_REPOSITORY
  return stored
}

/** Validate and persist the user-facing repository address. */
export function setPluginRepositoryUrl(input) {
  const raw = String(input || '').trim().replace(/\/+$/, '')
  normalizeRepositoryUrl(raw)
  setSetting('plugin_repository', raw)
  return raw
}

/** Download one plugin from the repository, verify its digest, and install/update it. */
export async function installPluginFromRepository(userId, input, id) {
  const wanted = String(id || '').trim()
  if (!/^[a-z0-9][a-z0-9-]*$/.test(wanted)) throw new Error('模块 id 无效')

  const index = await fetchPluginRepository(input)
  const entry = index.plugins.find((p) => p.id === wanted)
  if (!entry) throw new Error('模块仓库中未找到该模块')
  if (!sdkSatisfies(entry.minSdkVersion)) {
    throw new Error(`该模块要求 SDK 版本 ≥ ${entry.minSdkVersion}，当前站点 SDK 版本为 ${SDK_VERSION}`)
  }

  const buffer = await fetchPublicBuffer(entry.downloadUrl, {
    maxBytes: MAX_ZIP_BYTES,
    timeoutMs: 60000,
    accept: 'application/zip,application/octet-stream',
  })

  const digest = crypto.createHash('sha256').update(buffer).digest('hex')
  if (digest !== entry.sha256) {
    throw new Error('模块包 SHA-256 校验失败，已取消安装')
  }

  const inspected = inspectPlugin(buffer, userId)
  if ((entry.type === 'home-theme') !== (inspected.type === 'home-theme')) {
    throw new Error('主屏幕主题的仓库分类与插件包不一致')
  }
  if (inspected.id !== wanted) {
    throw new Error(`模块 id 不一致：索引为 ${wanted}，压缩包为 ${inspected.id}`)
  }

  const plugin = importPlugin(userId, buffer)
  return {
    plugin,
    repository: {
      name: index.name,
      url: index.sourceUrl || index.url,
      indexUrl: index.url,
    },
  }
}
