<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- Copyright (C) 2026 YurizonoMika (https://github.com/YurizonoMika) -->

<script setup lang="ts">
import { computed, ref } from 'vue'
import AppIcon from './AppIcon.vue'
import PluginView from './PluginView.vue'
import { findPlugin } from '@/lib/plugins'
import { launchMiniapp } from '@/stores/miniapps'
import {
  isMiniappAssetIcon,
  getMiniappIconUrl,
  getMiniappTileStyle,
} from '@/lib/miniappUtils'
import type { MiniappMeta } from '@/lib/types'

const props = defineProps<{
  pluginId: string
  /** optional JSON props from `[[miniapp:id|{...}]]`, passed to the app as data */
  data?: unknown
  /** editor preview: render the card but disable launching */
  preview?: boolean
}>()

const plugin = computed(() => findPlugin(props.pluginId))
const meta = computed<MiniappMeta>(
  () =>
    plugin.value?.miniapp || {
      icon: 'extension',
      accent: '',
      summary: plugin.value?.name || '',
      launch: 'both',
    }
)

const assetIcon = computed(() => (plugin.value ? isMiniappAssetIcon(plugin.value) : false))
const iconUrl = computed(() => (plugin.value ? getMiniappIconUrl(plugin.value) : ''))
const tileStyle = computed(() => (plugin.value ? getMiniappTileStyle(plugin.value) : {}))

const expanded = ref(false)
const canFullscreen = computed(() => meta.value.launch !== 'card')
const canInline = computed(() => meta.value.launch !== 'fullscreen')

function open() {
  if (props.preview || !plugin.value) return
  if (canFullscreen.value) {
    // avoid two live instances (e.g. overlapping game audio) when the same
    // card is expanded inline and then launched fullscreen
    expanded.value = false
    launchMiniapp(plugin.value, { data: props.data })
  } else expanded.value = !expanded.value
}
</script>

<template>
  <div v-if="plugin" class="miniapp-card" :class="{ expanded }">
    <div class="miniapp-card-head">
      <span class="miniapp-tile" :style="tileStyle">
        <img v-if="assetIcon" :src="iconUrl" alt="" class="miniapp-tile-img" />
        <AppIcon v-else :name="meta.icon" :size="24" />
      </span>
      <div class="miniapp-card-text">
        <strong class="miniapp-card-name">{{ plugin.name }}</strong>
        <span v-if="meta.summary" class="miniapp-card-summary md-muted">{{ meta.summary }}</span>
      </div>
      <div class="miniapp-card-actions">
        <button
          v-if="canInline && canFullscreen"
          class="icon-btn sm"
          :title="preview ? '预览模式不可启动' : expanded ? '收起内嵌' : '内嵌展开'"
          :disabled="preview"
          @click="expanded = !expanded"
        >
          <AppIcon :name="expanded ? 'expand_less' : 'expand_more'" :size="18" />
        </button>
        <button
          class="btn btn-tonal btn-sm"
          :disabled="preview"
          :title="preview ? '预览模式不可启动' : ''"
          @click="open"
        >
          <AppIcon :name="canFullscreen ? 'open_in_new' : expanded ? 'expand_less' : 'expand_more'" :size="16" />
          {{ canFullscreen ? '打开' : expanded ? '收起' : '展开' }}
        </button>
      </div>
    </div>
    <div v-if="expanded && canInline" class="miniapp-card-body">
      <PluginView :plugin="plugin" kind="miniapp" mount="eager" :data="data ?? {}" />
    </div>
  </div>
  <div v-else class="miniapp-missing md-muted">
    小程序「{{ pluginId }}」不可用{{ preview ? '（预览）' : '，可能未启用或对访客不可见' }}
  </div>
</template>

<style scoped>
.miniapp-card {
  margin: 1.2em 0;
  border: var(--card-border, 1px solid color-mix(in srgb, var(--md-outline-variant) 60%, transparent));
  border-radius: var(--card-radius, var(--md-shape-2xl));
  background: var(--card-bg, var(--md-surface-container-low));
  box-shadow: var(--card-shadow, none);
  padding: 14px 16px;
  transition: box-shadow var(--md-dur-short) var(--md-ease-standard);
}
.miniapp-card:hover {
  box-shadow: var(--card-shadow, var(--md-elev-1));
}
.miniapp-card-head {
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
}
.miniapp-tile {
  display: grid;
  place-items: center;
  width: 46px;
  height: 46px;
  flex: none;
  border-radius: var(--md-shape-lg);
  background: var(--md-primary-container);
  color: var(--md-on-primary-container);
  overflow: hidden;
}
.miniapp-tile-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.miniapp-card-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1;
}
.miniapp-card-name {
  font-size: 1rem;
  letter-spacing: -0.01em;
}
.miniapp-card-summary {
  font-size: 0.82rem;
  overflow: hidden;
  text-overflow: ellipsis;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}
.miniapp-card-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: none;
}
.miniapp-card-body {
  margin-top: 14px;
  padding-top: 14px;
  border-top: 1px solid color-mix(in srgb, var(--md-outline-variant) 50%, transparent);
  /* keep long apps from blowing up the article reading flow */
  max-height: 75vh;
  overflow-y: auto;
}
.miniapp-missing {
  margin: 1.2em 0;
  padding: 12px;
  border: 1px dashed var(--md-outline-variant);
  border-radius: var(--md-shape-md);
  font-size: 0.85rem;
}
@media (max-width: 560px) {
  .miniapp-card-actions {
    margin-left: auto;
  }
}
</style>
