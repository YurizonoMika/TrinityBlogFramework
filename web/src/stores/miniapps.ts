// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 YurizonoMika (https://github.com/YurizonoMika)

import { reactive } from 'vue'
import type { RuntimePlugin } from '@/lib/types'

/** Fullscreen miniapp launch state — a single app runs at a time. */
interface MiniappShellState {
  plugin: RuntimePlugin | null
  title: string
}

export const miniappShell = reactive<MiniappShellState>({
  plugin: null,
  title: '',
})

export function launchMiniapp(plugin: RuntimePlugin) {
  miniappShell.plugin = plugin
  miniappShell.title = plugin.name
}

export function closeMiniapp() {
  miniappShell.plugin = null
  miniappShell.title = ''
}

/** api.setTitle() from inside a running miniapp. */
export function setMiniappTitle(title: string) {
  if (!miniappShell.plugin) return
  miniappShell.title = String(title || '').trim() || miniappShell.plugin.name
}
