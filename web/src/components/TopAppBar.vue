<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- Copyright (C) 2026 YurizonoMika (https://github.com/YurizonoMika) -->

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AppIcon from './AppIcon.vue'
import PluginView from './PluginView.vue'
import NotificationBell from './NotificationBell.vue'
import { auth, logout, can } from '@/stores/auth'
import { site, toggleTheme } from '@/stores/site'
import { openPalette } from '@/stores/palette'
import { plugins, listMiniapps } from '@/lib/plugins'
import { usePageOwner } from '@/lib/scope'

const route = useRoute()
const router = useRouter()

const accountOpen = ref(false)
const mobileOpen = ref(false)
const scrolled = ref(false)
const accountRef = ref<HTMLElement | null>(null)

// dynamic nav collapse: if the nav can't fit on one line, show a menu instead
const topbarInner = ref<HTMLElement | null>(null)
const navMeasure = ref<HTMLElement | null>(null)
const brandRef = ref<any>(null)
const searchRef = ref<HTMLElement | null>(null)
const actionsRef = ref<HTMLElement | null>(null)
const writeRef = ref<any>(null)
const topbarCenterRef = ref<HTMLElement | null>(null)
const collapsed = ref(false)
const topbarWidth = ref(0) // cached natural width of plugin topbar components (max seen)
const writeWidth = ref(0) // cached width of the write button (it hides when collapsed)
let collapseAt = 0 // container width at which we last collapsed (hysteresis)
let resizeObserver: ResizeObserver | null = null

const title = computed(() => site.site.title || '我的主页')
const logo = computed(() => site.site.icon || '/favicon.svg')
const topbarPlugins = computed(() =>
  plugins.list.flatMap((p) => (p.topbars || []).map((tb) => ({ plugin: p, topbar: tb })))
)
const pluginPages = computed(() =>
  plugins.list.flatMap((p) =>
    (p.pages || []).map((pg) => ({ path: `/p/${p.id}/${pg.id}`, title: pg.title, icon: pg.icon || 'extension' }))
  )
)
// the user the current page is scoped to (params / query / account pages).
// The brand always links to the whole-site home.
const routeUsername = usePageOwner()
const navItems = computed(() => {
  const u = routeUsername.value
  const query = u ? { username: u } : {}
  const home = u ? `/user/${encodeURIComponent(u)}` : '/'
  return [
    { path: home, to: home, title: '首页', icon: 'home' },
    { path: '/blog', to: { path: '/blog', query }, title: '博客', icon: 'article' },
    { path: '/moments', to: { path: '/moments', query }, title: '动态', icon: 'chat' },
    // miniapp center: only present while at least one miniapp is available
    ...(listMiniapps().length
      ? [{ path: '/miniapps', to: { path: '/miniapps', query }, title: '小程序', icon: 'widgets' }]
      : []),
    ...pluginPages.value.map((p) => ({
      path: p.path,
      to: { path: p.path, query },
      title: p.title,
      icon: p.icon,
    })),
  ]
})
const initial = computed(() => {
  const name = auth.user?.display_name || auth.user?.username || 'A'
  return name.trim().charAt(0).toUpperCase()
})

function measure() {
  const bar = topbarInner.value
  const nav = navMeasure.value
  if (!bar || !nav) return
  const need = nav.offsetWidth
  if (!need) return
  // plugin topbar components are treated like nav items: they collapse together.
  // measure their width only while laid out, and keep the WIDEST value seen so a
  // fluid component shrinking under pressure can't make us "fit" and pop back out
  const center = topbarCenterRef.value
  if (center && center.offsetParent !== null) {
    // scrollWidth keeps the natural content width even while flexbox squeezes
    // the center to zero on a narrow window.
    topbarWidth.value = Math.max(topbarWidth.value, center.offsetWidth, center.scrollWidth)
  }
  const brandEl = brandRef.value?.$el || brandRef.value
  const brandWidth = Number(brandEl?.offsetWidth) || 0
  if (!auth.user || !can('post')) {
    // Do not reserve space for a write button this visitor does not have.
    writeWidth.value = 0
  } else {
    const writeEl = writeRef.value?.$el || writeRef.value
    if (writeEl && writeEl.offsetParent !== null) {
      const measured = Number(writeEl.offsetWidth) || 0
      writeWidth.value = Math.max(Number(writeWidth.value) || 0, measured)
    }
  }
  const others =
    brandWidth +
    (searchRef.value?.offsetWidth || 0) +
    (actionsRef.value?.offsetWidth || 0) +
    writeWidth.value +
    72
  const avail = bar.clientWidth
  const required = others + need + topbarWidth.value
  if (!Number.isFinite(required)) return
  // hysteresis: collapse as soon as it doesn't fit, but only expand again once the
  // container grew past the collapse point AND there is comfortable headroom.
  // This keeps the tabs/topbar inside the menu while the page keeps getting narrower.
  if (!collapsed.value) {
    if (avail < required) {
      collapsed.value = true
      collapseAt = avail
    }
  } else if (avail > collapseAt + 64 && avail > required) {
    collapsed.value = false
  }
}

function isActive(path: string) {
  if (path === '/') return route.path === '/'
  return route.path.startsWith(path)
}

function onDocClick(e: MouseEvent) {
  if (accountRef.value && !accountRef.value.contains(e.target as Node)) {
    accountOpen.value = false
  }
}

function doLogout() {
  logout()
  accountOpen.value = false
  mobileOpen.value = false
  router.push('/')
}

watch(
  () => [navItems.value.length, title.value, topbarPlugins.value.length].join(),
  () => {
    topbarWidth.value = 0 // re-measure the plugin top bar set
    nextTick(measure)
  }
)

watch(
  () => [auth.user?.id, can('post')],
  () => {
    writeWidth.value = 0
    nextTick(measure)
  }
)

function onScroll() {
  scrolled.value = window.scrollY > 8
}

onMounted(() => {
  document.addEventListener('click', onDocClick)
  onScroll()
  window.addEventListener('scroll', onScroll, { passive: true })
  if (typeof ResizeObserver !== 'undefined' && topbarInner.value) {
    resizeObserver = new ResizeObserver(() => measure())
    resizeObserver.observe(topbarInner.value)
    if (topbarCenterRef.value) resizeObserver.observe(topbarCenterRef.value)
  }
  window.addEventListener('resize', measure)
  nextTick(measure)
  // plugin topbar components may mount asynchronously — re-measure shortly after
  window.setTimeout(measure, 300)
  window.setTimeout(measure, 1200)
})
onUnmounted(() => {
  document.removeEventListener('click', onDocClick)
  window.removeEventListener('scroll', onScroll)
  resizeObserver?.disconnect()
  window.removeEventListener('resize', measure)
})
</script>

<template>
  <header class="topbar" :class="{ scrolled }">
    <div ref="topbarInner" class="topbar-inner">
      <router-link ref="brandRef" class="brand" to="/" @click="mobileOpen = false">
        <img class="brand-logo" :src="logo" alt="" />
        <span class="brand-name">{{ title }}</span>
      </router-link>

      <nav v-show="!collapsed" class="nav">
        <router-link
          v-for="item in navItems"
          :key="item.path"
          :to="item.to"
          :class="{ active: isActive(item.path) }"
        >
          <AppIcon :name="item.icon" :size="18" /><span>{{ item.title }}</span>
        </router-link>
      </nav>

      <!-- hidden copy used to measure the nav's natural width -->
      <nav ref="navMeasure" class="nav nav-measure" aria-hidden="true">
        <a v-for="item in navItems" :key="item.path">
          <AppIcon :name="item.icon" :size="18" /><span>{{ item.title }}</span>
        </a>
      </nav>

      <div v-if="!collapsed" class="topbar-center">
        <div ref="topbarCenterRef" class="topbar-center-inner">
          <PluginView
            v-for="t in topbarPlugins"
            :key="`${t.plugin.id}-${t.topbar.id}`"
            :plugin="t.plugin"
            kind="topbar"
            :id="t.topbar.id"
          />
        </div>
      </div>

      <div class="topbar-right">
        <button ref="searchRef" class="search-trigger" type="button" @click="openPalette()">
          <AppIcon name="search" :size="18" />
          <span class="search-label">搜索与快捷指令</span>
          <kbd class="search-kbd">⌘K</kbd>
        </button>

        <div ref="actionsRef" class="actions">
          <button class="icon-btn" :title="site.theme === 'dark' ? '浅色模式' : '深色模式'" @click="toggleTheme">
            <AppIcon :name="site.theme === 'dark' ? 'light_mode' : 'dark_mode'" :size="20" />
          </button>

          <NotificationBell />

          <router-link v-if="auth.user && can('post')" v-show="!collapsed" ref="writeRef" to="/write" class="btn btn-tonal btn-sm write-btn">
            <AppIcon name="edit" :size="16" /><span>写文章</span>
          </router-link>

          <div v-if="auth.user" ref="accountRef" class="account">
            <button class="avatar-trigger" @click.stop="accountOpen = !accountOpen">
              <img v-if="auth.user.avatar" :src="auth.user.avatar" alt="" class="avatar sm" />
              <span v-else class="avatar sm">{{ initial }}</span>
            </button>
            <div v-if="accountOpen" class="menu account-menu">
              <div class="account-head">
                <strong>{{ auth.user.display_name || auth.user.username }}</strong>
                <span class="md-muted">@{{ auth.user.username }}</span>
              </div>
              <div class="menu-divider" />
              <router-link class="menu-item" :to="`/user/${auth.user.username}`" @click="accountOpen = false">
                <AppIcon name="person" :size="18" />我的主页
              </router-link>
              <router-link class="menu-item" to="/settings" @click="accountOpen = false">
                <AppIcon name="settings" :size="18" />用户设置
              </router-link>
              <router-link class="menu-item" to="/write" @click="accountOpen = false">
                <AppIcon name="add_box" :size="18" />新建帖子
              </router-link>
              <div class="menu-divider" />
              <button class="menu-item danger" @click="doLogout">
                <AppIcon name="logout" :size="18" />退出登录
              </button>
            </div>
          </div>

          <button v-show="collapsed" class="icon-btn mobile-toggle" @click="mobileOpen = !mobileOpen">
            <AppIcon :name="mobileOpen ? 'close' : 'menu'" :size="22" />
          </button>
        </div>
      </div>
    </div>

    <transition name="drawer">
      <div v-if="collapsed && mobileOpen" class="mobile-nav md-container">
        <router-link
          v-for="item in navItems"
          :key="item.path"
          :to="item.to"
          :class="{ active: isActive(item.path) }"
          @click="mobileOpen = false"
        >
          <AppIcon :name="item.icon" :size="18" />{{ item.title }}
        </router-link>
        <router-link v-if="auth.user" to="/settings" @click="mobileOpen = false">
          <AppIcon name="settings" :size="18" />用户设置
        </router-link>
        <router-link v-if="auth.user && can('post')" to="/write" @click="mobileOpen = false">
          <AppIcon name="edit" :size="18" />写文章
        </router-link>
        <!-- plugin topbar components collapse into the menu too -->
        <div v-if="topbarPlugins.length" class="mobile-topbars">
          <PluginView
            v-for="t in topbarPlugins"
            :key="`m-${t.plugin.id}-${t.topbar.id}`"
            :plugin="t.plugin"
            kind="topbar"
            :id="t.topbar.id"
          />
        </div>
      </div>
    </transition>
  </header>
</template>

<style scoped>
.topbar {
  position: sticky;
  top: 0;
  z-index: 50;
  border-bottom: 1px solid transparent;
  transition: border-color var(--md-dur-effects-default) var(--md-ease-effects-default);
}
.topbar.scrolled {
  border-bottom-color: color-mix(in srgb, var(--md-outline-variant) 50%, transparent);
}
/* The blur lives on a ::before layer, so the bar itself is NOT a backdrop root.
   Otherwise its dropdown menus (descendants) could not sample/blur the page. */
.topbar::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
  background: var(--topbar-bg);
  backdrop-filter: var(--topbar-blur);
  -webkit-backdrop-filter: var(--topbar-blur);
  transition: background-color var(--md-dur-effects-default) var(--md-ease-effects-default);
}
.topbar.scrolled::before {
  background: var(--topbar-bg-scrolled, var(--topbar-bg));
}
.topbar-inner {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  max-width: none;
  height: 64px;
  padding-inline: clamp(16px, 2.5vw, 40px);
  margin-inline: 0;
}
.brand {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  color: var(--md-on-surface);
  font-weight: 700;
  font-size: 1.12rem;
  text-decoration: none;
  letter-spacing: -0.01em;
}
.brand-name {
  max-width: min(32vw, 360px);
}
.brand:hover {
  text-decoration: none;
}
.brand-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.brand-logo {
  width: 38px;
  height: 38px;
  border-radius: var(--md-shape-md);
  object-fit: cover;
  flex: none;
  background: var(--md-surface-container-high);
  transition: border-radius var(--md-dur-medium) var(--md-spring-std-spatial-default);
}
.brand:hover .brand-logo {
  border-radius: 20px;
}
.nav {
  display: flex;
  flex: none;
  flex-wrap: nowrap;
  gap: 4px;
  margin-left: 18px;
  white-space: nowrap;
}
.nav-measure {
  position: absolute;
  top: 0;
  left: -99999px;
  visibility: hidden;
  pointer-events: none;
}
.nav a,
.mobile-nav a {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex: none;
  padding: 0 16px;
  height: 40px;
  border-radius: var(--nav-radius);
  color: var(--md-on-surface-variant);
  font-weight: 600;
  font-size: 0.92rem;
  text-decoration: none;
  white-space: nowrap;
  transition: background-color var(--md-dur-short) var(--md-ease-standard);
}
.nav a:hover,
.mobile-nav a:hover {
  background: color-mix(in srgb, var(--md-on-surface) 8%, transparent);
  text-decoration: none;
}
.nav a.active,
.mobile-nav a.active {
  background: var(--nav-active-bg);
  color: var(--nav-active-fg);
  box-shadow: var(--nav-active-indicator);
}
.topbar-center {
  flex: 1 1 auto;
  display: flex;
  justify-content: center;
  align-items: center;
  min-width: 0;
  padding: 0 6px;
}
.topbar-center-inner {
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 0;
  max-width: 100%;
}
.search-trigger {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  height: 44px;
  padding: 0 16px;
  border: none;
  border-radius: var(--md-shape-full);
  background: var(--md-surface-container-high);
  color: var(--md-on-surface-variant);
  cursor: pointer;
  min-width: 240px;
  transition: background-color var(--md-dur-effects-fast) var(--md-ease-effects-fast),
    transform var(--md-dur-spatial-fast) var(--md-spring-spatial-fast);
}
.search-trigger:hover {
  background: color-mix(in srgb, var(--md-on-surface) 8%, var(--md-surface-container-high));
}
.search-label {
  flex: 1;
  text-align: left;
  font-size: 0.88rem;
}
.search-kbd {
  font-family: var(--md-font-mono);
  font-size: 0.72rem;
  padding: 2px 6px;
  border-radius: var(--md-shape-xs);
  background: var(--md-surface);
  border: 1px solid var(--md-outline-variant);
  color: var(--md-on-surface-variant);
}
.topbar-right {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
  margin-left: auto;
}
.actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: none;
}

