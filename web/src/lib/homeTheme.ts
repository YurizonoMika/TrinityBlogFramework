// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 YurizonoMika (https://github.com/YurizonoMika)

import { ref } from 'vue'

export interface HomeTheme {
  id: string
  css: string
  html: string
  hasScript: boolean
  assetBase: string
  visitor: boolean
  chrome?: 'default' | 'immersive'
  options?: Record<string, any>
}

export const homeChromeHidden = ref(false)

// Keep global definitions (e.g. @font-face, @keyframes) out of the document.
function isLocalRule(rule: CSSRule): boolean {
  if (!(rule instanceof CSSStyleRule || rule instanceof CSSConditionRule)) return false
  return Array.from(rule.cssRules || []).every(isLocalRule)
}

export function mountHomeTheme({ id, css }: HomeTheme) {
  try {
    const sheet = new CSSStyleSheet()
    // insertRule accepts exactly one rule. Never fall back to an unscoped sheet.
    sheet.insertRule(`@scope (.home[data-home-theme="${CSS.escape(id)}"]) {\n${css}\n}`)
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
