/** Local repository discovery and GitHub-only pushes. Never expose a raw remote URL. */
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'
import { childEnv, isRepository } from './gh.js'

export interface WorkspaceInfo {
  repo: string | null
  host: string | null
  branch: string | null
  remote: string | null
}

export interface GitResult {
  stdout: string
  stderr: string
  code: number
}

const unsafeText = /[\p{Cc}\p{Cf}\s\\]/u
const remoteName = /^[a-zA-Z0-9_][\w.-]{0,127}$/u

/** Parse only direct remote identities. No local paths, URL rewrites or dot segments. */
export function parseRepoFromUrl(url: string): { host: string; repo: string } | null {
  const value = url.trim()
  if (!value || unsafeText.test(value)) return null
  const parts = /^(?:(?:https?|ssh|git):\/\/(?:[^@/?#]+@)?([\w.-]+)(?::\d{1,5})?\/|(?:[^@/:]+@)?([\w.-]+):)([^/?#]+\/[^/?#]+)\/?$/iu.exec(value)
  if (!parts) return null
  const host = (parts[1] ?? parts[2] ?? '').toLowerCase()
  const repo = (parts[3] ?? '').replace(/\.git$/u, '')
  if (host.length < 2 || host.includes('..') || !isRepository(repo)) return null
  return { host, repo }
}

/** Reject options, refspecs, magic revisions and visually ambiguous ref names. */
export function isBranch(branch: string): boolean {
  return branch.length > 0 && branch.length <= 255 && !unsafeText.test(branch)
    && !branch.startsWith('-') && branch !== 'HEAD' && branch !== '@'
    && !branch.includes('..') && !branch.includes('@{') && !/[~^:?*\[]/u.test(branch)
    && branch.split('/').every(part => part !== '' && !part.startsWith('.') && !part.endsWith('.') && !part.endsWith('.lock'))
}

interface GitOptions {
  signal?: AbortSignal
  timeoutMs?: number
  /** Enables only the isolated bare checkout's GitHub credential helper. */
  pushHost?: string
  objectDirectory?: string
}

function gitEnvironment(options: GitOptions): NodeJS.ProcessEnv {
  return {
    ...childEnv(options.pushHost ?? 'github.com', !!options.pushHost),
    GIT_CONFIG_NOSYSTEM: '1',
    // Git for Windows accepts /dev/null, but not Node's Win32 device path.
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_NO_REPLACE_OBJECTS: '1',
    GIT_NO_LAZY_FETCH: '1',
    ...options.pushHost ? { GIT_ALLOW_PROTOCOL: 'https' } : {},
    ...options.objectDirectory ? { GIT_OBJECT_DIRECTORY: options.objectDirectory } : {},
  }
}

/** Capture bounded output. CLI arguments are passed directly, without a shell. */
export function runGit(cwd: string, args: string[], options: GitOptions = {}): Promise<GitResult> {
  const timeout = AbortSignal.timeout(options.timeoutMs ?? 15_000)
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    // On Windows, resolve git.exe outside the untrusted checkout.
    const child = spawn('git', ['-C', cwd, ...args], {
      cwd: dirname(process.execPath),
      env: gitEnvironment(options),
      stdio: ['ignore', 'pipe', 'pipe'],
      signal,
      windowsHide: true,
    })
    let stdout = ''
    let stderr = ''
    let overflow = false
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      if (overflow) return
      if (stdout.length + chunk.length > 1_000_000) {
        overflow = true
        child.kill()
        return
      }
      stdout += chunk
    })
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-8_192)
    })
    child.on('error', reject)
    child.on('close', code => resolve(overflow
      ? { code: -1, stdout: '', stderr: 'Git output exceeded the limit.' }
      : { code: code ?? -1, stdout, stderr }))
  })
}

/** Resolve the current branch, then prefer origin, upstream, or one unambiguous repository. */
export async function readWorkspace(cwd: string, signal?: AbortSignal, host = 'github.com'): Promise<WorkspaceInfo> {
  signal?.throwIfAborted()
  const [remotes, branch] = await Promise.all([
    runGit(cwd, ['config', '--local', '--null', '--get-regexp', '^remote\\..*\\.url$'], { signal }).catch(() => null),
    runGit(cwd, ['symbolic-ref', '--quiet', '--short', 'HEAD'], { signal }).catch(() => null),
  ])
  signal?.throwIfAborted()
  const current = branch?.code === 0 ? branch.stdout.trim() : ''
  const info: WorkspaceInfo = { repo: null, host: null, remote: null, branch: isBranch(current) ? current : null }
  if (remotes?.code !== 0) return info
  // Git config -z separates key and value by LF and terminates each record with NUL.
  const matches = new Map<string, string>()
  const visited = new Set<string>()
  for (const entry of remotes.stdout.split('\0')) {
    const pair = /^remote\.([^\n]+)\.url\n(.*)$/u.exec(entry)
    const name = pair?.[1]
    if (!name || !remoteName.test(name) || visited.has(name)) continue
    visited.add(name)
    const parsed = parseRepoFromUrl(pair?.[2] ?? '')
    if (parsed?.host === host.toLowerCase()) matches.set(name, parsed.repo)
  }
  const only = new Set([...matches.values()].map(repo => repo.toLowerCase())).size === 1
  const remote = matches.has('origin') ? 'origin' : matches.has('upstream') ? 'upstream'
    : only ? matches.keys().next().value : undefined
  return remote ? { ...info, host, remote, repo: matches.get(remote)! } : info
}

