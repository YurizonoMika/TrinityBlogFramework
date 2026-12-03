// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 YurizonoMika (https://github.com/YurizonoMika)

import { reactive } from 'vue'
import type { RuntimePlugin } from '@/lib/types'

/** Fullscreen miniapp launch state — a single app runs at a time. */
interface MiniappShellState {
  plugin: RuntimePlugin | null
  title: string
  /** JSON props from `[[miniapp:id|{...}]]`, forwarded to the app as data */
  data: unknown
}

export const miniappShell = reactive<MiniappShellState>({
  plugin: null,
  title: '',
  data: null,
})

/** Close guard registered by the running app via api.onBeforeClose(). */
let closeGuard: (() => boolean | Promise<boolean>) | null = null

export function setMiniappCloseGuard(fn: (() => boolean | Promise<boolean>) | null) {
  closeGuard = fn
}

export function launchMiniapp(
  plugin: RuntimePlugin,
  opts?: { data?: unknown; title?: string }
) {
  miniappShell.plugin = plugin
  miniappShell.title = String(opts?.title || '').trim() || plugin.name
  miniappShell.data = opts?.data ?? null
}

export function closeMiniapp() {
  miniappShell.plugin = null
  miniappShell.title = ''
  miniappShell.data = null
  closeGuard = null
}

/** User-initiated close (× / Esc / back): asks the app's guard first. */
export async function requestCloseMiniapp() {
  if (closeGuard) {
    try {
      if ((await closeGuard()) === false) return
    } catch {
      /* a broken guard must not trap the user */
    }
  }
  closeMiniapp()
}

/** api.setTitle() from inside a running miniapp. */
export function setMiniappTitle(title: string) {
  if (!miniappShell.plugin) return
  miniappShell.title = String(title || '').trim() || miniappShell.plugin.name
}
