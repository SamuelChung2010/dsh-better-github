import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { createElement as h, Fragment } from 'react'
import React from 'react'

// Rendering stand-ins for the host's public primitives. The real components and
// their portal, focus, theme and layout behavior are exercised in test/visual.
const primitives = {
  Button: ({ icon, variant, size, children, ...rest }) => h('button', rest, icon, children),
  Input: ({ icon, ...rest }) => h('input', rest),
  Tooltip: ({ children }) => children,
  ReferenceChip: ({ label, title, onActivate }) => h('button', { title, onClick: onActivate }, label),
  UserTextRun: ({ text }) => text,
  Tag: ({ children }) => h('span', {}, children),
  Toast: ({ text }) => h('output', {}, text),
  Checkbox: ({ label, checked, onChange, disabled }) => h('label', {}, label,
    h('input', { type: 'checkbox', checked, disabled, onChange: e => onChange(e.currentTarget.checked) })),
  SegmentedControl: ({ options, onChange }) => h('div', {}, options.map(x =>
    h('button', { key: x.value, onClick: () => onChange(x.value) }, x.label))),
  Modal: ({ title, children, footer, onClose, closeLabel }) => h('div', { role: 'dialog' },
    h('h2', {}, title), h('button', { onClick: onClose }, closeLabel), children, footer),
  Menu: ({ anchor, open, items, onSelect }) => h(Fragment, {}, anchor,
    open ? items.map(x => h('button', { key: x.id, onClick: () => onSelect(x.id), disabled: x.disabled }, x.label)) : null),
  MarkdownText: ({ text, omitHtml }) => { assert.equal(omitHtml, true); return h('div', {}, text) },
  writeClipboard: async () => true,
}
const icons = new Proxy(primitives, {
  get: (p, key) => String(key).startsWith('Icon') ? () => null : p[key],
})

export const pluginId = 'dsh-better-github'
export function loadClient(env = {}, enableMessages = false) {
  let bundle
  const js = readFileSync(new URL('../../lib/client.js', import.meta.url), 'utf8')
  const context = {
    AbortController, console, URL, setTimeout, clearTimeout, ...env,
    window: { __ModuleLoader__: { load(module) { assert.equal(bundle, undefined); bundle = module } } },
  }
  runInNewContext(js, context, { filename: 'dsh-better-github/client' })
  const mod = bundle.factory(id => {
    if (id === 'react') return React
    if (id === '@deepseek-ai/dsh-client-ui-primitives') return icons
    assert.fail('Unexpected external module ' + id)
  })
  const slots = new Map(), starts = [], selections = [], effects = []
  let language = 'zh', dictionary, active = pluginId
  const references = new Map()
  function register(kind) {
    return value => {
      assert.equal(references.has(kind), false)
      references.set(kind, value)
      return () => { references.delete(kind) }
    }
  }
  const ctx = {
    effect(create) { effects.push(create()) },
    inject(_services, fn) { if (enableMessages) fn(ctx) },
    commandUi: { register: value => register(value.name === 'github-issue' ? 'command' : value.name)(value) },
    uiConversation: { userText: { register: register('text') } },
    contextMenus: { register: register('menu') },
    slots: {
      register(entry, component) {
        assert.ok(!slots.has(entry.name))
        slots.set(entry.name, { entry, component })
        return () => slots.delete(entry.name)
      },
      inject(name, create) { effects.push(create()) },
    },
    layout: {
      panelInfo: { getSnapshot: () => ({ activePanelId: active }) },
      selectPanel(id) { selections.push(id); active = id },
    },
    uiWorkspace: { startSession(id, options) { starts.push({ id, ...options }) } },
    locale: {
      register(ns, entries) {
        assert.equal(ns, pluginId)
        dictionary = entries
        return () => { dictionary = undefined }
      },
      bind(ns) {
        assert.equal(ns, pluginId)
        return key => {
          assert.ok(dictionary[language][key], 'Missing translation ' + key)
          return dictionary[language][key]
        }
      },
    },
  }
  let sessions = { a: { id: 'a', retainedBy: {} }, b: { id: 'b', retainedBy: { mainView: 1 } } }
  let workspaces = [{ workspaceId: 'w1', sessionIds: ['a'] }, { workspaceId: 'w2', sessionIds: ['b'] }]
  const activate = () => mod.apply(ctx)
  const dispose = () => effects.splice(0).reverse().forEach(fn => fn())
  const render = composer => {
    const { entry, component } = slots.get(composer ? 'conversation.input.overlay' : 'main')
    const props = entry.inject(composer?.sessionId)
    if (!composer) assert.equal(props.hooks.locale, ctx.locale)
    return h(component, {
      ...props, ...composer, t: ctx.locale.bind(pluginId),
      useLocale: select => select({ active: language }),
      useSessions: select => select({ byId: sessions }),
      useWorkspaces: select => select({ phase: 'ready', items: workspaces }),
    })
  }
  return {
    bundle, mod, slots, starts, selections, references, activate, dispose, render,
    get dictionary() { return dictionary },
    locale(next) { language = next },
    panel(id) { active = id },
    workspaces(next) { workspaces = next },
    sessions(next) { sessions = next },
  }
}
