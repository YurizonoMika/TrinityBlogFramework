<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- Copyright (C) 2026 YurizonoMika (https://github.com/YurizonoMika) -->

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import PluginView from './PluginView.vue'
import {
  miniappShell,
  closeMiniapp,
  requestCloseMiniapp,
  setMiniappTitle,
  setMiniappCloseGuard,
} from '@/stores/miniapps'
import { dialog } from '@/stores/dialog'
import { site } from '@/stores/site'
import {
  isMiniappAssetIcon,
  getMiniappIconUrl,
  getMiniappTileStyle,
} from '@/lib/miniappUtils'

const plugin = computed(() => miniappShell.plugin)
const shellRef = ref<HTMLElement | null>(null)
const meta = computed(() => plugin.value?.miniapp || null)

// edge-to-edge layout for canvas / game apps (miniapp.layout: "bleed")
const bleed = computed(() => meta.value?.layout === 'bleed')

const assetIcon = computed(() => (plugin.value ? isMiniappAssetIcon(plugin.value) : false))
const iconUrl = computed(() => (plugin.value ? getMiniappIconUrl(plugin.value) : ''))
const tileStyle = computed(() => (plugin.value ? getMiniappTileStyle(plugin.value) : {}))

// browser-fullscreen toggle: only for apps that declare miniapp.fullscreen,
// and only where the Fullscreen API is available (hidden on iPhone Safari)
const canBrowserFullscreen = computed(
  () =>
    Boolean(meta.value?.fullscreen) &&
    Boolean(document.fullscreenEnabled) &&
    typeof HTMLElement.prototype.requestFullscreen === 'function'
)
const isBrowserFullscreen = ref(false)
function onFullscreenChange() {
  isBrowserFullscreen.value = Boolean(document.fullscreenElement)
}
document.addEventListener('fullscreenchange', onFullscreenChange)
async function toggleBrowserFullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen()
    else await shellRef.value?.requestFullscreen()
  } catch {
    /* denied by the browser — stay in the shell */
  }
}

// Escape closes the shell — unless a higher layer owns the key: an open
// api.dialog.* (DialogHost), an app modal that preventDefault'ed the event,
// or the app's own close guard vetoes via requestCloseMiniapp().
function onKey(e: KeyboardEvent) {
  if (e.key !== 'Escape' || e.defaultPrevented) return
  if (!miniappShell.plugin || dialog.open) return
  void requestCloseMiniapp()
}

// document.title follows the running app; restored on close
let savedTitle = ''
watch(
  () => [miniappShell.plugin, miniappShell.title] as const,
  ([p, title]) => {
    if (p) {
      const siteName = (site.site.title || '').trim() || '我的主页'
      document.title = `${title} · ${siteName}`
    }
  }
)

let locked = false
watch(
  plugin,
  (p) => {
    if (p && !locked) {
      savedTitle = document.title
      document.body.style.overflow = 'hidden'
      window.addEventListener('keydown', onKey)
      locked = true
    } else if (!p && locked) {
      document.body.style.overflow = ''
      window.removeEventListener('keydown', onKey)
      document.title = savedTitle
      locked = false
      // leaving the shell also leaves browser fullscreen
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
    }
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  document.removeEventListener('fullscreenchange', onFullscreenChange)
  if (locked) {
    document.body.style.overflow = ''
    window.removeEventListener('keydown', onKey)
    document.title = savedTitle
  }
})
</script>

