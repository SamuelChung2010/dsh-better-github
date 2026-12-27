/**
 * A local CLI for real DSH profile tests. Its entire transport is two files
 * inside the fake GH_CONFIG_DIR. Unsupported commands terminate with an error.
 */
import { appendFile, mkdir, readFile, rename, rmdir, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

const config = resolve(dirname(fileURLToPath(import.meta.url)), '../config')
const file = join(config, 'harbor.json')
const args = process.env.DSH_TEST_GH_ARGS
  ? process.env.DSH_TEST_GH_ARGS.split('.').map(arg => Buffer.from(arg, 'base64').toString('utf8'))
  : process.argv.slice(2)
const [command, target, number] = args
const arg = name => args.includes(name) ? args[args.indexOf(name) + 1] : undefined
const method = arg('--method') ?? 'GET'
const host = arg('--hostname') ?? 'github.com'
const now = new Date().toISOString()

function fail(code = 404, message = 'Not Found') {
  throw new Error(`gh: ${message} (HTTP ${code})`)
}

function unsupported() {
  throw new Error('Unsupported local fixture command')
}

function page(items, params, max = Infinity) {
  const limit = Number(params.get('per_page') ?? 30)
  const offset = (Number(params.get('page') ?? 1) - 1) * limit
  if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isSafeInteger(offset) || offset < 0) fail(422, 'Invalid page')
  if (max === 1000 && offset >= max) fail(422, 'Only the first 1000 search results are available')
  return items.slice(offset, Math.min(offset + limit, max))
}

function jsonFields(value) {
  const fields = arg('--json')?.split(',')
  if (!fields?.length || fields.some(field => !Object.hasOwn(value, field))) unsupported()
  return Object.fromEntries(fields.map(field => [field, value[field]]))
}

function metadata(repo) {
  return {
    ...repo, name: repo.full_name.split('/')[1], owner: { login: repo.full_name.split('/')[0] },
    allow_forking: !repo.private,
    html_url: 'https://github.com/' + repo.full_name, visibility: repo.private ? 'private' : 'public',
  }
}

function summary(item) {
  if (!item.head) return item
  // REST search and the Issues API return a PR as an issue with a nested marker.
  const { head, base, merged, merged_at, mergeable, mergeable_state, merge_commit_sha, requested_reviewers,
    additions, deletions, changed_files, ...issue } = item
  return {
    ...issue, pull_request: {
      url: item.repository_url + '/pulls/' + item.number, html_url: item.html_url, merged_at,
    },
  }
}

function pull(item) {
  const { repository_url, ...value } = item
  return value
}

// gh pr view --json statusCheckRollup exports a union. Only gh pr checks
// flattens both types into {name, state, bucket, link, workflow}.
function checkContext({ name, state, link, workflow }) {
  if (!workflow) return { __typename: 'StatusContext', context: name, state, targetUrl: link }
  const pending = ['QUEUED', 'IN_PROGRESS', 'PENDING'].includes(state)
  return {
    __typename: 'CheckRun', name, workflowName: workflow, detailsUrl: link,
    status: pending ? state : 'COMPLETED', conclusion: pending ? '' : state,
  }
}

function prView(item, data) {
  const review = data.reviews[item.number]?.findLast(note => ['APPROVED', 'CHANGES_REQUESTED'].includes(note.state))
  return {
    id: item.node_id, number: item.number, title: item.title, body: item.body, state: item.merged ? 'MERGED' : item.state.toUpperCase(),
    author: item.user, createdAt: item.created_at, updatedAt: item.updated_at, url: item.html_url,
    labels: item.labels, assignees: item.assignees, isDraft: item.draft,
    reviewRequests: item.requested_reviewers?.map(user => ({ __typename: 'User', login: user.login })),
    headRefName: item.head?.ref, headRefOid: item.head?.sha, baseRefName: item.base?.ref,
    reviewDecision: review?.state ?? 'REVIEW_REQUIRED', mergeStateStatus: item.mergeable_state?.toUpperCase(),
    mergeable: item.mergeable == null ? 'UNKNOWN' : item.mergeable ? 'MERGEABLE' : 'CONFLICTING', additions: item.additions,
    deletions: item.deletions, changedFiles: item.changed_files, autoMergeRequest: null,
    statusCheckRollup: (data.checks[item.number] ?? []).map(checkContext),
  }
}

