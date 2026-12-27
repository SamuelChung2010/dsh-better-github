/** A fictional development repository, with dates relative to the current test. */
export const MODES = ['normal', 'empty', 'signed-out', 'expired', 'forbidden', 'network', 'large', 'large-diff', 'many-branches', 'limited', 'switched']
const project = 'octo-lab/harbor'

const searchIssue = [
  '最近打开的会话越来越多，只看标题很难找到一段讨论。希望能直接搜索标题和消息内容。',
  '',
  '### 验收条件',
  '- [ ] 按 `⌘ K` 或 `Ctrl K` 聚焦搜索框',
  '- [ ] 结果按最近更新时间排序，并高亮匹配词',
  '- [ ] 按 `Esc` 清空搜索，恢复之前的滚动位置',
  '',
  '初次打开时只加载标题，输入关键词后再查询消息索引。',
].join('\n')

const issueRows = [
  [128, '在会话列表中搜索标题和消息内容', 'yuan', 'enhancement', 'lin', searchIssue],
  [127, 'Restore keyboard focus after closing the command palette', 'lin', 'accessibility', 'mira',
    'After closing the command palette with `Escape`, focus lands on the document body.\n\n1. Open a conversation.\n2. Open the palette.\n3. Press Escape and start typing.\n\nThe original editor should receive the keystrokes.'],
  [126, '切换工作区后保留各自的侧栏宽度', 'mira', 'enhancement', 'lin', '把侧栏宽度保存到工作区配置中。窗口过窄时仍应使用紧凑布局。'],
  [125, 'Avoid rebuilding the file index on every branch change', 'sam', 'performance', 'sam',
    'Only index files whose paths or contents have changed. Our largest fixture contains 50,000 files.'],
  [124, '深色主题下选中行的图标对比度偏低', 'kai', 'bug', 'yuan', '选中一行并切换到深色主题。状态图标应该和标题一样清晰。'],
  [123, 'Document the offline setup for new contributors', 'lin', 'documentation', '',
    'Include the local fixture command and explain which steps do not need a network connection.'],
  [122, '导出 Markdown 时保留代码块语言', 'nora', 'bug', 'lin',
    '从聊天记录导出 Markdown 时，围栏代码块缺少语言标记。\n\n```ts\nconst count = sessions.length\n```'],
  [121, 'Add tests for reopening archived sessions', 'ren', 'testing', '', 'Cover an empty archive and reopening the last session in an archive.'],
  [120, 'Improve the screen-reader announcement when a search spans several workspaces and no matching messages are available in the current conversation', 'sam', 'accessibility', 'mira',
    'Avoid announcing stale result counts while a new search is pending.'],
  [118, '允许在设置中重置编辑器字号', 'lin', 'enhancement', 'kai', '双击字号滑块时恢复默认值。'],
]

const pullRows = [
  [132, '为会话侧栏添加快捷搜索', 'mira', 'feat/session-search', 'b', 'enhancement',
    '输入关键词后，先按标题筛选，再从本地索引补充消息匹配结果。\n\n### 验证\n- [x] 快捷键与键盘导航\n- [x] 空结果提示\n- [ ] Windows 输入法组合键\n\nCloses #128'],
  [131, 'Keep editor focus when dismissing the palette', 'ren', 'fix/palette-focus', 'a', 'accessibility',
    'Restore focus to the element that opened the palette, unless that element has been removed.\n\nFixes #127'],
  [130, '减少切换分支时的重复索引', 'lin', 'perf/index-cache', 'c', 'performance',
    '缓存没有发生变化的索引条目。正在补充大型仓库基准测试。\n\nRelated to #125'],
  [129, 'Preserve fenced code block languages on export', 'nora', 'fix/export-language', 'd', 'bug', 'Preserve the language identifier on export.'],
  [119, 'Replace workspace settings with global preferences', 'kai', 'refactor/preferences', 'e', 'enhancement', 'Superseded by per-workspace preferences in #126.'],
]

function change(filename, patch) {
  const lines = patch.split('\n')
  return {
    filename, status: 'modified', patch,
    additions: lines.filter(line => line.startsWith('+')).length,
    deletions: lines.filter(line => line.startsWith('-')).length,
  }
}

