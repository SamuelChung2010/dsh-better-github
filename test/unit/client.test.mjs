import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToString } from 'react-dom/server'
import { loadClient, pluginId } from '../helpers/client-host.mjs'

test('DSH loader receives one scoped stylesheet. No composer widget or global styles', () => {
  const host = loadClient()
  const css = host.bundle.meta().stylesheets['panel.css'].text()
  assert.equal(host.bundle.id, pluginId)
  assert.ok(css.includes('.bgh-panel') && css.includes('var(--dsw-'))
  assert.doesNotMatch(css, /:root|^(?:body|html|button|input|a|\*)\s*[{,]|@import|url\(/mu)
  assert.doesNotMatch(css, /#[\da-f]{3,8}\b/iu)
  host.activate()
  assert.deepEqual([...host.slots.keys()], ['main', 'sidebar.panellist'])
  const { entry: main } = host.slots.get('main')
  const { entry: launcher } = host.slots.get('sidebar.panellist')
  assert.equal(launcher.id, pluginId)
  assert.equal(main.key, launcher.id)
  assert.equal(launcher.label(), 'GitHub')
  assert.equal(launcher.order, 30)
  host.dispose()
})

test('both locales resolve via the host and a cold render only shows loading state', () => {
  const host = loadClient()
  host.activate()
  const { en, zh } = host.dictionary
  assert.deepEqual(Object.keys(en), Object.keys(zh))
  assert.ok([...Object.values(en), ...Object.values(zh)].every(text => !!text.trim()))
  assert.match(renderToString(host.render()), /正在加载/u)
  host.locale('en')
  const html = renderToString(host.render())
  assert.match(html, /Loading/u)
  assert.doesNotMatch(html, /<input|<textarea|credential|gh auth login|pat_/iu)
  host.dispose()
})

test('hot disposal drops transient navigation and never closes another active panel', () => {
  const host = loadClient()
  host.activate()
  const props = host.slots.get('main').entry.inject()
  props.remember({ number: 128 })
  assert.equal(host.slots.get('main').entry.inject().restore().number, 128)
  host.panel('other')
  host.dispose()
  assert.equal(host.dictionary, undefined)
  assert.equal(props.restore(), undefined)
  assert.equal(host.slots.size, 0)
  assert.deepEqual(host.selections, [])
  host.activate()
  host.panel(pluginId)
  host.dispose()
  assert.deepEqual(host.selections, [null])
})
