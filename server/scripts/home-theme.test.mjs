// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 YurizonoMika (https://github.com/YurizonoMika)

import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import AdmZip from 'adm-zip'

const dir = mkdtempSync(join(tmpdir(), 'trinity-home-'))
process.env.TMPDIR = dir
process.env.HOMEPAGE_DATA_DIR = join(dir, 'data')
process.env.HOMEPAGE_UPLOAD_DIR = join(dir, 'uploads')
process.env.HOMEPAGE_PLUGINS_DIR = join(dir, 'plugins')
const { createApp } = await import('../src/app.js')
const { inspectPlugin, reloadAllPlugins, importPlugin, updatePluginState } = await import('../src/plugins.js')
const { db } = await import('../src/db.js')
const { fetchPluginRepository, installPluginFromRepository } = await import('../src/plugin-repository.js')
test.after(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const zip = new AdmZip()
zip.addLocalFolder(fileURLToPath(new URL('../../docs/home-theme-example', import.meta.url)), 'folio')
const example = zip.toBuffer()

test('accepts CSS, HTML or browser modules and rejects ordinary plugin entrypoints', () => {
  assert.equal(inspectPlugin(example).type, 'home-theme')
  const broken = new AdmZip(example)
  broken.addFile('folio/app.js', Buffer.from('throw Error()'))
  assert.throws(() => inspectPlugin(broken.toBuffer()), /普通插件入口/)
  broken.deleteFile('folio/app.js')
  broken.deleteFile('folio/home.css')
  assert.throws(() => inspectPlugin(broken.toBuffer()), /需要 home.css/)
  broken.addFile('folio/home.html', Buffer.from('<slot name="cards"></slot>'))
  assert.equal(inspectPlugin(broken.toBuffer()).hasHomeScript, false)
  broken.deleteFile('folio/home.html')
  broken.addFile('folio/home.js', Buffer.from('export function mount() {}'))
  assert.equal(inspectPlugin(broken.toBuffer()).hasHomeScript, true)

  const immersive = new AdmZip(example)
  immersive.updateFile(
    'folio/plugin.json',
    Buffer.from(JSON.stringify({
      id: 'folio-home',
      type: 'home-theme',
      name: '纸页',
      homeTheme: { chrome: 'immersive' },
    }))
  )
  assert.equal(inspectPlugin(immersive.toBuffer()).type, 'home-theme')

  const badChrome = new AdmZip(example)
  badChrome.updateFile(
    'folio/plugin.json',
    Buffer.from(JSON.stringify({
      id: 'folio-home',
      type: 'home-theme',
      name: '纸页',
      homeTheme: { chrome: 'fullscreen' },
    }))
  )
  assert.throws(() => inspectPlugin(badChrome.toBuffer()), /homeTheme\.chrome/)
})

test('selection, visibility, user isolation, reload, updates and fallback', async (t) => {
  const server = createApp().listen(0, '127.0.0.1')
  t.after(() => server.close())
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port + '/api/'
  function client() {
    let cookie = ''
    return async (path, method = 'GET', data, expected) => {
      const headers = { cookie, 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/json' }
      const res = await fetch(base + path, { headers, method, body: JSON.stringify(data) })
      const result = res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text()
      assert.equal(res.status, expected ?? (method === 'POST' ? 201 : 200), JSON.stringify(result.error))
      if (res.headers.has('set-cookie')) cookie = res.headers.getSetCookie().map((s) => s.split(';')[0]).join('; ')
      return result
    }
  }
  const admin = client(), member = client(), guest = client()
  const password = 'test-only-123'
  const { user } = await admin('setup', 'POST', { username: 'owner', password })
  const { user: other } = await admin('users', 'POST', { username: 'member', password, permissions: { plugins: false } })
  await member('auth/login', 'POST', { username: 'member', password }, 200)
  const home = 'settings/public?includeHomeTheme=1'
  const otherHome = home + '&username=member'
  const choice = { homeThemeId: 'folio-home' }
  const save = 'settings/homepage'
  const plugin = 'plugins/folio-home'
  // Exercise repository parsing and installation without a live third-party source.
  const url = 'https://example.org/index.json'
  const item = {
    id: 'folio-home', type: 'home-theme', download: 'folio.zip',
    sha256: createHash('sha256').update(example).digest('hex'),
  }
  const mock = t.mock.method(globalThis, 'fetch', async (src) =>
    src === url ? Response.json({ plugins: [item] }) : new Response(example)
  )
  assert.equal((await fetchPluginRepository(url)).plugins[0].type, 'home-theme')
  assert.equal((await installPluginFromRepository(user.id, url, item.id)).plugin.type, 'home-theme')
  item.type = 'plugin'
  await assert.rejects(installPluginFromRepository(user.id, url, item.id), /分类与插件包不一致/)
  mock.mock.restore()
  await admin(save, 'PUT', choice, 400)
  await admin(plugin, 'PUT', { enabled: true })
  await admin(save, 'PUT', choice)
  await admin(save, 'PUT', { banner: '/uploads/banner.png' })
  assert.equal((await admin('settings')).homepage.homeThemeId, choice.homeThemeId)
  assert.match((await admin(home)).homeTheme.css, /card-shell/)
  assert.equal((await guest(home)).homeTheme, null)
  assert.equal((await member(home)).homeTheme, null)
  assert.equal((await guest('settings/public')).homepage.homeThemeId, undefined)
  await member(save, 'PUT', choice, 400)
  await admin(plugin, 'PUT', { visitor: true })
  assert.equal((await member(home)).homeTheme.id, choice.homeThemeId)
  assert.equal((await guest(home)).homeTheme.id, choice.homeThemeId)
  assert.equal((await guest(otherHome)).homeTheme, null)

  const interactive = new AdmZip()
  interactive.addLocalFolder(fileURLToPath(new URL('../../docs/interactive-home', import.meta.url)))
  interactive.addFile('cards.css', Buffer.from(':host([data-in-home-theme]) * { border-radius: 0 !important; }'))
  const theme = importPlugin(user.id, interactive.toBuffer())
  assert.equal(theme.hasHomeScript, true)
  updatePluginState(user.id, theme.id, { enabled: true })
  await admin(save, 'PUT', { homeThemeId: theme.id })
  await admin('settings/home-theme-options', 'PUT', {
    themeId: theme.id,
    options: { bg: 'teal', pattern: 'facets' },
  })
  const active = (await admin(home)).homeTheme
  assert.match(active.html, /data-asset/)
  assert.equal(active.hasScript, true)
  assert.equal(active.chrome, 'default')
  assert.match(active.cardsCss, /border-radius: 0/)
  assert.deepEqual(active.options, { bg: 'teal', pattern: 'facets' })
  const moduleUrl = new URL(active.assetBase + 'home.js', base)
  assert.equal((await fetch(moduleUrl)).status, 404)
  await member(moduleUrl.pathname.slice(5), 'GET', undefined, 404)
  await admin('plugins/' + theme.id, 'PUT', { visitor: true })
  const publicTheme = (await member(home)).homeTheme
  const scriptUrl = new URL(publicTheme.assetBase + 'home.js', base)
  assert.match(await (await fetch(scriptUrl)).text(), /export function mount/)
  assert.equal((await fetch(new URL('sources/hills.svg', scriptUrl))).status, 200)
  assert.equal((await fetch(new URL('plugin.json', scriptUrl))).status, 404)
  await admin(save, 'PUT', choice)
  assert.equal((await fetch(scriptUrl)).status, 404)

  const custom = new AdmZip(example)
  custom.updateFile('folio/home.css', Buffer.from(':scope .card-shell { padding: 5px }'))
  importPlugin(other.id, custom.toBuffer())
  updatePluginState(other.id, choice.homeThemeId, { enabled: true })
  await member(save, 'PUT', choice)
  reloadAllPlugins()
  assert.match((await member(otherHome)).homeTheme.css, /5px/)
  assert.equal((await admin(otherHome)).homeTheme, null)
  assert.equal((await guest(otherHome)).homeTheme, null)
  await member(save, 'PUT', { homeThemeId: '' })
  assert.equal((await member(otherHome)).homeTheme, null)

  importPlugin(user.id, custom.toBuffer())
  assert.match((await guest(home)).homeTheme.css, /5px/)
  await admin(plugin, 'PUT', { enabled: false })
  assert.equal((await guest(home)).homeTheme, null)
  await admin(plugin, 'PUT', { enabled: true })
  await admin(plugin, 'DELETE')
  assert.equal((await admin('settings')).homepage.homeThemeId, '')
  assert.equal((await guest(home)).homeTheme, null)
  const ordinary = new AdmZip()
  ordinary.addFile('plugin.json', Buffer.from('{"id":"ordinary","name":"Ordinary"}'))
  ordinary.addFile('app.js', Buffer.from("plugin.registerWidget({id:'test'})"))
  importPlugin(user.id, ordinary.toBuffer())
  assert.equal(updatePluginState(user.id, 'ordinary', { enabled: true }).loaded, true)
  await admin(save, 'PUT', { homeThemeId: 'ordinary' }, 400)
})