function issueSearch(state, query, sort = 'updated', order = 'desc') {
  const terms = query.match(/(?:\S+:)?"[^"]*"|\S+/gu) ?? []
  const qualifier = key => terms.find(term => term.startsWith(key + ':'))?.slice(key.length + 1).replaceAll('"', '')
  const data = state.projects[qualifier('repo')?.toLowerCase()]
  if (!data) fail()
  const contains = terms.find(term => term.startsWith('"'))?.replaceAll('"', '').toLowerCase()
  const user = key => qualifier(key) === '@me' ? state.login : qualifier(key)
  const result = data.items.filter(item => {
    if (terms.includes('is:pr') && !item.head || terms.includes('is:issue') && item.head) return false
    if (terms.includes('is:merged') && !item.merged || terms.includes('is:unmerged') && item.merged) return false
    if (terms.includes('is:open') && item.state !== 'open' || terms.includes('is:closed') && item.state !== 'closed') return false
    if (user('author') && user('author') !== item.user.login) return false
    if (user('assignee') && !item.assignees.some(person => person.login === user('assignee'))) return false
    if (user('review-requested') && !item.requested_reviewers?.some(person => person.login === user('review-requested'))) return false
    if (qualifier('base') && qualifier('base') !== item.base?.ref) return false
    if (qualifier('label') && !item.labels.some(label => label.name === qualifier('label'))) return false
    return !contains || [item.title, item.body, ...(data.comments[item.number] ?? []).map(note => note.body)]
      .some(value => value.toLowerCase().includes(contains))
  })
  const [key, direction] = qualifier('sort')?.split('-') ?? [sort, order]
  const score = item => key === 'comments' ? item.comments : Date.parse(item[key + '_at'])
  result.sort((a, b) => (score(a) - score(b)) * (direction === 'asc' ? 1 : -1))
  return { data, result }
}

function connection(rows, { limit, after }) {
  const cursor = after == null ? 'offset:0' : Buffer.from(after, 'base64').toString()
  if (!/^offset:\d+$/u.test(cursor) || !Number.isInteger(limit) || limit < 1 || limit > 100) fail(422, 'Invalid cursor or limit')
  const start = Number(cursor.slice(7))
  const nodes = rows.slice(start, start + limit)
  const end = start + nodes.length
  const endCursor = nodes.length ? Buffer.from('offset:' + end).toString('base64') : null
  return { nodes, pageInfo: { hasNextPage: end < rows.length, endCursor } }
}

// Four-frame progress bar, with a two-color palette and a clear code per pixel.
function demoGif() {
  const width = 224, height = 12
  const gif = [...Buffer.from('GIF89a'), width, 0, height, 0, 128, 0, 0, 224, 231, 240, 40, 139, 110,
    33, 255, 11, ...Buffer.from('NETSCAPE2.0'), 3, 1, 0, 0, 0]
  for (let frame = 1; frame <= 4; frame++) {
    gif.push(33, 249, 4, 0, 30, 0, 0, 0, 44, 0, 0, 0, 0, width, 0, height, 0, 0, 2)
    const bytes = []
    let bits = 0, n = 0
    for (let i = 0; i < width * height; i++) {
      bits |= (i % width < frame * 56 ? 12 : 4) << n
      n += 6
      if (n >= 8) { bytes.push(bits & 255); bits >>= 8; n -= 8 }
    }
    bytes.push(5)
    for (let i = 0; i < bytes.length; i += 255) {
      const block = bytes.slice(i, i + 255)
      gif.push(block.length, ...block)
    }
    gif.push(0)
  }
  return Buffer.from([...gif, 59])
}