@media (min-width: 761px) {
  .brand {
    flex: none;
  }
}
.account {
  position: relative;
}
.avatar-trigger {
  border: none;
  background: transparent;
  padding: 0;
  cursor: pointer;
  display: grid;
  place-items: center;
  border-radius: var(--md-shape-full);
}
.account-menu {
  top: calc(100% + 8px);
  right: 0;
}
.account-head {
  display: flex;
  flex-direction: column;
  padding: 8px 14px 6px;
  gap: 2px;
}
.account-head span {
  font-size: 0.8rem;
}
.mobile-toggle {
  display: inline-grid;
}
.mobile-nav {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-bottom: 12px;
}
.mobile-nav a {
  width: 100%;
}
.mobile-topbars {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 6px;
  padding-top: 10px;
  border-top: 1px solid var(--md-outline-variant);
}
.mobile-topbars :deep(*) {
  max-width: 100%;
}

@media (max-width: 1280px) {
  .search-trigger {
    min-width: 0;
    width: 40px;
    padding: 0;
    justify-content: center;
  }
  .search-label,
  .search-kbd {
    display: none;
  }
}

@media (max-width: 760px) {
  .write-btn {
    display: none;
  }
  .brand-name {
    max-width: 40vw;
  }
}

.drawer-enter-active {
  transition: opacity var(--md-dur-effects-default) var(--md-ease-effects-default),
    transform var(--md-dur-spatial-fast) var(--md-spring-spatial-fast);
}
.drawer-leave-active {
  transition: opacity var(--md-dur-effects-fast) var(--md-ease-effects-fast),
    transform var(--md-dur-effects-fast) var(--md-ease-effects-fast);
}
.drawer-enter-from,
.drawer-leave-to {
  opacity: 0;
  transform: translateY(-8px);
}
</style>