export interface PushPlan {
  host: string
  repo: string
  remote: string
  branch: string
  sha: string
  lease?: string
}

export interface PushRequest {
  cwd: string
  host: string
  remote?: string
  branch?: string
  force?: boolean
  signal?: AbortSignal
}

const commitId = /^[a-f0-9]{40}$/u

/** Resolve an exact source and target for the approval card. No network calls. */
export async function preparePush(options: PushRequest): Promise<PushPlan> {
  const { cwd, host, signal } = options
  const remote = options.remote ?? 'origin'
  if (!remoteName.test(remote)) throw new Error('Specify a configured Git remote name, not a URL or option.')
  const branch = options.branch ?? (await readWorkspace(cwd, signal, host)).branch
  if (!branch) throw new Error('The workspace has a detached HEAD or no branch. Specify a branch.')
  if (!isBranch(branch)) throw new Error('Invalid branch name.')
  const urls = await runGit(cwd, ['remote', 'get-url', '--push', '--all', remote], { signal })
  // Multiple push URLs, insecure HTTP and nonstandard destinations are deliberately refused.
  const url = urls.stdout.replace(/\r?\n$/u, '')
  const target = parseRepoFromUrl(url)
  if (urls.code !== 0 || !target || target.host !== host || unsafeText.test(url)
    || !/^(?:https:\/\/(?:[^@/]+@)?[\w.-]+(?::443)?\/|ssh:\/\/(?:git@)?[\w.-]+(?::22)?\/|(?:git@)?[\w.-]+:[^/])/iu.test(url)) {
    throw new Error('The selected remote must have exactly one GitHub HTTPS or SSH push URL for the connected host.')
  }
  const resolveCommit = async (ref: string): Promise<string> => {
    const result = await runGit(cwd, ['rev-parse', '--verify', '--end-of-options', ref + '^{commit}'], { signal })
    return result.code === 0 ? result.stdout.trim() : ''
  }
  const sha = await resolveCommit('refs/heads/' + branch)
  if (!commitId.test(sha)) throw new Error('The requested local branch has no commit to push.')
  const plan: PushPlan = { ...target, remote, branch, sha }
  if (options.force) {
    const lease = await resolveCommit('refs/remotes/' + remote + '/' + branch)
    if (!commitId.test(lease)) throw new Error('Force-with-lease needs an existing remote-tracking branch. Fetch it first.')
    plan.lease = lease
  }
  return plan
}

/**
 * Push the approved commit through an isolated bare repository. The workspace's
 * hooks, URL rewrites and credential configuration must never see gh credentials.
 * This does not set a local upstream, push tags or modify the checkout.
 */
export async function pushBranch(plan: PushPlan, cwd: string, signal: AbortSignal, timeoutMs: number): Promise<void> {
  const fresh = await preparePush({ cwd, signal, host: plan.host, remote: plan.remote, branch: plan.branch, force: !!plan.lease })
  if (fresh.sha !== plan.sha || fresh.repo !== plan.repo || fresh.lease !== plan.lease) {
    throw new Error('The branch or remote changed after approval. Inspect it and ask again.')
  }
  const objects = await runGit(cwd, ['rev-parse', '--path-format=absolute', '--git-path', 'objects'], { signal })
  const objectDirectory = objects.stdout.trim()
  if (objects.code !== 0 || !isAbsolute(objectDirectory) || /[\r\n]/u.test(objectDirectory)) {
    throw new Error('Could not locate the workspace object store.')
  }
  const bare = await mkdtemp(join(tmpdir(), 'dsh-better-github-push-'))
  try {
    const init = await runGit(bare, ['init', '--bare', '--template='], { signal })
    if (init.code !== 0) throw new Error('Could not prepare an isolated Git repository.')
    const targetRef = 'refs/heads/' + plan.branch
    const result = await runGit(bare, [
      '-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential',
      '-c', 'http.followRedirects=false',
      ...process.platform === 'win32' ? ['-c', 'http.sslBackend=schannel'] : [],
      'push', '--no-follow-tags', '--recurse-submodules=no',
      ...plan.lease ? ['--force-with-lease=' + targetRef + ':' + plan.lease] : [],
      '--', 'https://' + plan.host + '/' + plan.repo + '.git', plan.sha + ':' + targetRef,
    ], { signal, timeoutMs, objectDirectory, pushHost: plan.host })
    if (result.code !== 0) {
      // Server messages and OS credential helpers can include URLs and account details.
      throw new Error('Push failed. Check GitHub access, branch protection and the remote head before retrying.')
    }
  } finally {
    await rm(bare, { recursive: true, force: true, maxRetries: 2 })
  }
}
