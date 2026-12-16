<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- Copyright (C) 2026 YurizonoMika (https://github.com/YurizonoMika) -->

<script setup lang="ts">
import { inject, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { api } from '@/lib/api'
import { auth, isAdmin } from '@/stores/auth'
import { theme } from '@/stores/theme'
import { HOME_THEME_CARDS_CSS } from '@/lib/homeTheme'
import { pushLocalNotification } from '@/stores/notifications'
import { alertDialog, confirmDialog, promptDialog } from '@/stores/dialog'
import type { RuntimePlugin } from '@/lib/types'

const props = defineProps<{
  plugin: RuntimePlugin
  source?: string
  title?: string
  data?: unknown
  kind?: 'widget' | 'page' | 'module' | 'overlay' | 'topbar' | 'footer' | 'editor-tool' | 'settings' | 'notification-settings' | 'miniapp'
  id?: string
  /** miniapp shell bridge: api.close() / api.setTitle() / api.onBeforeClose() */
  onClose?: () => void
  onTitle?: (title: string) => void
  onBeforeClose?: (fn: (() => boolean | Promise<boolean>) | null) => void
  /** mounted inside the fullscreen miniapp shell: fill the available space */
  fullscreen?: boolean
  /** when to mount the plugin: immediately, when scrolled near, or when idle */
  mount?: 'eager' | 'visible' | 'idle'
  /** editor bridge: insert text at the cursor / close the dialog / edit an existing form */
  editor?: {
    insert?: (text: string) => void
    close?: () => void
    edit?: (id: string) => void
  }
}>()

const rootRef = ref<HTMLElement | null>(null)
const hostRef = ref<HTMLElement | null>(null)
const homeCardsCss = inject(HOME_THEME_CARDS_CSS, null)
const loading = ref(true)
const error = ref('')
const resolvedData = ref<any>(null)
const started = ref(false)
let cleanup: (() => void) | undefined
let observer: IntersectionObserver | null = null
let cancelScheduled: (() => void) | null = null

function startLoad() {
  if (started.value) return
  started.value = true
  load()
}

/** Defer the initial load so many plugins don't all mount during first paint. */
function scheduleLoad() {
  const mode = props.mount || 'eager'
  if (mode === 'eager') {
    startLoad()
    return
  }
  if (mode === 'visible') {
    if (typeof IntersectionObserver === 'undefined' || !rootRef.value) {
      startLoad()
      return
    }
    observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          observer?.disconnect()
          observer = null
          startLoad()
        }
      },
      { rootMargin: '400px 0px' }
    )
    observer.observe(rootRef.value)
    return
  }
  // idle
  const ric = (window as any).requestIdleCallback as
    | ((cb: () => void, opts?: { timeout: number }) => number)
    | undefined
  const cic = (window as any).cancelIdleCallback as ((id: number) => void) | undefined
  if (typeof ric === 'function') {
    const id = ric(() => startLoad(), { timeout: 1500 })
    cancelScheduled = () => cic?.(id)
  } else {
    const id = window.setTimeout(() => startLoad(), 120)
    cancelScheduled = () => clearTimeout(id)
  }
}