function graphql(state, request) {
  if (!request.query?.startsWith('query(') && !request.query?.startsWith('mutation(')) unsupported()
  const { q, owner, name, number, id } = request.variables
  if (request.query.includes('object(expression:')) {
    if (owner !== 'octo-lab' || name !== 'harbor' || !/^[ab]{40}:assets\/demo\.gif$/u.test(request.variables.expression)) unsupported()
    return { data: { repository: { object: { oid: '7'.repeat(40), byteSize: demoGif().length } } } }
  }
  if (request.query.includes('viewerHasStarred')) {
    const data = { viewer: { login: state.login } }
    for (let i = 0; i < 25; i++) {
      const key = request.variables['o' + i] + '/' + request.variables['n' + i]
      const repo = state.repositories.find(r => r.full_name === key)
      if (!repo) continue
      const starred = state.stars?.[state.login]?.includes(repo.id) ?? false
      data['r' + i] = { nameWithOwner: key, viewerHasStarred: starred, stargazerCount: 3 + Number(starred),
        forkCount: 2, pushedAt: now, primaryLanguage: { name: 'TypeScript', color: '#3178c6' } }
    }
    return { data }
  }
  if (request.query.includes('search(query:')) {
    const { data, result } = issueSearch(state, q)
    const search = connection(result.slice(0, 1000), request.variables)
    search.issueCount = result.length
    search.nodes = search.nodes.map(item => {
      const view = prView(item, data)
      const { number, title, state, author, url, createdAt, updatedAt } = view
      const row = { number, title, state, author, url, createdAt, updatedAt }
      if (item.head) Object.assign(row, {
        isDraft: view.isDraft, headRefName: view.headRefName, baseRefName: view.baseRefName, reviewDecision: view.reviewDecision,
      })
      for (const key of ['labels', 'assignees']) {
        const nodes = item[key].slice(0, 10)
        row[key] = { nodes, pageInfo: { hasNextPage: item[key].length > nodes.length } }
      }
      return row
    })
    return { data: { search } }
  }
  if (request.query.includes('reviewThreads(')) {
    const notes = state.projects[owner + '/' + name]?.inline[number] ?? []
    const reviewThreads = connection(notes, request.variables)
    reviewThreads.nodes = reviewThreads.nodes.map(note => ({
      id: 'thread-' + note.id, path: note.path, line: note.line, isResolved: !!note.resolved, isOutdated: !!note.outdated, originalLine: note.originalLine ?? null,
      comments: { nodes: [{ author: note.user, body: note.body, diffHunk: "@@ -20 +20 @@\n+filter(items)" }, ...(note.replies ?? [])], pageInfo: { hasNextPage: false } },
    }))
    return { data: { repository: { pullRequest: { reviewThreads } } } }
  }
  // Only the mutations that the approved agent tools can submit.
  const mutation = /^mutation\(\$id:ID!\)\{(\w+)\(/u.exec(request.query)?.[1]
  for (const [repo, project] of Object.entries(state.projects)) {
    for (const pr of project.items.filter(item => item.head)) {
      if (pr.node_id === id && ['convertPullRequestToDraft', 'markPullRequestReadyForReview'].includes(mutation)) {
        pr.draft = mutation === 'convertPullRequestToDraft'
        pr.updated_at = now
        return { data: { [mutation]: { pullRequest: { isDraft: pr.draft } } } }
      }
      const note = project.inline[pr.number]?.find(note => 'thread-' + note.id === id)
      if (!note) continue
      if (request.query.includes('node(id:$id)')) {
        const pullRequest = { number: pr.number, repository: { nameWithOwner: repo } }
        return { data: { node: { pullRequest } } }
      }
      if (request.query.startsWith('mutation(') && request.query.includes('addPullRequestReviewThreadReply(')) {
        const replies = note.replies ??= []
        replies.push({ author: { login: state.login }, body: request.variables.body })
        return { data: { addPullRequestReviewThreadReply: { comment: { id: 'reply-' + replies.length } } } }
      }
      if (['resolveReviewThread', 'unresolveReviewThread'].includes(mutation)) {
        note.resolved = mutation === 'resolveReviewThread'
        return { data: { [mutation]: { thread: { isResolved: note.resolved } } } }
      }
    }
  }
  unsupported()
}

function read(state, path, params) {
  // Only the repository metadata endpoint recognizes the pre-rename URL.
  if (path === 'repos/octo-lab/old-harbor') path = 'repos/octo-lab/harbor'
  if (path === 'user') return { login: state.login, name: 'Lin', html_url: 'https://github.com/' + state.login, public_repos: 2 }
  if (path === 'user/orgs') return [{ login: 'octo-lab' }]
  if (path === 'user/repos') {
    const repos = params.get('type') === 'owner'
      ? state.repositories.filter(repo => repo.full_name.startsWith(state.login + '/')) : state.repositories
    return page(repos.map(metadata), params)
  }
  if (path === 'rate_limit') return { rate: { remaining: 4970, reset: Math.floor(Date.now() / 1000) + 600 } }
  if (path.startsWith('search/')) {
    const q = params.get('q') ?? ''
    let hits
    if (path === 'search/issues') {
      hits = issueSearch(state, q, params.get('sort') ?? 'updated', params.get('order') ?? 'desc').result.map(summary)
    } else if (path === 'search/repositories') {
      const terms = q.replace(/"[^"]*"/gu, '')
      const owner = terms.match(/(?:^|\s)(?:user|org):(\S+)/u)?.[1]?.toLowerCase()
      const publicOnly = terms.split(/\s+/u).includes('is:public')
      const text = (q.match(/"([^"]+)"/u)?.[1] ?? q.replace(/(?:in|org|user|fork|is):\S+/gu, '').trim()).toLowerCase()
      hits = state.repositories.filter(repo => {
        const [login, name] = repo.full_name.toLowerCase().split('/')
        return (!publicOnly || !repo.private) && (!owner || owner === login) && name.includes(text)
      }).map(metadata)
    } else unsupported()
    return { total_count: hits.length, incomplete_results: false, items: page(hits, params, 1000) }
  }
  if (path.startsWith('repos/octo-lab/harbor/actions/')) {
    const route = path.split('/actions/')[1]
    const run = { id: 201, display_title: 'Verify keyboard navigation', head_branch: 'feat/session-search', created_at: now, conclusion: 'failure' }
    const job = { id: 301, name: 'Keyboard navigation (Windows)', conclusion: 'failure',
      steps: [{ name: 'Checkout', conclusion: 'success' }, { name: 'Test navigation', conclusion: 'failure' }] }
    if (route === 'workflows') return { total_count: 1, workflows: [{ id: 101, name: 'CI', state: 'active', path: '.github/workflows/ci.yml' }] }
    if (route === 'workflows/101/runs') return { total_count: 1, workflow_runs: [run] }
    if (route === 'runs/201/jobs') return { total_count: 1, jobs: [job] }
    if (route === 'jobs/301/logs') return 'Setup completed\nAPI_KEY=hidden-test\nTest navigation\n##[error]Expected focus on search input\nExit code 1'
    fail()
  }
  const commit = sha => ({ sha, commit: { message: 'Improve keyboard navigation' } })
  if (path.endsWith('/commits') && params.get('per_page') === '1' && params.get('sha')?.startsWith('refs/heads/')) {
    if (path !== 'repos/octo-lab/harbor/commits') fail(409, 'Git Repository is empty')
    const main = params.get('sha') === 'refs/heads/main'
    return [{ sha: (main ? 'a' : 'b').repeat(40), author: { login: 'lin' }, commit: {
      message: main ? 'Improve keyboard navigation' : 'Add session search',
      author: { date: now }, tree: { sha: (main ? 'c' : 'd').repeat(40) },
    } }]
  }
  const readme = '# Harbor\n\nA workspace for local development sessions. Browse recent projects, keep notes and resume where you left off.\n\n## Quick start\n\nOpen the workspace and select a session. Press **Ctrl + K** to search.\n'
    + '\n![Sync progress](./assets/demo.gif)\n\n<img src="https://images.example.invalid/status.svg" alt="Build status">\n'
    + (state.mode === 'many-branches' ? '\n<img width="800" height="360" alt="Hosted demo" src="https://github.com/user-attachments/assets/00000000-0000-4000-8000-000000000001" />\n' : '')
  const blob = (sha, raw) => ({ sha, type: 'file', size: Buffer.byteLength(raw), encoding: 'base64', content: Buffer.from(raw).toString('base64') })
  if (path === 'repos/octo-lab/harbor/readme') return { ...blob('1'.repeat(40), readme), name: 'README.md' }
  if (path.startsWith('repos/octo-lab/harbor/git/trees/')) {
    const sha = path.split('/').at(-1)
    const dir = (path, id) => ({ type: 'tree', mode: '040000', path, sha: id.repeat(40) })
    const file = (path, id, size) => ({ type: 'blob', mode: '100644', path, sha: id.repeat(40), size })
    return { sha, truncated: false, tree: sha.startsWith('e') ? [file('index.ts', '2', 33)]
      : sha.startsWith('f') ? [file('guide.md', '3', 55)] : [
        dir('docs', 'f'), dir('src', 'e'), file('LICENSE', '4', 1065),
        file('package.json', '5', 1240), file('README.md', '1', Buffer.byteLength(readme)),
        ...(sha.startsWith('d') ? [file('search.ts', '6', 74)] : []),
      ] }
  }
  if (path.startsWith('repos/octo-lab/harbor/git/blobs/')) {
    const sha = path.split('/').at(-1)
    if (sha === '7'.repeat(40)) return blob(sha, demoGif())
    return blob(sha, sha.startsWith('1') ? readme : sha.startsWith('2') ? 'export const project = "Harbor"\n'
      : sha.startsWith('3') ? '# Guide\n\nChoose a session.' : 'Example file')
  }
  if (path === 'repos/octo-lab/harbor/branches') return page([
    { name: 'main', commit: commit('a'.repeat(40)) },
    ...Array.from({ length: state.mode === 'many-branches' ? 24 : 0 }, (_, i) =>
      ({ name: 'fix/issue-' + (100 + i), commit: commit('b'.repeat(40)) })),
    { name: 'feat/session-search', commit: commit('b'.repeat(40)) },
  ], params)
  if (path === 'repos/octo-lab/harbor/commits') return page([commit(params.get('sha') || 'a'.repeat(40))], params)
  if (path.startsWith('repos/octo-lab/harbor/compare/')) {
    const [base, head] = path.split('/').at(-1).split('...')
    const same = base === head
    return { status: same ? 'identical' : 'ahead', total_commits: same ? 0 : 1, commits: same ? [] : [commit(head)],
      files: same ? [] : state.projects['octo-lab/harbor'].files[132] }
  }
  const { repo, data, section, item, suffix } = lookup(state, path)
  if (section === 'pulls' && suffix === 'commits') return page([commit('a'.repeat(40)), commit(item.head.sha)], params)
  if (!section) return metadata(repo)
  if (section === 'releases') {
    if (repo.full_name !== 'octo-lab/harbor') return []
    const items = ['v2.1.0-beta.1', 'v2.0.1', 'v2.0.0', 'v1.9.2', 'v1.9.1', 'v1.9.0',
      'v1.8.0', 'v1.7.0', 'v1.6.0', 'v1.5.0', 'v1.4.0'].map((tag, i) => {
      const root = 'https://github.com/' + repo.full_name + '/releases/'
      const date = new Date(Date.UTC(2026, 11, 12 - i)).toISOString()
      const draft = i === 3
      return {
        id: 51 - i, name: ['工作区同步预览', '修复键盘导航与窗口焦点', '会话搜索与快捷操作', '维护更新'][i] ?? tag,
        tag_name: tag, author: { login: i % 2 ? 'lin' : 'mira' }, created_at: date, published_at: draft ? null : date,
        draft, prerelease: !i, html_url: root + 'tag/' + tag,
        body: i === 1 ? '修复了从搜索结果返回后焦点丢失的问题。\n\n- 支持使用 Esc 返回列表。\n- 修复了窄窗口下的标题截断。' : 'Improved navigation.',
        assets: draft ? [] : ['harbor-' + tag + '.tgz', 'SHA256SUMS'].map((name, index) => ({
          name, size: index ? 93 : 2097152, browser_download_url: root + 'download/' + tag + '/' + name,
        })),
      }
    })
    return page(items, params)
  }
  if (section === 'labels') return page(data.labels.map(name => ({ name })), params)
  if (section === 'assignees') return page(data.assignees.map(login => ({ login })), params)
  if (!item) fail()
  if (!suffix) return section === 'issues' ? summary(item) : pull(item)
  const field = section === 'pulls' && suffix === 'comments' ? 'inline' : suffix
  if (!['comments', 'reviews', 'files', 'inline'].includes(field) || (section === 'issues' && field !== 'comments')) unsupported()
  return page(data[field][item.number] ?? [], params, field === 'files' ? 3000 : Infinity)
}

function lookup(state, path) {
  const [root, owner, name, section, raw, suffix, extra] = path.split('/')
  if (root !== 'repos') unsupported()
  const repo = state.repositories.find(repo => repo.full_name === (owner + '/' + name).toLowerCase())
  if (!repo) fail()
  const data = state.projects[repo.full_name]
  const item = data.items.find(item => item.number === Number(raw))
  if (raw && (!['issues', 'pulls'].includes(section) || !item || (section === 'pulls' && !item.head))) fail()
  return { repo, data, section, item, suffix, extra }
}

function fields(item, body, limited) {
  for (const key of ['title', 'body', 'state']) if (body[key] !== undefined) item[key] = body[key]
  if (!limited && body.labels) item.labels = body.labels.map(name => ({ name }))
  if (!limited && body.assignees) item.assignees = body.assignees.map(login => ({ login }))
}

function write(state, path, body) {
  const { repo, data, section, item, suffix, extra } = lookup(state, path)
  if (section === 'forks' && method === 'POST') {
    if (!metadata(repo).allow_forking) fail(403, 'Forking disabled')
    if (body?.name !== repo.full_name.split('/')[1] || Object.keys(body).length !== 1) unsupported()
    const full_name = state.login + '/' + body.name
    if (state.projects[full_name]) fail(422, 'Name already taken')
    const fork = { ...repo, id: state.nextId++, full_name, fork: true }
    state.repositories.push(fork)
    state.projects[full_name] = {
      items: [], comments: {}, reviews: {}, inline: {}, files: {}, checks: {}, labels: [], assignees: [],
    }
    return metadata(fork)
  }
  if (!['issues', 'pulls'].includes(section)) unsupported()
  const actor = { login: state.login }
  const limited = state.mode === 'limited'
  if (!item && method === 'POST' && !suffix) {
    if (!body.title || (section === 'pulls' && (!body.head || !body.base))) fail(422, 'Validation Failed')
    const head = section === 'pulls' && (body.head.includes(':') ? body.head : repo.full_name.split('/')[0] + ':' + body.head)
    if (head) {
      const sameBranch = head === repo.full_name.split('/')[0] + ':' + body.base
      const existing = data.items.some(pr => pr.state === 'open' && pr.head?.label === head && pr.base.ref === body.base)
      if (sameBranch || existing) fail(422, 'Validation Failed')
    }
    const number = state.nextNumber++
    const created = {
      number, node_id: (head ? 'PR_' : 'I_') + number, title: '', body: '', state: 'open', user: actor, comments: 0, labels: [], assignees: [],
      created_at: now, updated_at: now, repository_url: 'https://api.github.com/repos/' + repo.full_name,
      html_url: `https://github.com/${repo.full_name}/${section === 'issues' ? 'issues' : 'pull'}/${number}`,
    }
    fields(created, body, limited)
    if (section === 'pulls') Object.assign(created, {
      head: { ref: body.head.split(':').at(-1), label: head, sha: 'f'.repeat(40),
        repo: { full_name: head.split(':')[0] + '/' + repo.full_name.split('/')[1] } },
      base: { ref: body.base, repo: { full_name: repo.full_name } }, draft: !!body.draft, requested_reviewers: [],
      mergeable: true, mergeable_state: 'clean', changed_files: 0, additions: 0, deletions: 0, merged: false, merged_at: null,
    })
    data.items.push(created)
    return head ? pull(created) : created
  }
  if (!item) fail()
  item.updated_at = now
  if (!suffix && method === 'PATCH') {
    fields(item, body, limited)
    if (body.base && item.base) item.base.ref = body.base
    return section === 'pulls' ? pull(item) : summary(item)
  }
  if (method === 'POST' && ['comments', 'reviews'].includes(suffix)) {
    const note = { id: state.nextId++, user: actor, body: body.body ?? '' }
    if (suffix === 'reviews') {
      if (section !== 'pulls') unsupported()
      if (!['APPROVE', 'COMMENT', 'REQUEST_CHANGES'].includes(body.event) ||
          body.event !== 'APPROVE' && !note.body.trim() ||
          body.event !== 'COMMENT' && item.user.login === state.login) fail(422, 'Invalid review')
      if (body.commit_id && item.head?.sha !== body.commit_id) fail(422, 'Review commit changed')
      note.state = { APPROVE: 'APPROVED', COMMENT: 'COMMENTED', REQUEST_CHANGES: 'CHANGES_REQUESTED' }[body.event]
      if (body.event !== 'COMMENT') {
        item.requested_reviewers = item.requested_reviewers.filter(user => user.login !== state.login)
      }
      note.commit_id = item.head.sha
      note.submitted_at = now
      note.html_url = item.html_url + '#pullrequestreview-' + note.id
      for (const comment of body.comments ?? []) {
        if (!comment.path || !comment.body?.trim() || !Number.isInteger(comment.line) || comment.line <= 0) fail(422, 'Invalid inline comment')
        ;(data.inline[item.number] ??= []).push({ id: state.nextId++, user: actor, ...comment, created_at: now })
      }
    } else {
      if (section !== 'issues') unsupported()
      if (!note.body.trim()) fail(422, 'Invalid comment')
      note.created_at = now
      note.html_url = item.html_url + '#issuecomment-' + note.id
      item.comments++
    }
    const list = data[suffix][item.number] ??= []
    list.push(note)
    return note
  }
  if (suffix === 'merge' && section === 'pulls' && method === 'PUT') {
    if (body.sha && body.sha !== item.head.sha) fail(409, 'Head changed')
    if (body.merge_method && !['merge', 'squash', 'rebase'].includes(body.merge_method)) fail(422, 'Invalid merge method')
    if (item.state !== 'open' || item.draft || !item.mergeable || item.mergeable_state === 'blocked') fail(405, 'Pull request is not mergeable')
    const sha = item.number.toString(16).padStart(40, '0')
    Object.assign(item, { state: 'closed', merged: true, merged_at: now, merge_commit_sha: sha })
    return { merged: true, sha, message: 'Pull Request successfully merged' }
  }
  if (suffix === 'labels' && method === 'POST') {
    const names = new Set([...item.labels.map(label => label.name), ...body.labels])
    item.labels = [...names].map(name => ({ name }))
    return item.labels
  }
  if (suffix === 'labels' && method === 'DELETE' && extra) {
    item.labels = item.labels.filter(label => label.name !== decodeURIComponent(extra))
    return item.labels
  }
  if (suffix === 'requested_reviewers' && method === 'POST') {
    item.requested_reviewers = body.reviewers.map(login => ({ login }))
    return item
  }
  unsupported()
}

function handle(state, body) {
  if (command === 'auth' && target === 'status' && arg('--json') === 'hosts' && !args.includes('--show-token')) {
    if (state.mode === 'signed-out') {
      process.stderr.write('You are not logged into any GitHub hosts. To log in, run: gh auth login\n')
      return { hosts: {} }
    }
    const entry = { host, login: state.login, state: 'success', active: true, scopes: 'repo, read:org', tokenSource: 'keyring', gitProtocol: 'https' }
    const inactive = { ...entry, active: false, login: state.login === 'lin' ? 'mira' : 'lin' }
    if (state.mode === 'network') Object.assign(entry, { state: 'error', scopes: undefined, error: 'dial tcp: no such host' })
    if (state.mode === 'expired') Object.assign(entry, {
      state: 'error', error: 'HTTP 401: Bad credentials', scopes: undefined,
      refreshable: true, tokenExpiresAt: '2020-01-01T00:00:00Z',
    })
    return { hosts: { [host]: args.includes('--active') ? [entry] : [entry, inactive] } }
  }
  if (state.mode === 'signed-out' || state.mode === 'expired') fail(401, 'Bad credentials')
  if (state.mode === 'network') throw new Error('network unavailable')
  if (state.mode === 'forbidden') fail(403, 'Resource not accessible')
  if (command === 'pr') {
    const repo = (arg('--repo') ?? arg('-R') ?? '').split('/').slice(-2).join('/')
    const { item, data } = lookup(state, 'repos/' + repo + '/pulls/' + number)
    if (target === 'view') return jsonFields(prView(item, data))
    if (target === 'diff') return (data.files[number] ?? []).map(file => `diff --git a/${file.filename} b/${file.filename}\n${file.patch}`).join('\n')
    if (target !== 'checks') unsupported()
    const checks = data.checks[number]
    if (!checks?.length) throw new Error(`no checks reported on the '${item.head.ref}' branch`)
    // gh 2.106.1 exports JSON before evaluating the non-JSON exit codes 1/8.
    return checks.map(jsonFields)
  }
  if (command !== 'api' || !target) unsupported()
  const [path, query] = target.split('?')
  if (path === 'graphql' && method === 'POST') return graphql(state, body)
  if (path === 'user/repos' && method === 'POST') {
    const full_name = state.login + '/' + body.name
    if (state.projects[full_name]) fail(422, 'Name already taken')
    const created = { id: state.nextId++, full_name, default_branch: 'main', private: body.private, description: body.description, readme: body.auto_init }
    state.repositories.push(created)
    state.projects[full_name] = { items: [], comments: {}, reviews: {}, inline: {}, files: {}, checks: {}, labels: [], assignees: [] }
    return metadata(created)
  }
  if (/^user\/starred\/[^/]+\/[^/]+$/u.test(path)) {
    const { repo } = lookup(state, 'repos/' + path.slice('user/starred/'.length))
    const stars = state.stars ??= {}
    const starred = new Set(stars[state.login])
    if (method === 'GET') {
      if (!starred.has(repo.id)) fail()
    } else if (method === 'PUT') starred.add(repo.id)
    else if (method === 'DELETE') starred.delete(repo.id)
    else unsupported()
    stars[state.login] = [...starred]
    return // 204 No Content
  }
  return method === 'GET' ? read(state, path, new URLSearchParams(query)) : write(state, path, body)
}

async function lockWrite() {
  const lock = file + '.lock'
  for (let i = 0; i < 100; i++) {
    try { await mkdir(lock); return lock } catch (error) {
      if (error.code !== 'EEXIST') throw error
      await delay(20)
    }
  }
  throw new Error('Fixture write lock unavailable')
}

async function main() {
  if (resolve(process.env.GH_CONFIG_DIR ?? '') !== config) throw new Error('Missing isolated GH_CONFIG_DIR')
  if (command === '--version') return 'gh version 2.106.1 (harbor-fixture)'
  let body
  if (args.includes('--input')) {
    if (arg('--input') !== '-') unsupported()
    let input = ''
    process.stdin.setEncoding('utf8')
    for await (const chunk of process.stdin) input += chunk
    body = JSON.parse(input)
  }
  const writing = command === 'api' && method !== 'GET' &&
    (target !== 'graphql' || body?.query?.startsWith('mutation('))
  const lock = writing ? await lockWrite() : undefined
  try {
    const state = JSON.parse(await readFile(file, 'utf8'))
    state.repositories.forEach((repo, i) => { repo.id ??= i + 1 })
    await appendFile(join(config, 'calls.jsonl'), JSON.stringify({ command, target, method, writing }) + '\n')
    const result = handle(state, body)
    if (writing) {
      const temp = file + '.' + process.pid
      await writeFile(temp, JSON.stringify(state))
      await rename(temp, file)
    }
    return result
  } finally {
    if (lock) await rmdir(lock)
  }
}

try {
  const value = await main()
  if (value !== undefined) process.stdout.write((typeof value === 'string' ? value : JSON.stringify(value)) + '\n')
} catch (error) {
  process.stderr.write(error.message + '\n')
  process.exitCode = 1
}
