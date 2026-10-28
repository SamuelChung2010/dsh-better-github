/**
 * Local git inspection and authenticated push.
 *
 * Push authentication never puts the token on a command line: a short
 * `GIT_ASKPASS` helper reads it from the child environment, and every other
 * credential helper is disabled for that one invocation so the host's
 * keychain prompts cannot interfere.
 * @module dsh-github/git
 */
import { spawn } from 'node:child_process'
import { chmod, rm, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { redact } from './gh.js'

/** What the workspace checkout says about its repository. */
export interface WorkspaceInfo {
  /** `owner/repo`, when a GitHub remote could be parsed. */
  repo: string | null
  /** The remote host, when parsed. */
  host: string | null
  /** The current branch, or null in detached HEAD. */
  branch: string | null
  /** The raw `origin` URL. */
  remoteUrl: string | null
}

/** One captured git invocation. */
export interface GitResult {
  stdout: string
  stderr: string
  code: number
}

/**
 * Parse a git remote URL into host and `owner/repo`.
 * @param url - an https, ssh, or scp-style remote URL.
 * @returns the parsed identity, or null for a non-GitHub or local remote.
 */
export function parseRepoFromUrl(url: string): { host: string; repo: string } | null {
  const trimmed = url.trim()
  if (trimmed === '') return null
  const scp = /^(?:[^@/\s]+@)?([^:/\s]+):([^/\s].*)$/u.exec(trimmed)
  if (scp !== null && !trimmed.includes('://')) {
    const host = scp[1] ?? ''
    const path = (scp[2] ?? '').replace(/\.git$/u, '')
    if (/^[\w.-]+\/[\w.-]+$/u.test(path)) return { host, repo: path }
    return null
  }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return null
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:' && parsed.protocol !== 'ssh:' && parsed.protocol !== 'git:') return null
  const path = parsed.pathname.replace(/^\/+/u, '').replace(/\.git$/u, '')
  if (!/^[\w.-]+\/[\w.-]+$/u.test(path)) return null
  return { host: parsed.hostname, repo: path }
}

/**
 * Run one git command in a directory.
 * @param cwd - the working directory.
 * @param args - arguments after `git`.
 * @param options - cancellation and extra environment.
 * @returns captured output and the exit code.
 */
export function runGit(cwd: string, args: string[], options: { signal?: AbortSignal; env?: NodeJS.ProcessEnv; timeoutMs?: number } = {}): Promise<GitResult> {
  const signal = options.signal !== undefined
    ? AbortSignal.any([options.signal, AbortSignal.timeout(options.timeoutMs ?? 60_000)])
    : AbortSignal.timeout(options.timeoutMs ?? 60_000)
  return new Promise<GitResult>((resolve, reject) => {
    let child
    try {
      child = spawn('git', args, {
        cwd,
        env: { ...process.env, ...options.env, GIT_TERMINAL_PROMPT: '0' },
        signal,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })
    } catch (error) {
      reject(error instanceof Error ? error : new Error(String(error)))
      return
    }
    let stdout = ''
    let stderr = ''
    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => {
      stdout = (stdout + chunk).slice(-4_000_000)
    })
    child.stderr?.on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-64_000)
    })
    child.on('error', reject)
    child.on('close', (code) => resolve({ stdout, stderr, code: code ?? -1 }))
  })
}

/**
 * Read the repository identity and branch of a checkout.
 * @param cwd - the checkout directory.
 * @param signal - cancellation.
 * @returns what could be determined; unknown fields are null.
 */
export async function readWorkspace(cwd: string, signal?: AbortSignal): Promise<WorkspaceInfo> {
  const info: WorkspaceInfo = { repo: null, host: null, branch: null, remoteUrl: null }
  const remote = await runGit(cwd, ['remote', 'get-url', 'origin'], { signal }).catch(() => null)
  if (remote !== null && remote.code === 0) {
    const url = remote.stdout.trim()
    info.remoteUrl = url
    const parsed = parseRepoFromUrl(url)
    if (parsed !== null) {
      info.repo = parsed.repo
      info.host = parsed.host
    }
  }
  const branch = await runGit(cwd, ['rev-parse', '--abbrev-ref', 'HEAD'], { signal }).catch(() => null)
  if (branch !== null && branch.code === 0) {
    const name = branch.stdout.trim()
    info.branch = name === '' || name === 'HEAD' ? null : name
  }
  return info
}

/** Options for an authenticated push. */
export interface PushOptions {
  cwd: string
  /** Remote name; defaults to `origin`. */
  remote?: string
  /** Branch to push; defaults to the current branch. */
  branch?: string
  token: string
  force?: boolean
  setUpstream?: boolean
  signal?: AbortSignal
  timeoutMs?: number
}

/** The outcome of an authenticated push. */
export interface PushResult {
  ok: boolean
  code: number
  stdout: string
  stderr: string
  remote: string
  branch: string
}

/**
 * Write the one-shot askpass helper.
 * @returns the script path.
 */
async function writeAskpass(): Promise<string> {
  const path = join(tmpdir(), `dsh-github-askpass-${randomUUID()}.sh`)
  const script = [
    '#!/bin/sh',
    'case "$1" in',
    '  [Uu]sername*) printf \'%s\' "x-access-token" ;;',
    '  *) printf \'%s\' "$DSH_GITHUB_TOKEN" ;;',
    'esac',
    '',
  ].join('\n')
  await writeFile(path, script, { encoding: 'utf8', mode: 0o700 })
  await chmod(path, 0o700).catch(() => {})
  return path
}

/**
 * Push a branch with the resolved token.
 *
 * `--force-with-lease` is used instead of `--force` so a force push never
 * discards commits the caller has not seen.
 * @param options - checkout, remote, branch, and credential.
 * @returns the git outcome, with the token redacted.
 */
export async function pushBranch(options: PushOptions): Promise<PushResult> {
  const remote = options.remote ?? 'origin'
  const branch = options.branch ?? (await readWorkspace(options.cwd, options.signal)).branch
  if (branch === null || branch === '') {
    return { ok: false, code: -1, stdout: '', stderr: 'the checkout is in detached HEAD state; pass an explicit branch', remote, branch: '' }
  }
  const askpass = await writeAskpass()
  try {
    const args = ['-c', 'credential.helper=', 'push']
    if (options.force === true) args.push('--force-with-lease')
    if (options.setUpstream !== false) args.push('--set-upstream')
    args.push(remote, branch)
    const result = await runGit(options.cwd, args, {
      signal: options.signal,
      timeoutMs: options.timeoutMs ?? 120_000,
      env: {
        GIT_ASKPASS: askpass,
        DSH_GITHUB_TOKEN: options.token,
        GIT_TERMINAL_PROMPT: '0',
        GIT_CONFIG_NOSYSTEM: '1',
      },
    })
    return {
      ok: result.code === 0,
      code: result.code,
      stdout: redact(result.stdout, [options.token]),
      stderr: redact(result.stderr, [options.token]),
      remote,
      branch,
    }
  } finally {
    await rm(askpass, { force: true }).catch(() => {})
  }
}
