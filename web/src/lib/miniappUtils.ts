// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 YurizonoMika (https://github.com/YurizonoMika)

import type { RuntimePlugin } from '@/lib/types'

/* ------------------------------------------------------------------ */
/* shared miniapp presentation helpers (shell / card / center / editor) */
/* ------------------------------------------------------------------ */

/** Asset icons contain '/' or '.'; anything else is a Material icon name. */
export function isMiniappAssetIcon(plugin: RuntimePlugin): boolean {
  return /[/.]/.test(plugin.miniapp?.icon || '')
}

/** Bundled icon URL with rev cache-busting and owner scoping. */
export function getMiniappIconUrl(plugin: RuntimePlugin): string {
  if (!isMiniappAssetIcon(plugin)) return ''
  const icon = (plugin.miniapp?.icon || '').replace(/^\/+/, '')
  const params = new URLSearchParams({ rev: plugin.rev })
  if (plugin.owner) params.set('username', plugin.owner)
  const enc = icon.split('/').map(encodeURIComponent).join('/')
  return `${plugin.assetBase}/${enc}?${params.toString()}`
}

/** Accent tint for icon tiles; image icons get no tinted backdrop. */
export function getMiniappTileStyle(plugin: RuntimePlugin): Record<string, string> {
  if (isMiniappAssetIcon(plugin)) return {}
  const accent = plugin.miniapp?.accent
  return accent
    ? {
        background: `color-mix(in srgb, ${accent} 16%, transparent)`,
        color: accent,
      }
    : {}
}

/* ------------------------------------------------------------------ */
/* embedded-content parser: [[plugin:id/module]] and [[miniapp:id]]     */
/* with optional |{...} JSON props (balanced-brace scan, nested-safe)   */
/* ------------------------------------------------------------------ */

export type EmbedSegment =
  | { type: 'md'; text: string }
  | { type: 'module'; pluginId: string; moduleId: string; props: unknown; index: number }
  | { type: 'miniapp'; pluginId: string; props: unknown; index: number }

/** Index just past the matching '}' of the object starting at `start`, or -1. */
function scanBalancedJson(source: string, start: number): number {
  let depth = 0
  let inString = false
  let escaped = false
  for (let i = start; i < source.length; i += 1) {
    const ch = source[i]
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') inString = true
    else if (ch === '{') depth += 1
    else if (ch === '}') {
      depth -= 1
      if (depth === 0) return i + 1
    }
  }
  return -1
}

const START_RE = /\[\[(plugin|miniapp):/g

/**
 * Split post content into markdown / plugin-module / miniapp segments.
 * Malformed embeds are left untouched as markdown text. Shared by the post
 * view and the editor preview so the two parsers can never drift apart.
 */
export function splitEmbeds(content: string): EmbedSegment[] {
  const out: EmbedSegment[] = []
  let last = 0
  let match: RegExpExecArray | null
  START_RE.lastIndex = 0
  while ((match = START_RE.exec(content))) {
    const start = match.index
    const kind = match[1]
    let i = start + match[0].length

    const idMatch = /^[a-z0-9-]+/.exec(content.slice(i))
    if (!idMatch) continue
    const pluginId = idMatch[0]
    i += pluginId.length

    let moduleId = ''
    if (kind === 'plugin') {
      if (content[i] !== '/') continue
      i += 1
      const modMatch = /^[\w-]+/.exec(content.slice(i))
      if (!modMatch) continue
      moduleId = modMatch[0]
      i += moduleId.length
    }

    let props: unknown = null
    if (content[i] === '|') {
      if (content[i + 1] !== '{') continue
      const end = scanBalancedJson(content, i + 1)
      if (end < 0) continue
      try {
        props = JSON.parse(content.slice(i + 1, end))
      } catch {
        props = null
      }
      i = end
    }

    if (content.slice(i, i + 2) !== ']]') continue
    i += 2

    if (start > last) out.push({ type: 'md', text: content.slice(last, start) })
    out.push(
      kind === 'miniapp'
        ? { type: 'miniapp', pluginId, props, index: start }
        : { type: 'module', pluginId, moduleId, props, index: start }
    )
    last = i
    START_RE.lastIndex = i
  }
  if (last < content.length) out.push({ type: 'md', text: content.slice(last) })
  return out
}
