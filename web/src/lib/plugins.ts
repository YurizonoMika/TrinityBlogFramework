// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 YurizonoMika (https://github.com/YurizonoMika)

import { reactive } from 'vue'
import { api } from '@/lib/api'
import type { RuntimePlugin } from '@/lib/types'

interface PluginState {
  list: RuntimePlugin[]
  loaded: boolean
  owner: string
}

export const plugins = reactive<PluginState>({
  list: [],
  loaded: false,
  owner: '',
})

let loadVersion = 0
export async function loadPlugins(owner = '') {
  const version = ++loadVersion
  plugins.owner = owner
  try {
    const qs = owner ? `?username=${encodeURIComponent(owner)}` : ''
    const res = await api<{ plugins: RuntimePlugin[] }>(`/plugins/runtime${qs}`)
    if (version !== loadVersion) return
    plugins.list = res.plugins
    plugins.loaded = true
  } catch {
    if (version === loadVersion) plugins.list = []
  }
}

export function findPlugin(id: string): RuntimePlugin | undefined {
  return plugins.list.find((p) => p.id === id)
}

/** All launchable miniapps in the current runtime scope. */
export function listMiniapps(): RuntimePlugin[] {
  return plugins.list.filter((p) => p.type === 'miniapp')
}
