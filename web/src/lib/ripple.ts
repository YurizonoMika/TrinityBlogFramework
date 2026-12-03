// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 YurizonoMika (https://github.com/YurizonoMika)

const RIPPLE_TARGETS = [
  '.btn',
  '.icon-btn',
  '.fab',
  '.chip:not(.static)',
  '.segmented button',
  '.nav-item',
  '.pref-row',
  '.type-option',
  '.palette-item',
  '.search-trigger',
  '.nav a',
  '.mobile-nav a',
  '.miniapp-tile-card',
  '.miniapp-picker-item',
].join(', ')

/**
 * Lightweight delegated Material Design 3 pointer ripple.
 * Honors prefers-reduced-motion and skips disabled controls or shadow DOMs.
 */
export function installRipple() {
  if (typeof window === 'undefined') return
  const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

  document.addEventListener(
    'pointerdown',
    (e: PointerEvent) => {
      if (e.button !== 0 || reducedMotion()) return
      const target = e.target
      if (!(target instanceof Element)) return
      const host = target.closest(RIPPLE_TARGETS) as HTMLElement | null
      if (!host) return
      if (host.matches(':disabled, [aria-disabled="true"]')) return

      const rect = host.getBoundingClientRect()
      if (!rect.width || !rect.height) return

      const style = getComputedStyle(host)
      if (style.position === 'static') host.style.position = 'relative'
      if (style.overflow !== 'hidden') host.style.overflow = 'hidden'

      const x = e.clientX - rect.left
      const y = e.clientY - rect.top
      const dx = Math.max(x, rect.width - x)
      const dy = Math.max(y, rect.height - y)
      const radius = Math.hypot(dx, dy)
      const size = Math.ceil(radius * 2)

      const wave = document.createElement('span')
      wave.className = 'md-ripple-wave'
      wave.style.width = `${size}px`
      wave.style.height = `${size}px`
      wave.style.left = `${x - radius}px`
      wave.style.top = `${y - radius}px`
      host.appendChild(wave)

      let released = false
      const release = () => {
        if (released) return
        released = true
        wave.classList.add('is-fading')
        window.setTimeout(() => wave.remove(), 220)
        window.removeEventListener('pointerup', release)
        window.removeEventListener('pointercancel', release)
        host.removeEventListener('pointerleave', release)
      }

      window.addEventListener('pointerup', release, { once: true })
      window.addEventListener('pointercancel', release, { once: true })
      host.addEventListener('pointerleave', release, { once: true })
      // fallback cleanup if pointerup never fires
      window.setTimeout(release, 1200)
    },
    { passive: true }
  )
}
