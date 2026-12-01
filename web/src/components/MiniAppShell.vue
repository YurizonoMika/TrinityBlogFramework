<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- Copyright (C) 2026 YurizonoMika (https://github.com/YurizonoMika) -->

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import PluginView from './PluginView.vue'
import { miniappShell, closeMiniapp, setMiniappTitle } from '@/stores/miniapps'

const plugin = computed(() => miniappShell.plugin)
const shellRef = ref<HTMLElement | null>(null)

// browser-fullscreen toggle: only for apps that declare miniapp.fullscreen,
// and only where the Fullscreen API is available (hidden on iPhone Safari)
const canBrowserFullscreen = computed(
  () =>
    Boolean(plugin.value?.miniapp?.fullscreen) &&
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
const meta = computed(() => plugin.value?.miniapp || null)
const isAssetIcon = computed(() => /[/.]/.test(meta.value?.icon || ''))
const iconUrl = computed(() => {
  const p = plugin.value
  if (!p || !isAssetIcon.value) return ''
  const params = new URLSearchParams({ rev: p.rev })
  if (p.owner) params.set('username', p.owner)
  return `${p.assetBase}/${(meta.value?.icon || '').replace(/^\/+/, '')}?${params.toString()}`
})

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape' && miniappShell.plugin) closeMiniapp()
}

let locked = false
watch(
  plugin,
  (p) => {
    if (p && !locked) {
      document.body.style.overflow = 'hidden'
      window.addEventListener('keydown', onKey)
      locked = true
    } else if (!p && locked) {
      document.body.style.overflow = ''
      window.removeEventListener('keydown', onKey)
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
  }
})
</script>

<template>
  <Teleport to="body">
    <div ref="shellRef" v-if="plugin" class="miniapp-shell" role="dialog" aria-modal="true" :aria-label="miniappShell.title">
      <header class="miniapp-shell-bar">
        <span class="miniapp-shell-tile">
          <img v-if="isAssetIcon" :src="iconUrl" alt="" class="miniapp-shell-tile-img" />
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
        <button class="icon-btn" title="关闭小程序" @click="closeMiniapp">
          <AppIcon name="close" :size="20" />
        </button>
      </header>
      <div class="miniapp-shell-body">
        <PluginView
          :plugin="plugin"
          kind="miniapp"
          mount="eager"
          fullscreen
          :on-close="closeMiniapp"
          :on-title="setMiniappTitle"
        />
      </div>
    </div>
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
  animation: miniapp-in var(--md-dur-medium) var(--md-ease-expressive);
}
@keyframes miniapp-in {
  from {
    opacity: 0;
    transform: scale(0.985);
  }
  to {
    opacity: 1;
    transform: scale(1);
  }
}
.miniapp-shell-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px clamp(12px, 3vw, 24px);
  padding-top: calc(10px + env(safe-area-inset-top, 0px));
  border-bottom: 1px solid color-mix(in srgb, var(--md-outline-variant) 60%, transparent);
  background: color-mix(in srgb, var(--md-surface) 84%, transparent);
  backdrop-filter: blur(14px) saturate(1.3);
  -webkit-backdrop-filter: blur(14px) saturate(1.3);
  flex: none;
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
/* no width cap: plugins that want narrow content constrain themselves;
   fullscreen games fill the whole body via .plugin-view-full */
</style>