const FRAMEWORK_CSS = `
  :host { display: block; color: var(--md-on-surface); font-family: var(--md-font, system-ui, sans-serif); overflow-wrap: normal; word-break: normal; }
  * { box-sizing: border-box; }
  h1,h2,h3 { margin: 0 0 .4em; line-height: 1.25; }
  p { margin: .5em 0; color: var(--md-on-surface-variant); }
  a { color: var(--md-primary); }
  .card { background: var(--card-bg, var(--md-surface-container-low)); border-radius: var(--card-radius, var(--md-shape-xl)); padding: 18px; border: var(--card-border, 1px solid color-mix(in srgb, var(--md-outline-variant) 50%, transparent)); }
  .btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: 38px; padding: 0 18px; border: none; border-radius: var(--btn-radius, var(--md-shape-full)); background: transparent; color: var(--md-primary); font-weight: 600; cursor: pointer; }
  .btn-filled { background: var(--md-primary); color: var(--md-on-primary); }
  .btn-tonal { background: var(--md-secondary-container); color: var(--md-on-secondary-container); }
  .btn-outlined { border: 1px solid var(--md-outline); }
  .btn-danger { background: var(--md-error-container); color: var(--md-on-error-container); }
  .btn-sm { min-height: 32px; padding: 0 12px; font-size: .82rem; }
  .chip { display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 12px; border-radius: var(--chip-radius, var(--md-shape-sm, 8px)); background: var(--md-secondary-container); color: var(--md-on-secondary-container); font-size: .8rem; border: none; cursor: pointer; }
  .chip.active { background: var(--md-primary); color: var(--md-on-primary); }
  .badge { display: inline-flex; padding: 2px 8px; border-radius: var(--badge-radius, var(--md-shape-full)); font-size: .68rem; font-weight: 700; background: var(--md-secondary-container); color: var(--md-on-secondary-container); white-space: nowrap; }
  input, select, textarea { font: inherit; color: inherit; }
  img, video, canvas { max-width: 100%; }
  code, pre { font-family: var(--md-font-mono, monospace); background: var(--md-surface-container-high); border-radius: var(--md-shape-sm, 8px); }
  code { padding: 2px 6px; }
  pre { padding: 12px; overflow: auto; }
  .table-wrap { width: 100%; overflow-x: auto; -webkit-overflow-scrolling: touch; border: 1px solid var(--md-outline-variant); border-radius: var(--card-radius, var(--md-shape-lg, 16px)); background: var(--md-surface-container-low); }
  .table-wrap > table { width: max-content; min-width: 100%; margin: 0; border: none; border-radius: 0; }
  :where(table) { width: 100%; border-collapse: collapse; font-size: 0.875rem; font-variant-numeric: tabular-nums; }
  :where(th, td) { text-align: left; padding: 10px 12px; border-bottom: 1px solid var(--md-outline-variant); vertical-align: middle; overflow-wrap: break-word; }
  :where(th) { color: var(--md-on-surface-variant); font-weight: 600; white-space: nowrap; }
  :where(tbody tr:last-child td) { border-bottom: none; }
  @media (max-width: 680px) {
    :where(table:not(.table-cards)) { display: block; overflow-x: auto; -webkit-overflow-scrolling: touch; max-width: 100%; }
    :where(table:not(.table-cards)) :where(th, td) { white-space: nowrap; }
    table.table-cards, table.table-cards thead, table.table-cards tbody, table.table-cards tr, table.table-cards td { display: block; width: 100%; }
    table.table-cards thead { display: none; }
    table.table-cards tbody { display: flex; flex-direction: column; gap: 10px; }
    table.table-cards tr { background: var(--md-surface-container-low); border: 1px solid var(--md-outline-variant); border-radius: var(--card-radius, var(--md-shape-lg, 16px)); padding: 12px 14px; }
    table.table-cards td { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; padding: 5px 0; border-bottom: 1px dashed color-mix(in srgb, var(--md-outline-variant) 55%, transparent); text-align: right; }
    table.table-cards td:last-child { border-bottom: none; }
    table.table-cards td::before { content: attr(data-label); color: var(--md-on-surface-variant); font-size: 0.78rem; font-weight: 600; flex: none; text-align: left; }
    table.table-cards td[data-primary] { display: block; text-align: left; padding: 0 0 8px; margin-bottom: 4px; border-bottom: 1px solid var(--md-outline-variant); font-size: 0.96rem; font-weight: 600; }
    table.table-cards td[data-primary]::before { display: none; }
    table.table-cards td[data-actions] { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 8px; padding: 10px 0 0; margin-top: 4px; border-top: 1px solid color-mix(in srgb, var(--md-outline-variant) 60%, transparent); border-bottom: none; }
    table.table-cards td[data-actions]::before { display: none; }
  }
`