<template>
  <Teleport to="body">
    <Transition name="miniapp-shell">
      <div
        ref="shellRef"
        v-if="plugin"
        class="miniapp-shell"
        :class="{ 'native-full': isBrowserFullscreen }"
        role="dialog"
        aria-modal="true"
        :aria-label="miniappShell.title"
      >
        <header class="miniapp-shell-bar">
          <span class="miniapp-shell-tile" :style="tileStyle">
            <img v-if="assetIcon" :src="iconUrl" alt="" class="miniapp-shell-tile-img" />
            <AppIcon v-else :name="meta?.icon || 'extension'" :size="18" />
          </span>
          <strong class="miniapp-shell-title">{{ miniappShell.title }}</strong>
          <span class="miniapp-shell-version md-muted">v{{ plugin.version }}</span>
          <div class="spacer" />
          <button
            v-if="canBrowserFullscreen"
            class="icon-btn"
            :title="isBrowserFullscreen ? '退出全屏' : '全屏运行'"
            @click="toggleBrowserFullscreen"
          >
            <AppIcon :name="isBrowserFullscreen ? 'fullscreen_exit' : 'fullscreen'" :size="20" />
          </button>
          <button class="icon-btn" title="关闭小程序" @click="requestCloseMiniapp">
            <AppIcon name="close" :size="20" />
          </button>
        </header>
        <div class="miniapp-shell-body" :class="{ bleed }">
          <PluginView
            :plugin="plugin"
            kind="miniapp"
            mount="eager"
            fullscreen
            :data="miniappShell.data"
            :on-close="closeMiniapp"
            :on-title="setMiniappTitle"
            :on-before-close="setMiniappCloseGuard"
          />
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.miniapp-shell {
  position: fixed;
  inset: 0;
  /* above BaseDialog (10000), below DialogHost confirms (11000) so
     api.dialog.* still renders on top of the running app */
  z-index: 10500;
  display: flex;
  flex-direction: column;
  background: var(--md-surface);
}
.miniapp-shell-enter-active {
  transition: opacity var(--md-dur-medium) var(--md-ease-standard),
    transform var(--md-dur-medium) var(--md-ease-expressive);
}
.miniapp-shell-leave-active {
  transition: opacity var(--md-dur-short) var(--md-ease-standard),
    transform var(--md-dur-short) var(--md-ease-standard);
}
.miniapp-shell-enter-from {
  opacity: 0;
  transform: scale(0.985);
}
.miniapp-shell-leave-to {
  opacity: 0;
  transform: scale(0.99);
}
@media (prefers-reduced-motion: reduce) {
  .miniapp-shell-enter-active,
  .miniapp-shell-leave-active {
    transition: none;
  }
  .miniapp-shell-enter-from,
  .miniapp-shell-leave-to {
    transform: none;
  }
}
.miniapp-shell-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px clamp(12px, 3vw, 24px);
  padding-top: calc(10px + env(safe-area-inset-top, 0px));
  border-bottom: 1px solid color-mix(in srgb, var(--md-outline-variant) 60%, transparent);
  background: var(--topbar-bg, color-mix(in srgb, var(--md-surface) 84%, transparent));
  backdrop-filter: var(--topbar-blur, blur(14px) saturate(1.3));
  -webkit-backdrop-filter: var(--topbar-blur, blur(14px) saturate(1.3));
  flex: none;
}
/* native browser fullscreen: the bar floats as a light capsule top-right so
   the app gets the whole screen; hover / focus brings it back to full opacity */
.miniapp-shell.native-full .miniapp-shell-bar {
  position: absolute;
  top: calc(8px + env(safe-area-inset-top, 0px));
  right: 8px;
  left: auto;
  z-index: 2;
  width: auto;
  padding: 4px 6px;
  border: 1px solid color-mix(in srgb, var(--md-outline-variant) 60%, transparent);
  border-radius: var(--md-shape-full);
  opacity: 0.3;
  transition: opacity var(--md-dur-short) var(--md-ease-standard);
}
.miniapp-shell.native-full .miniapp-shell-bar:hover,
.miniapp-shell.native-full .miniapp-shell-bar:focus-within {
  opacity: 1;
}
.miniapp-shell.native-full .miniapp-shell-tile,
.miniapp-shell.native-full .miniapp-shell-title,
.miniapp-shell.native-full .miniapp-shell-version,
.miniapp-shell.native-full .spacer {
  display: none;
}
.miniapp-shell-tile {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  flex: none;
  border-radius: var(--md-shape-sm);
  background: var(--md-primary-container);
  color: var(--md-on-primary-container);
  overflow: hidden;
}
.miniapp-shell-tile-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.miniapp-shell-title {
  font-size: 1rem;
  letter-spacing: -0.01em;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.miniapp-shell-version {
  font-size: 0.74rem;
  flex: none;
}
.spacer {
  flex: 1;
}
.miniapp-shell-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  padding: clamp(16px, 3vw, 28px) clamp(12px, 3vw, 24px);
  padding-bottom: calc(clamp(16px, 3vw, 28px) + env(safe-area-inset-bottom, 0px));
}
/* bleed: canvas / game apps fill the viewport edge-to-edge, no double scroll */
.miniapp-shell-body.bleed {
  padding: 0;
  overflow: hidden;
}
</style>
