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

function page(items, params) {
  const limit = Number(params.get('per_page') ?? 30)
  const offset = (Number(params.get('page') ?? 1) - 1) * limit
  return items.slice(offset, offset + limit)
}

function metadata(repo) {
  return {
    ...repo, name: repo.full_name.split('/')[1], owner: { login: repo.full_name.split('/')[0] },
    html_url: 'https://github.com/' + repo.full_name, visibility: repo.private ? 'private' : 'public',
  }
}

function summary(item) {
  return {
    ...item, ...(item.head ? { pull_request: { merged_at: item.merged_at } } : {}),
  }
}

function prView(item, data) {
  return {
    number: item.number, title: item.title, body: item.body, state: item.merged ? 'MERGED' : item.state.toUpperCase(),
    author: item.user, createdAt: item.created_at, updatedAt: item.updated_at, url: item.html_url,
    labels: item.labels, assignees: item.assignees, isDraft: item.draft, reviewRequests: item.requested_reviewers,
    headRefName: item.head?.ref, headRefOid: item.head?.sha, baseRefName: item.base?.ref,
    reviewDecision: 'REVIEW_REQUIRED', mergeStateStatus: item.mergeable_state?.toUpperCase(),
    mergeable: item.mergeable ? 'MERGEABLE' : 'CONFLICTING', additions: item.additions,
    deletions: item.deletions, changedFiles: item.changed_files, statusCheckRollup: data.checks[item.number] ?? [],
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

function graphql(state, request) {
  if (!request.query?.startsWith('query(')) unsupported()
  const { q, limit, after, owner, name, number } = request.variables
  if (request.query.includes('search(query:')) {
    const { data, result } = issueSearch(state, q)
    const start = Number(after ?? 0)
    const nodes = result.slice(start, start + limit).map(item => ({
      ...prView(item, data), labels: { nodes: item.labels }, assignees: { nodes: item.assignees },
    }))
    const end = start + nodes.length
    return { data: { search: { nodes, issueCount: result.length, pageInfo: { hasNextPage: end < result.length, endCursor: String(end) } } } }
  }
  if (request.query.includes('reviewThreads(')) {
    const notes = state.projects[owner + '/' + name]?.inline[number] ?? []
    const pageInfo = { hasNextPage: false }
    const nodes = notes.map(note => ({
      id: 'thread-' + note.id, path: note.path, line: note.line, isResolved: false, isOutdated: false,
      comments: { nodes: [{ author: note.user, body: note.body }], pageInfo },
    }))
    return { data: { repository: { pullRequest: { reviewThreads: { nodes, pageInfo } } } } }
  }
  unsupported()
}

function read(state, path, params) {
  if (path === 'user') return { login: state.login, name: 'Lin', html_url: 'https://github.com/' + state.login, public_repos: 2 }
  if (path === 'user/orgs') return [{ login: 'octo-lab' }]
  if (path === 'user/repos') return page(state.repositories.map(metadata), params)
  if (path === 'rate_limit') return { rate: { remaining: 4970, reset: Math.floor(Date.now() / 1000) + 600 } }
  if (path.startsWith('search/')) {
    const q = params.get('q') ?? ''
    let hits
    if (path === 'search/issues') {
      hits = issueSearch(state, q, params.get('sort') ?? 'updated', params.get('order') ?? 'desc').result.map(summary)
    } else if (path === 'search/repositories') {
      const text = (q.match(/"([^"]+)"/u)?.[1] ?? q.replace(/(?:in|user|fork):\S+/gu, '').trim()).toLowerCase()
      hits = state.repositories.filter(repo => repo.full_name.toLowerCase().includes(text)).map(metadata)
    } else unsupported()
    return { total_count: hits.length, incomplete_results: false, items: page(hits, params) }
  }
  const { repo, data, section, item, suffix } = lookup(state, path)
  if (!section) return metadata(repo)
  if (section === 'labels') return page(data.labels.map(name => ({ name })), params)
  if (section === 'assignees') return page(data.assignees.map(login => ({ login })), params)
  if (!item) fail()
  if (!suffix) return section === 'issues' ? summary(item) : item
  const field = section === 'pulls' && suffix === 'comments' ? 'inline' : suffix
  if (!['comments', 'reviews', 'files', 'inline'].includes(field)) unsupported()
  return page(data[field][item.number] ?? [], params)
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
  if (!['issues', 'pulls'].includes(section)) unsupported()
  const actor = { login: state.login }
  const limited = state.mode === 'limited'
  if (!item && method === 'POST' && !suffix) {
    if (!body.title || (section === 'pulls' && (!body.head || !body.base))) fail(422, 'Validation Failed')
    const number = state.nextNumber++
    const created = {
      number, title: '', body: '', state: 'open', user: actor, comments: 0, labels: [], assignees: [],
      created_at: now, updated_at: now, repository_url: 'https://api.github.com/repos/' + repo.full_name,
      html_url: `https://github.com/${repo.full_name}/${section === 'issues' ? 'issues' : 'pull'}/${number}`,
    }
    fields(created, body, limited)
    if (section === 'pulls') Object.assign(created, {
      head: { ref: body.head.split(':').at(-1), label: body.head, sha: 'f'.repeat(40) },
      base: { ref: body.base, repo: { full_name: repo.full_name } }, draft: !!body.draft, requested_reviewers: [],
      mergeable: true, mergeable_state: 'clean', changed_files: 0, additions: 0, deletions: 0, merged: false, merged_at: null,
    })
    data.items.push(created)
    return created
  }
  if (!item) fail()
  item.updated_at = now
  if (!suffix && method === 'PATCH') {
    fields(item, body, limited)
    if (body.base && item.base) item.base.ref = body.base
    return item
  }
  if (method === 'POST' && ['comments', 'reviews'].includes(suffix)) {
    const note = { id: state.nextId++, user: actor, body: body.body ?? '', created_at: now }
    note.html_url = item.html_url + '#issuecomment-' + note.id
    if (suffix === 'reviews') {
      if (body.commit_id && item.head?.sha !== body.commit_id) fail(422, 'Review commit changed')
      note.state = { APPROVE: 'APPROVED', COMMENT: 'COMMENTED', REQUEST_CHANGES: 'CHANGES_REQUESTED' }[body.event]
      note.submitted_at = now
      for (const comment of body.comments ?? []) {
        ;(data.inline[item.number] ??= []).push({ id: state.nextId++, user: actor, ...comment, created_at: now })
      }
    } else item.comments++
    const list = data[suffix][item.number] ??= []
    list.push(note)
    return note
  }
  if (suffix === 'merge' && section === 'pulls' && method === 'PUT') {
    if (body.sha !== item.head.sha) fail(409, 'Head changed')
    if (item.state !== 'open' || item.draft || item.mergeable_state === 'blocked') fail(405, 'Pull request is not mergeable')
    Object.assign(item, { state: 'closed', merged: true, merged_at: now })
    return { merged: true, sha: item.head.sha, message: 'Pull Request successfully merged' }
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
  if (command === 'auth' && target === 'status' && args.includes('--json') && !args.includes('--show-token')) {
    if (state.mode === 'signed-out') return { hosts: {} }
    const entry = { host, login: state.login, state: 'success', active: true, scopes: 'repo, read:org', tokenSource: 'keyring' }
    if (state.mode === 'network') Object.assign(entry, { state: 'error', error: 'dial tcp: no such host' })
    return { hosts: { [host]: [entry, { ...entry, active: false, login: state.login === 'lin' ? 'mira' : 'lin' }] } }
  }
  if (state.mode === 'signed-out') fail(401, 'Bad credentials')
  if (state.mode === 'network') throw new Error('network unavailable')
  if (state.mode === 'forbidden') fail(403, 'Resource not accessible')
  if (command === 'pr') {
    const repo = (arg('--repo') ?? arg('-R') ?? '').split('/').slice(-2).join('/')
    const { item, data } = lookup(state, 'repos/' + repo + '/pulls/' + number)
    if (target === 'view') return prView(item, data)
    if (target === 'diff') return (data.files[number] ?? []).map(file => `diff --git a/${file.filename} b/${file.filename}\n${file.patch}`).join('\n')
    if (target !== 'checks') unsupported()
    const checks = data.checks[number]
    if (!checks?.length) throw new Error(`no checks reported on the '${item.head.ref}' branch`)
    if (checks.some(check => check.bucket === 'fail')) process.exitCode = 1
    else if (checks.some(check => check.bucket === 'pending')) process.exitCode = 8
    return checks
  }
  if (command !== 'api' || !target) unsupported()
  const [path, query] = target.split('?')
  if (path === 'graphql' && method === 'POST') return graphql(state, body)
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
  const writing = command === 'api' && method !== 'GET' && target !== 'graphql'
  let body
  if (args.includes('--input')) {
    if (arg('--input') !== '-') unsupported()
    let input = ''
    process.stdin.setEncoding('utf8')
    for await (const chunk of process.stdin) input += chunk
    body = JSON.parse(input)
  }
  const lock = writing ? await lockWrite() : undefined
  try {
    const state = JSON.parse(await readFile(file, 'utf8'))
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
  process.stdout.write((typeof value === 'string' ? value : JSON.stringify(value)) + '\n')
} catch (error) {
  process.stderr.write(error.message + '\n')
  process.exitCode = 1
}