function unwrap(r: any) {
  return r && typeof r === 'object' && 'data' in r ? r.data : r
}

/** Adopt active home-theme widget adaptation stylesheet inside the plugin's shadow root. */
function applyHomeCardsCss(host: HTMLElement, root: ShadowRoot) {
  const css = homeCardsCss?.value || ''
  if (css) {
    host.setAttribute('data-in-home-theme', '1')
    try {
      const sheet = new CSSStyleSheet()
      sheet.replaceSync(css)
      root.adoptedStyleSheets = [sheet]
    } catch {
      root.adoptedStyleSheets = []
    }
  } else {
    host.removeAttribute('data-in-home-theme')
    root.adoptedStyleSheets = []
  }
}

/** Link the active theme stylesheet into a plugin's shadow root. */
function applyShadowTheme(root: ShadowRoot) {
  let link = root.querySelector('link.oc-plugin-theme') as HTMLLinkElement | null
  if (theme.hasCss && theme.cssUrl) {
    if (!link) {
      link = document.createElement('link')
      link.rel = 'stylesheet'
      link.className = 'oc-plugin-theme'
      root.appendChild(link)
    }
    if (link.getAttribute('href') !== theme.cssUrl) link.setAttribute('href', theme.cssUrl)
  } else if (link) {
    link.remove()
  }
}

function makeApi(pluginId: string, owner: string) {
  const base = `/plugins/${pluginId}`
  const q = (extra?: Record<string, string>) => {
    const params = new URLSearchParams(extra || {})
    if (owner) params.set('username', owner)
    const s = params.toString()
    return s ? `?${s}` : ''
  }
  const assetUrl = (name: string) =>
    `/api/plugins/${pluginId}/storage/${encodeURIComponent(name)}${q()}`
  return {
    pluginId,
    owner,
    get isAdmin() {
      return isAdmin()
    },
    /** bundled asset URL with rev cache-busting + owner scoping */
    asset: (relPath: string) => {
      const clean = String(relPath || '').replace(/^\/+/, '')
      const enc = clean.split('/').map(encodeURIComponent).join('/')
      const params = new URLSearchParams({ rev: props.plugin.rev })
      if (owner) params.set('username', owner)
      return `/api${base}/asset/${enc}?${params.toString()}`
    },
    /** register a close guard for the fullscreen shell (false vetoes close) */
    onBeforeClose: (fn: (() => boolean | Promise<boolean>) | null) =>
      props.onBeforeClose?.(fn),
    editor: props.editor,
    dialog: {
      confirm: (opts: any) => confirmDialog(opts),
      alert: (opts: any) => alertDialog(opts),
      prompt: (opts: any) => promptDialog(opts),
    },
    notifyLocal: (input: any) =>
      pushLocalNotification({ ...(input || {}), pluginId }),
    /** close the fullscreen miniapp shell (no-op when embedded) */
    close: () => props.onClose?.(),
    /** set the fullscreen shell's title (no-op when embedded) */
    setTitle: (title: string) => props.onTitle?.(String(title ?? '')),
    call(route: string, opts: { method?: string; body?: unknown; query?: Record<string, string> } = {}) {
      return api(`${base}/call/${route}${q(opts.query)}`, { method: opts.method || 'GET', body: opts.body }).then(unwrap)
    },
    data(source: string, query?: Record<string, string>) {
      return api(`${base}/data/${source}${q(query)}`, { auth: false }).then(unwrap)
    },
    storage: {
      url: assetUrl,
      list: () => api(`${base}/storage${q()}`),
      upload: (files: File[], onProgress?: (ratio: number) => void) =>
        sendFiles('POST', `${base}/storage${q()}`, 'files', files, onProgress),
      replace: (name: string, file: File, onProgress?: (ratio: number) => void) =>
        sendFiles('PUT', `${base}/storage/${encodeURIComponent(name)}${q()}`, 'file', [file], onProgress),
      remove: (name: string) => api(`${base}/storage/${encodeURIComponent(name)}${q()}`, { method: 'DELETE' }),
      removeBefore: (date: string) => api(`${base}/storage${q({ before: date })}`, { method: 'DELETE' }),
    },
  }
}

