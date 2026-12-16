<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- Copyright (C) 2026 YurizonoMika (https://github.com/YurizonoMika) -->

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import TopAppBar from './components/TopAppBar.vue'
import ToastHost from './components/ToastHost.vue'
import CommandPalette from './components/CommandPalette.vue'
import CreditsDialog from './components/CreditsDialog.vue'
import PluginOverlay from './components/PluginOverlay.vue'
import PluginView from './components/PluginView.vue'
import DialogHost from './components/DialogHost.vue'
import MiniAppShell from './components/MiniAppShell.vue'
import ImageCompressDialog from './components/ImageCompressDialog.vue'
import NotificationBanner from './components/NotificationBanner.vue'
import AppIcon from './components/AppIcon.vue'
import { auth, can } from '@/stores/auth'
import { loadPublicSite, applyTheme, site } from '@/stores/site'
import { loadPlugins, plugins, findPlugin } from '@/lib/plugins'
import { miniappShell, launchMiniapp, closeMiniapp } from '@/stores/miniapps'
import { loadTheme } from '@/stores/theme'
import { loadNotifications, resetNotifications } from '@/stores/notifications'
import { usePageOwner } from '@/lib/scope'
import { homeChromeHidden } from '@/lib/homeTheme'

const route = useRoute()
const router = useRouter()
const creditsOpen = ref(false)
const footerPlugins = computed(() =>
  plugins.list.flatMap((p) => (p.footer || []).map((f) => ({ plugin: p, footer: f })))
)
const showChrome = computed(() => route.name !== 'setup' && route.name !== 'login' && !homeChromeHidden.value)
const showFab = computed(
  () =>
    !homeChromeHidden.value &&
    auth.user &&
    can('post') &&
    (route.name === 'home' || route.name === 'blog' || route.name === 'user-home')
)
// the user whose content/plugins the current page is scoped to ('' = site owner)
const scopeOwner = usePageOwner()

onMounted(async () => {
  applyTheme()
  loadPlugins(scopeOwner.value)
  // load the theme first so an embedded color scheme is known before the site
  // palette (incl. dynamic color) is applied
  await loadTheme(scopeOwner.value)
  applyTheme()
  try {
    await loadPublicSite(scopeOwner.value)
  } catch {
    /* server not reachable yet */
  }
  loadNotifications().catch(() => {})
})

watch(
  () => auth.user,
  () => {
    loadPlugins(scopeOwner.value)
    loadTheme(scopeOwner.value)
      .then(() => loadPublicSite(scopeOwner.value))
      .catch(() => {})
  }
)

watch(scopeOwner, (u) => {
  loadPlugins(u)
  loadTheme(u)
    .then(() => loadPublicSite(u))
    .catch(() => {})
})

// Notifications are pulled on page load, plus once when the signed-in identity
// changes (login/logout). There is intentionally no polling.
watch(
  () => auth.user?.id,
  (id, previous) => {
    if (id === previous) return
    resetNotifications()
    loadNotifications().catch(() => {})
  }
)

watch(
  () => site.site.accent,
  () => applyTheme()
)

/* ---- miniapp deep links: ?app=<id> opens the app; back button closes it ---- */
watch(
  () => [route.query.app, plugins.list] as const,
  ([app]) => {
    const id = typeof app === 'string' ? app : ''
    if (id) {
      const p = findPlugin(id)
      if (p && miniappShell.plugin?.id !== id) launchMiniapp(p)
    } else if (miniappShell.plugin) {
      closeMiniapp()
    }
  }
)
// keep the URL shareable: opening pushes ?app=, closing removes it
watch(
  () => miniappShell.plugin,
  (p) => {
    const current = typeof route.query.app === 'string' ? route.query.app : ''
    if (p && current !== p.id) {
      router.push({ query: { ...route.query, app: p.id } })
    } else if (!p && current) {
      const q = { ...route.query }
      delete q.app
      router.replace({ query: q })
    }
  }
)
// leaving the page or the user scope closes the running app
watch([scopeOwner, () => route.path], () => {
  if (miniappShell.plugin) closeMiniapp()
})
</script>

<template>
  <div class="app-shell">
    <TopAppBar v-if="showChrome" />

    <main class="app-main">
      <router-view v-slot="{ Component }">
        <transition name="page" mode="out-in">
          <component :is="Component" />
        </transition>
      </router-view>
    </main>

    <footer v-if="showChrome" class="app-footer">
      <div class="md-container footer-inner">
        <div class="footer-bar">
          <span class="md-muted">
            {{ site.site.footer || `© ${new Date().getFullYear()} ${site.site.title || '我的主页'}` }}
          </span>
          <button class="powered credits-trigger" title="查看版权与开源许可" @click="creditsOpen = true">
            Trinity Blog Framework
          </button>
        </div>
        <div v-if="footerPlugins.length" class="footer-plugins">
          <PluginView
            v-for="f in footerPlugins"
            :key="`${f.plugin.id}-${f.footer.id}`"
            :plugin="f.plugin"
            kind="footer"
            :id="f.footer.id"
          />
        </div>
      </div>
    </footer>

    <router-link v-if="showFab" to="/write" class="fab">
      <AppIcon name="edit" :size="22" />
      <span>写文章</span>
    </router-link>

    <ToastHost />
    <NotificationBanner />
    <CommandPalette />
    <CreditsDialog :open="creditsOpen" @close="creditsOpen = false" />
    <PluginOverlay />
    <MiniAppShell />
    <DialogHost />
    <ImageCompressDialog />
  </div>
</template>

<style scoped>
.app-shell {
  display: flex;
  flex-direction: column;
  min-height: 100%;
}
.app-main {
  flex: 1;
  display: flex;
  flex-direction: column;
}
.app-footer {
  margin-top: auto;
  padding: 32px 0 40px;
  border-top: 1px solid color-mix(in srgb, var(--md-outline-variant) 60%, transparent);
}
.app-footer .footer-inner {
  display: flex;
  flex-direction: column;
  gap: 14px;
  font-size: 0.82rem;
}
.footer-bar {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.footer-plugins {
  display: flex;
  flex-wrap: wrap;
  gap: 12px 24px;
  align-items: center;
}
.footer-plugins > * {
  max-width: 100%;
}
.powered {
  opacity: 0.8;
}
.credits-trigger {
  border: none;
  background: none;
  padding: 0;
  font: inherit;
  font-size: 0.82rem;
  color: var(--md-on-surface-variant);
  cursor: pointer;
  transition: color var(--md-dur-short) var(--md-ease-standard);
}
.credits-trigger:hover {
  color: var(--md-primary);
  text-decoration: underline;
  opacity: 1;
}

.page-enter-active {
  transition: opacity var(--md-dur-effects-default) var(--md-ease-effects-default),
    transform var(--md-dur-spatial-default) var(--md-spring-std-spatial-default);
}
.page-leave-active {
  transition: opacity var(--md-dur-effects-fast) var(--md-ease-effects-fast),
    transform var(--md-dur-effects-fast) var(--md-ease-effects-fast);
}
.page-enter-from {
  opacity: 0;
  transform: translateY(10px) scale(0.985);
}
.page-leave-to {
  opacity: 0;
  transform: translateY(-6px) scale(0.992);
}
</style>
