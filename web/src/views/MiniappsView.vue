<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- Copyright (C) 2026 YurizonoMika (https://github.com/YurizonoMika) -->

<script setup lang="ts">
import { computed, onMounted } from 'vue'
import AppIcon from '@/components/AppIcon.vue'
import { listMiniapps, plugins } from '@/lib/plugins'
import { launchMiniapp } from '@/stores/miniapps'
import { setPageTitle } from '@/stores/site'
import { isAdmin } from '@/stores/auth'
import type { RuntimePlugin } from '@/lib/types'

const miniapps = computed(() => listMiniapps())

function isAssetIcon(m: RuntimePlugin): boolean {
  return /[/.]/.test(m.miniapp?.icon || '')
}
function iconUrl(m: RuntimePlugin): string {
  const params = new URLSearchParams({ rev: m.rev })
  if (m.owner) params.set('username', m.owner)
  return `${m.assetBase}/${(m.miniapp?.icon || '').replace(/^\/+/, '')}?${params.toString()}`
}
function tileStyle(m: RuntimePlugin) {
  const accent = m.miniapp?.accent
  return accent
    ? { background: `color-mix(in srgb, ${accent} 16%, transparent)`, color: accent }
    : {}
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

    <div v-if="!plugins.loaded" class="miniapp-grid">
      <div v-for="i in 4" :key="i" class="skeleton-card skeleton" />
    </div>

    <div v-else-if="miniapps.length" class="miniapp-grid">
      <button v-for="m in miniapps" :key="m.id" class="miniapp-tile-card" @click="launchMiniapp(m)">
        <span class="miniapp-tile-icon" :style="tileStyle(m)">
          <img v-if="isAssetIcon(m)" :src="iconUrl(m)" alt="" />
          <AppIcon v-else :name="m.miniapp?.icon || 'extension'" :size="28" />
        </span>
        <strong class="miniapp-tile-name">{{ m.name }}</strong>
        <span v-if="m.miniapp?.summary" class="miniapp-tile-summary md-muted">{{ m.miniapp.summary }}</span>
        <span class="miniapp-tile-foot md-muted">v{{ m.version }} · 点击打开</span>
      </button>
    </div>

    <div v-else class="empty-state">
      <AppIcon name="widgets" :size="32" />
      <p>还没有可用的小程序</p>
      <p v-if="isAdmin()" class="md-muted tiny">
        在「设置 → 拓展程序」导入 <code>type: "miniapp"</code> 的插件包，启用并对访客开放后即可在此展示。
      </p>
    </div>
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
  border: 1px solid color-mix(in srgb, var(--md-outline-variant) 60%, transparent);
  border-radius: var(--card-radius, var(--md-shape-2xl));
  background: var(--card-bg, var(--md-surface-container-low));
  color: var(--md-on-surface);
  cursor: pointer;
  text-align: left;
  transition: transform var(--md-dur-short) var(--md-ease-expressive),
    border-radius var(--md-dur-medium) var(--md-ease-expressive),
    box-shadow var(--md-dur-short) var(--md-ease-standard);
}
.miniapp-tile-card:hover {
  box-shadow: var(--md-elev-2);
  transform: translateY(-2px);
}
.miniapp-tile-card:active {
  transform: scale(0.97);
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