/** Multipart upload with progress via XHR (fetch can't report upload progress). */
function sendFiles(
  method: string,
  path: string,
  field: string,
  files: File[],
  onProgress?: (ratio: number) => void
): Promise<any> {
  return new Promise((resolve, reject) => {
    const form = new FormData()
    for (const f of files) form.append(field, f)
    const xhr = new XMLHttpRequest()
    xhr.open(method, `/api${path}`)
    xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest')
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total)
    }
    xhr.onload = () => {
      let data: any = null
      try {
        data = JSON.parse(xhr.responseText)
      } catch {
        data = null
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data)
      else reject(new Error(data?.error || `请求失败 (${xhr.status})`))
    }
    xhr.onerror = () => reject(new Error('网络错误'))
    xhr.send(form)
  })
}

function interpolate(template: string, data: unknown): string {
  const value = data && typeof data === 'object' ? (data as Record<string, unknown>) : {}
  return template.replace(/\{\{\s*([\w.$-]+)\s*\}\}/g, (_m, path: string) => {
    const result = path.split('.').reduce<unknown>((acc, key) => {
      if (acc && typeof acc === 'object') return (acc as Record<string, unknown>)[key]
      return undefined
    }, value)
    if (result === undefined || result === null) return ''
    return typeof result === 'object' ? JSON.stringify(result) : String(result)
  })
}