function changes() {
  return {
    132: [
      change('src/sidebar/SessionList.tsx', [
        '@@ -18,6 +18,10 @@ export function SessionList({ sessions }: Props) {',
        '   const [active, setActive] = useState<string>()',
        '+  const [query, setQuery] = useState(``)',
        '+  const visible = filterSessions(sessions, query)',
        '+',
        '   return (',
        '     <aside>',
        '-      <SessionItems sessions={sessions} active={active} />',
        '+      <SessionSearch value={query} onChange={setQuery} />',
        '+      <SessionItems sessions={visible} active={active} />',
        '     </aside>',
        '   )',
      ].join('\n')),
      change('src/search/filter.ts', [
        '@@ -4,3 +4,5 @@',
        '-export function filterSessions(items: Session[]) {',
        '-  return items',
        '+export function filterSessions(items: Session[], query: string) {',
        '+  const term = query.trim().toLowerCase()',
        '+  if (!term) return items',
        '+  return items.filter(item => item.title.toLowerCase().includes(term))',
        ' }',
      ].join('\n')),
      change('test/search.test.ts', [
        '@@ -12,2 +12,6 @@ describe("session search", () => {',
        '   })',
        '+',
        '+  it("matches titles without case sensitivity", () => {',
        '+    expect(filterSessions(items, "HARBOR")).toHaveLength(1)',
        '+  })',
        ' })',
      ].join('\n')),
    ],
    131: [change('src/editor/CommandPalette.tsx', '@@ -45,3 +45,4 @@\n   function dismiss() {\n     setOpen(false)\n+    if (opener?.isConnected) opener.focus()\n   }')],
    130: [change('src/index/refresh.ts', '@@ -31,3 +31,3 @@\n   for (const path of files) {\n-    await index(path)\n+    if (hasChanged(path)) await index(path)\n   }')],
  }
}

function emptyProject() {
  return {
    items: [], comments: {}, reviews: {}, inline: {}, files: {}, checks: {},
    labels: ['bug', 'enhancement', 'accessibility', 'performance', 'documentation', 'testing', 'good first issue'],
    assignees: ['lin', 'mira', 'yuan', 'ren', 'kai', 'sam', 'nora'],
  }
}

