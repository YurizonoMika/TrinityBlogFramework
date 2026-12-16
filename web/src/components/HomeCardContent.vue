<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- Copyright (C) 2026 YurizonoMika (https://github.com/YurizonoMika) -->

<script setup lang="ts">
import { computed } from 'vue'
import { findPlugin } from '@/lib/plugins'
import type { Card, PublicProfile, Post } from '@/lib/types'
import ProfileCard from '@/components/ProfileCard.vue'
import ActivityCard from '@/components/ActivityCard.vue'
import LatestPostsCard from '@/components/LatestPostsCard.vue'
import MarkdownCard from '@/components/MarkdownCard.vue'
import LinksCard from '@/components/LinksCard.vue'
import PluginView from '@/components/PluginView.vue'

const props = defineProps<{
  card: Card
  profile: PublicProfile | null
  username: string
  posts: Post[]
}>()

const widget = computed(() => props.card.type.startsWith('plugin:') ? props.card.type.split(':') : null)
const plugin = computed(() => {
  const id = widget.value?.[1] || props.card.config?.pluginId
  return id ? findPlugin(id) : undefined
})
</script>

<template>
  <ProfileCard v-if="card.type === 'profile'" :profile="profile" />
  <ActivityCard v-else-if="card.type === 'activity'" :card="card" :username="username" />
  <LatestPostsCard v-else-if="card.type === 'posts'" :posts="posts" :limit="card.config.limit || 3" />
  <MarkdownCard v-else-if="card.type === 'markdown'" :body="card.config.body" />
  <LinksCard v-else-if="card.type === 'links'" :links="card.config.links" />
  <PluginView
    v-else-if="plugin && (widget || card.type === 'plugin' || card.type === 'plugin-widget')"
    :plugin="plugin"
    :id="widget?.[2]"
    :source="card.type === 'plugin' ? card.config.source : undefined"
    kind="widget"
    mount="visible"
    :title="card.title"
  />
  <p v-else-if="widget" class="md-muted">插件未启用，无法显示该小组件</p>
  <p v-else-if="card.type === 'plugin'" class="md-muted">未选择插件数据源（点编辑选择）</p>
  <p v-else-if="card.type === 'plugin-widget'" class="md-muted">未选择插件小组件（点编辑选择）</p>
  <p v-else class="md-muted">未知卡片类型：{{ card.type }}</p>
</template>
