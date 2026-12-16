// SPDX-License-Identifier: AGPL-3.0-or-later
export function mount({ root, profile, homepage, site, cards, navigate, signal }) {
  const el = (selector) => root.querySelector(selector)
  el('.handle').textContent = '@' + profile.username
  el('h1').textContent = profile.display_name || profile.username
  el('p').textContent = homepage.description || profile.bio || site.description || ''
  for (const link of root.querySelectorAll('nav a')) {
    link.search = new URLSearchParams({ username: profile.username })
    link.addEventListener('click', (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      event.preventDefault()
      navigate(link.pathname + link.search)
    }, { signal })
  }

  const grid = el('.cards')
  for (const [index, card] of cards.entries()) {
    const panel = document.createElement('details')
    panel.open = true
    panel.dataset.width = card.width
    const title = document.createElement('summary')
    const number = document.createElement('span')
    number.textContent = String(index + 1).padStart(2, '0')
    title.append(number, card.title || card.type)
    // The theme owns the outer card. Vue continues rendering its live content.
    const content = document.createElement('slot')
    content.name = 'body-' + card.id
    panel.append(title, content)
    grid.append(panel)
  }
  if (!cards.length) el('.bar').hidden = true
  const buttons = root.querySelectorAll('button[data-mode]')
  for (const button of buttons) {
    button.addEventListener('click', () => {
      grid.dataset.mode = button.dataset.mode
      for (const item of buttons) item.setAttribute('aria-pressed', String(item === button))
    }, { signal })
  }
}