function stripScripts(html: string): string {
  let out = String(html || '')
  out = out.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '').replace(/<script\b[^>]*\/?>/gi, '')
  out = out.replace(/\s+on[a-zA-Z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/g, '')
  out = out.replace(
    /(\s(?:href|src|action|formaction|xlink:href)\s*=\s*)(["'])\s*javascript:[^"']*\2/gi,
    '$1$2#$2'
  )
  return out
}

// monotonic load token: every await checkpoint verifies the load is still
// current, so unmount / plugin switches can never mount a stale instance
let loadSeq = 0

async function load() {
  const seq = ++loadSeq
  loading.value = true
  error.value = ''
  cleanup?.()
  cleanup = undefined
  const owner = props.plugin.owner || ''
  const ownerQs = owner ? `&username=${encodeURIComponent(owner)}` : ''
  try {
    let data: any = props.data ?? null
    const source = props.source || props.plugin.cardSources[0]?.id
    if (data == null && source) {
      const res = await api<{ data: unknown }>(
        `/plugins/${props.plugin.id}/data/${source}${owner ? `?username=${encodeURIComponent(owner)}` : ''}`
      )
      if (seq !== loadSeq) return
      data = res.data
    }
    resolvedData.value = data

    const template = props.plugin.hasUi
      ? await api<string>(
          `/plugins/${props.plugin.id}/ui?rev=${encodeURIComponent(props.plugin.rev)}${ownerQs}`
        )
      : ''
    if (seq !== loadSeq) return

    loading.value = false
    if (props.plugin.hasUi || props.plugin.hasJs) {
      await nextTick()
      if (seq !== loadSeq) return
      const host = hostRef.value
      if (host) {
        const root = host.shadowRoot || host.attachShadow({ mode: 'open' })
        // reserved <style> slot for the framework base; the active theme is
        // linked (so a theme also styles the native UI components plugins render
        // through, and its relative assets/fonts resolve)
        root.innerHTML = `<style></style>` + (template ? interpolate(stripScripts(template), data || {}) : '')
        const base = root.querySelector('style')
        if (base) base.textContent = FRAMEWORK_CSS
        applyShadowTheme(root)
        applyHomeCardsCss(host, root)
        if (props.plugin.hasJs) {
          try {
            const mod = await import(
              /* @vite-ignore */ `/api/plugins/${props.plugin.id}/asset/ui.js?rev=${encodeURIComponent(props.plugin.rev)}${ownerQs}`
            )
            if (seq !== loadSeq) return
            if (typeof mod?.mount === 'function') {
              const returned = mod.mount({
                pluginId: props.plugin.id,
                kind: props.kind || 'widget',
                id: props.id || '',
                root,
                host,
                owner,
                fullscreen: Boolean(props.fullscreen),
                data: resolvedData.value,
                api: makeApi(props.plugin.id, owner),
              })
              if (seq !== loadSeq) {
                // superseded while mounting — tear the fresh instance down
                try {
                  if (typeof returned === 'function') returned()
                } catch {
                  /* noop */
                }
                return
              }
              cleanup = typeof returned === 'function' ? returned : undefined
            }
          } catch (e: any) {
            console.error(`[plugin:${props.plugin.id}] ui.js failed`, e)
            if (seq === loadSeq) {
              error.value = `脚本加载失败：${e?.message || e}`
            }
          }
        }
      }
    }
  } catch (e: any) {
    error.value = String(e?.message || e)
    loading.value = false
  }
}

onBeforeUnmount(() => {
  loadSeq++
  observer?.disconnect()
  cancelScheduled?.()
  cleanup?.()
})
onMounted(scheduleLoad)
watch(
  () => `${props.plugin.id}:${props.source || ''}:${auth.user ? 'auth' : 'guest'}`,
  () => {
    if (started.value) load()
  }
)
// keep the plugin's shadow DOM in sync when the active theme or home-theme changes
watch(
  () => `${theme.id}:${theme.cssUrl}`,
  () => {
    const root = hostRef.value?.shadowRoot
    if (root) applyShadowTheme(root)
  }
)
watch(
  () => homeCardsCss?.value || '',
  () => {
    const host = hostRef.value
    const root = host?.shadowRoot
    if (host && root) applyHomeCardsCss(host, root)
  }
)
</script>

<template>
  <div ref="rootRef" class="plugin-view" :class="{ 'plugin-view-full': fullscreen }">
    <div
      v-if="loading"
      class="skeleton"
      :style="
        kind === 'topbar'
          ? 'height: 42px; width: 128px; border-radius: var(--md-shape-full)'
          : 'height: 84px; border-radius: var(--md-shape-xl)'
      "
    />
    <div v-else-if="error" class="plugin-error md-muted">
      <span>插件加载失败：{{ error }}</span>
      <button class="btn btn-outlined btn-sm" @click="load">重试</button>
    </div>
    <template v-else>
      <div v-if="plugin.hasUi || plugin.hasJs" ref="hostRef" class="plugin-ui" :class="{ 'plugin-ui-widget': kind === 'widget' }" />
      <div v-else class="plugin-default card">
        <h3 class="plugin-default-title">{{ title || plugin.name }}</h3>
        <pre v-if="resolvedData">{{ JSON.stringify(resolvedData, null, 2) }}</pre>
        <p v-else class="md-muted">该插件未提供 UI。</p>
      </div>
    </template>
  </div>
</template>

<style scoped>
/* fullscreen shell: let the plugin surface stretch to the whole body */
.plugin-view-full {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.plugin-view-full > .plugin-ui {
  flex: 1;
  min-height: 0;
}
.plugin-ui-widget {
  container-type: inline-size;
}
.plugin-default-title {
  font-size: 1.05rem;
  font-weight: 700;
  margin-bottom: 10px;
}
.plugin-default pre {
  font-family: var(--md-font-mono);
  font-size: 0.8rem;
  background: var(--md-surface-container-high);
  padding: 12px;
  border-radius: var(--md-shape-md);
  overflow: auto;
  max-height: 260px;
}
.plugin-error {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  font-size: 0.84rem;
  color: var(--md-error);
}
</style>
