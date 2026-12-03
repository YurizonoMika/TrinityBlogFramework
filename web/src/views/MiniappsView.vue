<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- Copyright (C) 2026 YurizonoMika (https://github.com/YurizonoMika) -->

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import AppIcon from '@/components/AppIcon.vue'
import BaseDialog from '@/components/BaseDialog.vue'
import PluginView from '@/components/PluginView.vue'
import { listMiniapps, plugins } from '@/lib/plugins'
import { launchMiniapp } from '@/stores/miniapps'
import { setPageTitle } from '@/stores/site'
import { isAdmin } from '@/stores/auth'
import {
  isMiniappAssetIcon,
  getMiniappIconUrl,
  getMiniappTileStyle,
} from '@/lib/miniappUtils'
import type { RuntimePlugin } from '@/lib/types'

const miniapps = computed(() => listMiniapps())
const query = ref('')
const showSearch = computed(() => miniapps.value.length >= 6)
const filtered = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return miniapps.value
  return miniapps.value.filter(
    (m) =>
      m.name.toLowerCase().includes(q) ||
      m.id.toLowerCase().includes(q) ||
      (m.miniapp?.summary || '').toLowerCase().includes(q)
  )
})

// launch: "card" apps are meant for inline post cards — in the center they
// open in a bounded modal instead of the fullscreen shell
const cardApp = ref<RuntimePlugin | null>(null)
function openApp(m: RuntimePlugin) {
  if ((m.miniapp?.launch || 'both') === 'card') cardApp.value = m
  else launchMiniapp(m)
}

onMounted(() => setPageTitle('小程序'))
</script>

<template>
  <div class="md-container miniapps-page">
    <div class="section-bar">
      <div>
        <span class="md-label">MINIAPP</span>
        <h2 class="md-headline">小程序</h2>
      </div>
      <span v-if="plugins.loaded" class="md-muted">{{ miniapps.length }} 个可用</span>
    </div>

    <label v-if="showSearch" class="field filled miniapps-search">
      <input v-model="query" class="field-input" placeholder=" " />
      <span class="field-label">搜索小程序</span>
    </label>

    <div v-if="!plugins.loaded" class="miniapp-grid">
      <div v-for="i in 4" :key="i" class="skeleton-card skeleton" />
    </div>

    <div v-else-if="filtered.length" class="miniapp-grid">
      <button v-for="m in filtered" :key="m.id" class="miniapp-tile-card" @click="openApp(m)">
        <span class="miniapp-tile-icon" :style="getMiniappTileStyle(m)">
          <img v-if="isMiniappAssetIcon(m)" :src="getMiniappIconUrl(m)" alt="" />
          <AppIcon v-else :name="m.miniapp?.icon || 'extension'" :size="28" />
        </span>
        <strong class="miniapp-tile-name">{{ m.name }}</strong>
        <span v-if="m.miniapp?.summary" class="miniapp-tile-summary md-muted">{{ m.miniapp.summary }}</span>
        <span class="miniapp-tile-foot md-muted">
          v{{ m.version }}
          <template v-if="(m.miniapp?.launch || 'both') === 'card'"> · 卡片模式</template>
          <template v-else> · 点击打开</template>
        </span>
      </button>
    </div>

    <div v-else-if="miniapps.length" class="empty-state">
      <AppIcon name="search" :size="32" />
      <p>没有匹配「{{ query }}」的小程序</p>
    </div>

    <div v-else class="empty-state">
      <AppIcon name="widgets" :size="32" />
      <p>还没有可用的小程序</p>
      <p v-if="isAdmin()" class="md-muted tiny">
        在「设置 → 拓展程序」导入 <code>type: "miniapp"</code> 的插件包，启用并对访客开放后即可在此展示。
      </p>
    </div>

    <BaseDialog :open="!!cardApp" :title="cardApp?.name || ''" wide @close="cardApp = null">
      <div v-if="cardApp" class="miniapp-center-card">
        <PluginView :plugin="cardApp" kind="miniapp" mount="eager" />
      </div>
    </BaseDialog>
  </div>
</template>

<style scoped>
.miniapps-page {
  padding: var(--section-space, 40px) 0 clamp(48px, 10vw, 96px);
}
.section-bar {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 24px;
  flex-wrap: wrap;
}
.section-bar h2 {
  margin-top: 2px;
}
.miniapps-search {
  max-width: 360px;
  margin-bottom: 20px;
}
.miniapp-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: clamp(14px, 2vw, 20px);
}
.skeleton-card {
  height: 180px;
  border-radius: var(--fluid-radius, 24px);
}
.miniapp-tile-card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  padding: 20px;
  border: var(--card-border, 1px solid color-mix(in srgb, var(--md-outline-variant) 60%, transparent));
  border-radius: var(--card-radius, var(--md-shape-2xl));
  background: var(--card-bg, var(--md-surface-container-low));
  box-shadow: var(--card-shadow, none);
  color: var(--md-on-surface);
  cursor: pointer;
  text-align: left;
  transition: box-shadow var(--md-dur-short) var(--md-ease-standard),
    background-color var(--md-dur-short) var(--md-ease-standard);
}
.miniapp-tile-card:hover {
  box-shadow: var(--card-shadow, var(--md-elev-2));
}
.miniapp-tile-icon {
  display: grid;
  place-items: center;
  width: 56px;
  height: 56px;
  border-radius: var(--md-shape-xl);
  background: var(--md-primary-container);
  color: var(--md-on-primary-container);
  overflow: hidden;
  margin-bottom: 4px;
}
.miniapp-tile-icon img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.miniapp-tile-name {
  font-size: 1.02rem;
  letter-spacing: -0.01em;
}
.miniapp-tile-summary {
  font-size: 0.82rem;
  line-height: 1.45;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.miniapp-tile-foot {
  font-size: 0.72rem;
  margin-top: auto;
}
.miniapp-center-card {
  max-height: 75vh;
  overflow-y: auto;
}
.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 64px 0;
  color: var(--md-on-surface-variant);
  text-align: center;
}
</style>
