import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
import React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'

/**
 * Behavioural test for the composer panel: no dimming layer, and a pointer
 * press anywhere outside the panel closes it.
 */
async function mount() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://127.0.0.1/' })
  const previous = {
    window: globalThis.window,
    document: globalThis.document,
    navigator: globalThis.navigator,
  }
  globalThis.window = dom.window
  globalThis.document = dom.window.document
  Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true })

  const code = readFileSync(new URL('../../lib/client.js', import.meta.url), 'utf8')
  let registration
  dom.window.__ModuleLoader__ = { load: (module) => { registration = module } }
  new Function(code)()

  const module = registration.factory((specifier) => {
    if (specifier === 'react') return React
    throw new Error(`unexpected require("${specifier}")`)
  })

  const slots = []
  const disposers = []
  const ctx = {
    effect: (fn) => { const dispose = fn(); if (typeof dispose === 'function') disposers.push(dispose); return dispose },
    locale: { register: () => {}, bind: () => (key) => key },
    slots: { inject: (name, factory) => factory(), register: (options, component) => { slots.push({ options, component }); return () => {} } },
  }
  module.apply(ctx)

  const root = createRoot(dom.window.document.getElementById('root'))
  const button = slots.find((entry) => entry.options.name === 'conversation.input.left').component
  const panel = slots.find((entry) => entry.options.name === 'conversation.input.overlay').component
  // The shell mounts both seats at once; render them together like it does.
  await act(async () => {
    root.render(React.createElement('div', null,
      React.createElement(button, { sessionId: 's1' }),
      React.createElement(panel, { sessionId: 's1' })))
  })
  return {
    dom,
    root,
    async restore() {
      for (const dispose of disposers.reverse()) {
        try { dispose() } catch { /* already gone */ }
      }
      await act(async () => { root.unmount() })
      globalThis.window = previous.window
      globalThis.document = previous.document
      if (previous.navigator !== undefined) Object.defineProperty(globalThis, 'navigator', { value: previous.navigator, configurable: true })
    },
  }
}

/** Dispatch a bubbling pointer press. */
function press(dom, target) {
  const event = new dom.window.MouseEvent('pointerdown', { bubbles: true, cancelable: true })
  return act(async () => { target.dispatchEvent(event) })
}

test('clicking outside the panel closes it, clicking inside keeps it open', async () => {
  const { dom, restore } = await mount()
  try {
    const trigger = dom.window.document.querySelector('.ghp-trigger')
    assert.ok(trigger, 'the composer button must render')
    await act(async () => { trigger.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
    assert.ok(dom.window.document.querySelector('.ghp-panel'), 'the panel opens on click')

    // A click inside the panel must not close it.
    await press(dom, dom.window.document.querySelector('.ghp-panel .ghp-head'))
    assert.ok(dom.window.document.querySelector('.ghp-panel'), 'an inside press keeps the panel open')

    // A press on the conversation behind it closes the panel.
    await press(dom, dom.window.document.getElementById('root'))
    assert.equal(dom.window.document.querySelector('.ghp-panel'), null, 'an outside press closes the panel')

    // No dimming layer is rendered at any point.
    assert.equal(dom.window.document.querySelector('.ghp-backdrop'), null)
  } finally {
    await restore()
  }
})

test('Escape closes the panel', async () => {
  const { dom, restore } = await mount()
  try {
    const trigger = dom.window.document.querySelector('.ghp-trigger')
    await act(async () => { trigger.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
    assert.ok(dom.window.document.querySelector('.ghp-panel'))
    await act(async () => {
      dom.window.document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    assert.equal(dom.window.document.querySelector('.ghp-panel'), null)
  } finally {
    await restore()
  }
})
