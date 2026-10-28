import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import vm from 'node:vm'
import React from 'react'
import { renderToString } from 'react-dom/server'

/** Load the browser bundle the way the DSH module loader does. */
function loadBundle() {
  const code = readFileSync(new URL('../../lib/client.js', import.meta.url), 'utf8')
  let registration
  const appended = []
  const sandbox = {
    window: { __ModuleLoader__: { load: (module) => { registration = module } } },
    document: {
      querySelector: () => null,
      createElement: () => ({ dataset: {}, textContent: '', remove() {} }),
      head: { appendChild: (tag) => { appended.push(tag) } },
    },
    setInterval: () => 1,
    clearInterval: () => {},
    setTimeout: () => 1,
    clearTimeout: () => {},
    fetch: async () => { throw new Error('no host in this test') },
    console,
  }
  vm.runInNewContext(code, sandbox)
  assert.ok(registration, 'the bundle must call window.__ModuleLoader__.load()')
  const module = registration.factory((specifier) => {
    if (specifier === 'react') return React
    throw new Error(`unexpected require("${specifier}")`)
  })
  return { registration, module, appended }
}

/** A fake client context that records slot registrations. */
function fakeContext() {
  const slots = []
  const effects = []
  const ctx = {
    effect(fn, label) {
      effects.push(label)
      return fn()
    },
    locale: {
      register: () => {},
      bind: () => (key) => key,
    },
    slots: {
      inject(name, factory) { return factory() },
      register(options, component) {
        slots.push({ options, component })
        return () => {}
      },
    },
  }
  return { ctx, slots, effects }
}

test('the bundle registers the composer button, overlay, and settings card', () => {
  const { registration, module, appended } = loadBundle()
  assert.equal(registration.id, '@contraliz/dsh-github')
  assert.equal(module.name, 'dsh-github')
  assert.deepEqual([...module.inject], ['slots', 'locale'])

  const { ctx, slots, effects } = fakeContext()
  module.apply(ctx)

  const names = slots.map((entry) => entry.options.name)
  assert.deepEqual(names, ['conversation.input.left', 'conversation.input.overlay', 'plugins.item'])
  for (const entry of slots) {
    assert.equal(typeof entry.component, 'function')
    assert.equal(typeof entry.options.id, 'string')
  }
  assert.ok(effects.some((label) => label.includes('styles')))
  assert.equal(appended.length, 1, 'the stylesheet is injected once')
})

test('the composer button renders connected and disconnected states', () => {
  const { module } = loadBundle()
  const { ctx, slots } = fakeContext()
  module.apply(ctx)
  const button = slots.find((entry) => entry.options.name === 'conversation.input.left').component

  const html = renderToString(React.createElement(button, { sessionId: 's1' }))
  assert.match(html, /<button/)
  assert.match(html, /ghp-trigger/)
  assert.match(html, /ghp-dot/)
  assert.match(html, /composerHint/)
})

test('the overlay stays closed until the button opens it', () => {
  const { module } = loadBundle()
  const { ctx, slots } = fakeContext()
  module.apply(ctx)
  const panel = slots.find((entry) => entry.options.name === 'conversation.input.overlay').component
  assert.equal(renderToString(React.createElement(panel, { sessionId: 's1' })), '')
})

test('the settings card renders a summary and a page view', () => {
  const { module } = loadBundle()
  const { ctx, slots } = fakeContext()
  module.apply(ctx)
  const card = slots.find((entry) => entry.options.name === 'plugins.item').component

  const summary = renderToString(React.createElement(card, { view: 'summary' }))
  assert.equal(summary, 'description')
  const page = renderToString(React.createElement(card, { view: 'page' }))
  assert.match(page, /ghp-card/)
  assert.match(page, /disconnected/)
})
