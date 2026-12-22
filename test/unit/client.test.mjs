import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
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
  const { entry: launcher, component: Launcher } = host.slots.get('sidebar.panellist')
  assert.equal(launcher.id, pluginId)
  assert.equal(main.key, launcher.id)
  assert.equal(launcher.label(), 'GitHub')
  assert.equal(launcher.order, 30)
  const icon = renderToString(createElement(Launcher, { size: 16 }))
  assert.match(icon, /aria-hidden="true"/u)
  assert.match(icon, /width:16px;height:16px/u)
  assert.match(icon, /currentColor/u)
  assert.match(icon, /data:image\/svg\+xml/u)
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

test('user links are pure, scoped, do not replace quoted material, and survive localization', () => {
  const host = loadClient({}, true)
  host.activate()
  const { match } = host.references.get('text')
  const url = 'https://github.com/octo-lab/harbor/issues/128'
  assert.equal(match(url, 0).data.target.number, 128)
  assert.equal(match(url, 2), undefined)
  for (const bad of [
    '> ' + url, 'About ' + url, '```\n' + url + '\n```', url + '?token=hidden',
    url + '#issuecomment-4', url + '/', url.replace('issues', 'issues/../issues'),
    url.replace('128', '2147483648'), url.replace('128', '0128'),
    url.replace('octo-lab', 'ghp_abcdefgh'), url.replace('harbor', '..'),
    url.replace('github.com', 'github.com.evil.test'), url.replace('https:', 'javascript:'),
  ]) assert.equal(match(bad, 0), undefined)
  for (const title of ['议题', 'Issue']) {
    const header = title + ' #128 · octo-lab/harbor'
    const edited = header + '\n' + url + '\nPlease verify with the keyboard only.'
    const found = match(edited, 0)
    assert.equal(found.data.target.number, 128)
    assert.equal(edited.slice(found.start, found.end), header + '\n' + url)
    assert.equal(match(edited, 1), undefined)
    assert.equal(match(edited.replaceAll('\n', '\r\n'), 0).start, 0)
    assert.equal(match(edited.replace('#128', '#129'), 0), undefined)
    assert.equal(match(edited.replace('harbor', 'keel'), 0), undefined)
    assert.equal(match(edited.replace(title, 'PR'), 0), undefined)
    assert.equal(match('> ' + edited, 0), undefined)
  }
  const pr = 'https://github.com/octo-lab/harbor/pull/132'
  const legacy = '请核实仓库和当前分支，分析此议题，提出方案，并在改动后运行相关测试。'
  assert.equal(match(legacy + '\n' + url, 0).start, legacy.length + 1)
  assert.equal(match('PR #132 · octo-lab/harbor\n' + pr + '\n请只回复评审意见。', 0).data.target.number, 132)
  const text = ['🌿 existing draft', host.dictionary.zh.taskIssue, url, '> ' + url, host.dictionary.en.taskPr, pr].join('\n')
  const issue = match(text, 0)
  const pull = match(text, issue.end)
  assert.equal(text.slice(issue.start, issue.end), url)
  assert.equal(text.slice(pull.start, pull.end), pr)
  assert.equal(pull.data.target.kind, 'pr')
  assert.equal(match(text, pull.end), undefined)
  assert.equal(host.selections.length, 0)
  host.dispose()
  assert.equal(host.references.size, 0)
  assert.equal(host.slots.size, 0)
})

test('native assistant URL menus scope links to the host and active session', () => {
  const host = loadClient({}, true)
  host.activate()
  host.panel(null)
  const { resolve, target } = host.references.get('menu')
  assert.equal(target, 'url')
  const url = 'https://github.com/octo-lab/harbor/pull/131'
  const sessionId = 'b'
  assert.equal(resolve({ url }).length, 0)
  assert.equal(resolve({ sessionId, url: url.replace('github.com', 'example.test') }).length, 0)
  const [action] = resolve({ sessionId, url })
  assert.equal(action.label, '在 GitHub 面板中查看')
  action.run()
  const props = host.slots.get('main').entry.inject()
  assert.deepEqual(host.selections, [pluginId])
  assert.equal(props.jump().target.number, 131)
  assert.equal(props.jump().sessionId, 'b')
  props.entered(props.jump())
  assert.equal(props.jump(), undefined)
  assert.equal(resolve({ sessionId, url }).length, 0)
  host.dispose()
})