export function harbor(mode = 'normal') {
  if (!MODES.includes(mode)) throw new Error('Unknown fixture mode: ' + mode)
  const now = Date.now()
  const ago = minutes => new Date(now - minutes * 60_000).toISOString()
  const data = emptyProject()
  const state = {
    mode, login: mode === 'switched' ? 'mira' : 'lin', nextNumber: 133, nextId: 5000,
    repositories: [
      { full_name: project, private: false, description: 'A workspace for local development sessions.', default_branch: 'main' },
      { full_name: 'octo-lab/keel', private: true, description: 'Internal build and release tools.', default_branch: 'main' },
      { full_name: 'lin/field-notes', private: false, description: 'Notes and examples from building Harbor.', default_branch: 'main' },
    ],
    projects: { [project]: data, 'octo-lab/keel': emptyProject(), 'lin/field-notes': emptyProject() },
  }
  if (mode === 'empty') return state

  let id = 2000
  const note = (author, minutes, body) => ({ id: id++, user: { login: author }, body, created_at: ago(minutes) })
  data.comments = {
    128: [
      note('lin', 180, '先实现当前工作区的搜索。跨工作区检索可以等索引格式稳定后再加。'),
      note('mira', 8, '侧栏的交互已提交到 #132。还需要验证中文输入法下按回车的行为。'),
    ],
    127: [note('ren', 34, 'I can reproduce this with both the keyboard and the close button. See #131 for a fix.')],
    125: [note('sam', 130, 'A local benchmark now records the number of files we re-index on each branch change.')],
    124: [note('yuan', 300, '参考截图\n\n![深色主题对比](https://images.example.invalid/contrast.png)')],
    132: [note('lin', 25, '搜索框失焦后保留关键词，方便回到同一组结果。')],
    131: [note('mira', 180, 'Verified on Linux and macOS. The editor receives focus again.')],
  }
  data.reviews = {
    132: [{ ...note('yuan', 12, '键盘导航已通过。建议补上中文输入法的测试。'), state: 'COMMENTED', submitted_at: ago(12) }],
    131: [{ ...note('mira', 40, 'Looks good. The regression test also covers a removed editor.'), state: 'APPROVED', submitted_at: ago(40) }],
  }
  data.inline = {
    132: [{ ...note('sam', 16, '长列表里可以复用上一次筛选结果，避免每次选中会话都重新计算。'), path: 'src/sidebar/SessionList.tsx', line: 20 }],
  }
  data.files = changes()
  const check = (name, bucket, run) => ({
    name, workflow: 'CI', bucket, state: { pass: 'SUCCESS', fail: 'FAILURE', pending: 'IN_PROGRESS' }[bucket],
    link: `https://github.com/${project}/actions/runs/${run}`,
  })
  data.checks = {
    132: [check('Keyboard navigation (Windows)', 'fail', 201), check('Type check', 'pass', 202), check('Unit tests', 'pass', 203)],
    131: [check('Type check', 'pass', 200), check('Unit tests', 'pass', 199)],
    130: [check('Benchmark', 'pending', 198)],
  }
  if (mode === 'large') {
    data.checks[132].push({ name: 'external/smoke', workflow: '', bucket: 'pending', state: 'PENDING', link: 'https://ci.example.invalid/132' })
    data.inline[132].push({ ...note('yuan', 9, 'Cover a deleted session here too.'), path: 'src/sidebar/SessionList.tsx', line: 23 })
    for (let i = 0; i < 48; i++) data.comments[128].push(note('lin', 7, '索引复测记录 ' + (i + 1)))
    for (let i = 0; i < 20; i++) data.files[132].push(change(`src/locales/locale-${i}.json`, '@@ -1 +1 @@\n-{}\n+{"search":"Search"}'))
    for (let i = 0; i < 48; i++) {
      data.labels.push('area-' + i)
      data.assignees.push('maintainer-' + i)
    }
  }
  if (mode === 'large-diff') {
    data.files[132] = Array.from({ length: 3010 }, (_, i) => ({
      filename: 'generated/' + (i + 1) + '.bin', status: 'added', additions: 0, deletions: 0,
    }))
  }

  function item(number, title, author, label, assignee, body, age) {
    return {
      number, node_id: 'I_' + number, title, body, user: { login: author }, labels: [{ name: label }],
      assignees: assignee ? [{ login: assignee }] : [], comments: data.comments[number]?.length ?? 0,
      updated_at: ago(age), created_at: ago(age + 1440), state: number < 120 || number === 129 ? 'closed' : 'open',
      repository_url: 'https://api.github.com/repos/' + project,
      html_url: `https://github.com/${project}/issues/${number}`,
    }
  }
  for (const [i, row] of issueRows.entries()) data.items.push(item(...row, [8, 34, 80, 130, 300, 390, 780, 1500, 1800, 2100][i]))
  for (const [i, [number, title, author, branch, sha, label, body]] of pullRows.entries()) {
    const files = data.files[number] ?? []
    const merged = number === 129
    data.items.push({
      ...item(number, title, author, label, '', body, [12, 40, 220, 360, 1800][i]),
      html_url: `https://github.com/${project}/pull/${number}`,
      node_id: 'PR_' + number, head: { ref: branch, label: 'octo-lab:' + branch, sha: sha.repeat(40), repo: { full_name: project } },
      base: { ref: 'main', repo: { full_name: project } },
      requested_reviewers: number > 130 ? [{ login: 'lin' }] : [],
      merged, merged_at: merged ? ago(360) : null, draft: number === 130,
      mergeable: true, mergeable_state: number === 132 ? 'blocked' : 'clean', changed_files: files.length,
      additions: files.reduce((sum, file) => sum + file.additions, 0),
      deletions: files.reduce((sum, file) => sum + file.deletions, 0),
    })
  }
  if (mode === 'large') {
    for (let i = 0; i < 1000; i++) {
      const issue = item(200 + i, `Check workspace migration for snapshot ${i + 1}`, 'sam', 'testing', '', 'Verify saved sessions after upgrading.', 3000 + i)
      if (i === 0) issue.labels = data.labels.slice(0, 12).map(name => ({ name }))
      data.items.push(issue)
    }
    state.nextNumber = 1200
  }
  return state
}
