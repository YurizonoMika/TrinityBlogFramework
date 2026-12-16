<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- Copyright (C) 2026 YurizonoMika (https://github.com/YurizonoMika) -->

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, provide, ref, shallowRef } from 'vue'
import { useRouter } from 'vue-router'
import DOMPurify from 'dompurify'
import type { Card, HomepageSettings, Moment, Post, PublicProfile, SiteSettings, User } from '@/lib/types'
import { HOME_THEME_CARDS_CSS, mountHomeCardsCss, type HomeTheme } from '@/lib/homeTheme'
import { api } from '@/lib/api'
import { plugins } from '@/lib/plugins'
import { launchMiniapp } from '@/stores/miniapps'
import CardShell from './CardShell.vue'
import HomeCardContent from './HomeCardContent.vue'
import WelcomeBanner from './WelcomeBanner.vue'

const props = defineProps<{
  theme: HomeTheme
  profile: PublicProfile
  homepage: HomepageSettings
  site: SiteSettings
  username: string
  cards: Card[]
  posts: Post[]
  moments: Moment[]
  canEdit: boolean
  viewer: User | null
  ownerId: number | null
}>()
const emit = defineEmits<{ failed: []; edit: [] }>()
const router = useRouter()
const host = ref<HTMLElement>()
const slots = shallowRef(new Set<string>())
const targets = computed(() => props.cards.map((card) => {
  const body = 'body-' + card.id
  const full = 'card-' + card.id
  const name = slots.value.has(body) ? body : slots.value.has(full) ? full : 'cards'
  return { card, name, bare: name === body }
}).filter(({ name }) => slots.value.has(name)))

const controller = new AbortController()
const { signal } = controller
let dispose: (() => void) | undefined
let disposeCardsCss: (() => void) | undefined
let observer: MutationObserver | undefined

provide(HOME_THEME_CARDS_CSS, computed(() => props.theme.cardsCss || ''))

onBeforeUnmount(() => {
  observer?.disconnect()
  controller.abort()
  try { disposeCardsCss?.() } catch { /* noop */ }
  try { dispose?.() } catch (err) { console.warn('主屏幕主题清理失败', err) }
})

onMounted(async () => {
  const { theme, profile, homepage, site, cards, posts } = props
  try {
    if (theme.cardsCss) {
      disposeCardsCss = mountHomeCardsCss(theme.id, theme.cardsCss)
    }
    const root = host.value!.attachShadow({ mode: 'open' })
    const base = new URL(theme.assetBase, location.origin)
    const asset = (path: string) => {
      const url = new URL(path, base)
      if (!url.href.startsWith(base.href + 'sources/')) throw new Error('主题资源应放在 sources/ 下')
      return url.href
    }
    if (theme.css) {
      const sheet = new CSSStyleSheet({ baseURL: base.href })
      sheet.replaceSync(theme.css)
      root.adoptedStyleSheets = [sheet]
    }
    root.append(DOMPurify.sanitize(theme.html, {
      RETURN_DOM_FRAGMENT: true,
      ADD_TAGS: ['slot'],
      FORBID_TAGS: ['style', 'script', 'link', 'base'],
    }))
    for (const el of root.querySelectorAll<HTMLElement>('[data-asset]')) {
      el.setAttribute('src', asset(el.dataset.asset!))
    }
    if (theme.hasScript) {
      const mod = await import(/* @vite-ignore */ new URL('home.js', base).href)
      if (signal.aborted) return
      if (typeof mod.mount !== 'function') throw new Error('home.js 需要导出 mount(ctx)')
      // Pass plain snapshots so theme edits never mutate Vue's model.
      const miniapps = plugins.list.filter((p) => p.type === 'miniapp')
      const activePlugins = plugins.list.filter((p) => !p.type || p.type === 'plugin')
      const data = JSON.parse(JSON.stringify({
        profile,
        homepage,
        site,
        cards,
        posts,
        moments: props.moments,
        miniapps,
        plugins: activePlugins,
        viewer: props.viewer,
        options: theme.options || {},
      }))
      const cleanup = await mod.mount({
        ...data,
        root,
        host: host.value,
        asset,
        signal,
        owner: profile.username,
        canEdit: props.canEdit,
        navigate: (path: string) => router.push(path),
        openEditMode: () => emit('edit'),
        launchMiniapp: (id: string, launchData?: Record<string, any>) => {
          const target = plugins.list.find((p) => p.id === id && p.type === 'miniapp')
          if (!target) return false
          launchMiniapp(target, launchData)
          return true
        },
        saveOptions: async (next: Record<string, any>) => {
          if (!props.canEdit) return null
          const qs = props.ownerId && props.viewer?.id !== props.ownerId ? `?userId=${props.ownerId}` : ''
          const res = await api<{ options: Record<string, any> }>(`/settings/home-theme-options${qs}`, {
            method: 'PUT',
            body: { themeId: theme.id, options: next },
          })
          return res.options
        },
      })
      if (typeof cleanup === 'function') {
        if (signal.aborted) cleanup()
        else dispose = cleanup
      }
    }
    if (signal.aborted) return
    if (!root.childElementCount && !root.textContent?.trim()) throw new Error('主题没有生成内容')
    // Render only requested native components. JS may change slots after mounting.
    const sync = () => {
      const next = new Set(Array.from(root.querySelectorAll('slot'), (el) => el.name))
      if (slots.value.size !== next.size || [...next].some((name) => !slots.value.has(name))) slots.value = next
    }
    sync()
    observer = new MutationObserver(sync)
    observer.observe(root, { childList: true, subtree: true, attributeFilter: ['name'] })
  } catch (err) {
    if (signal.aborted) return
    console.error('主屏幕主题加载失败', theme.id, err)
    emit('failed')
  }
})
</script>

<template>
  <div ref="host" class="home-theme-host" :data-home-theme="theme.id">
    <WelcomeBanner v-if="slots.has('banner')" slot="banner" :profile="profile" :homepage="homepage" :username="username" />
    <template v-for="{ card, name, bare } in targets" :key="card.id">
      <div v-if="bare" :slot="name" :data-card-type="card.type">
        <HomeCardContent :card="card" :profile="profile" :username="username" :posts="posts" />
      </div>
      <CardShell v-else :slot="name" :card="card">
        <HomeCardContent :card="card" :profile="profile" :username="username" :posts="posts" />
      </CardShell>
    </template>
  </div>
</template>
