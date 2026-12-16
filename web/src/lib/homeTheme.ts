// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 YurizonoMika (https://github.com/YurizonoMika)

import { ref, type InjectionKey, type Ref } from 'vue'

export interface HomeTheme {
  id: string
  css: string
  html: string
  hasScript: boolean
  assetBase: string
  visitor: boolean
  chrome?: 'default' | 'immersive'
  cardsCss?: string
  options?: Record<string, any>
}

export const homeChromeHidden = ref(false)
export const HOME_THEME_CARDS_CSS: InjectionKey<Ref<string>> = Symbol('home-theme-cards-css')

// Keep global definitions (e.g. @font-face, @keyframes) out of the document.
function isLocalRule(rule: CSSRule): boolean {
  if (!(rule instanceof CSSStyleRule || rule instanceof CSSConditionRule)) return false
  return Array.from(rule.cssRules || []).every(isLocalRule)
}

function mountScopedSheet(selector: string, css: string) {
  try {
    const sheet = new CSSStyleSheet()
    // insertRule accepts exactly one rule. Never fall back to an unscoped sheet.
    sheet.insertRule(`@scope (${selector}) {\n${css}\n}`)
    const scope = sheet.cssRules[0] as CSSGroupingRule
    if (!scope.cssRules.length || !Array.from(scope.cssRules).every(isLocalRule)) return
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]
    return () => {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== sheet)
    }
  } catch {
    // Invalid stylesheet or a browser without native @scope support.
    return
  }
}

export function mountHomeTheme({ id, css }: HomeTheme) {
  return mountScopedSheet(`.home[data-home-theme="${CSS.escape(id)}"]`, css)
}

export function mountHomeCardsCss(id: string, css: string) {
  if (!css.trim()) return
  return mountScopedSheet(`.home-theme-host[data-home-theme="${CSS.escape(id)}"]`, css)
}
