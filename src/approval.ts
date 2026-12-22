/** Native DSH write policy and preflight. Reads pass through the host policy unchanged. */
import { isUtf8 } from 'node:buffer'
import { createHash } from 'node:crypto'
import type { ResolvedConfig } from './config.js'
import { GhError, redact } from './gh.js'
import { InvalidWrite, prepareWrite } from './tools/prepare.js'
import { cap, invalidArguments, withLifetime, type ToolRuntime } from './tools/shared.js'
import type { ToolDefinitionLike, ToolExecutionLike } from './types.js'

const ACTIONS = new Map([
  ['bgh_pr_create', 'pr.create'], ['bgh_pr_update', 'pr.update'], ['bgh_pr_review', 'pr.review'],
  ['bgh_pr_comment', 'pr.comment'], ['bgh_pr_merge', 'pr.merge'],
  ['bgh_issue_create', 'issue.create'], ['bgh_issue_update', 'issue.update'],
  ['bgh_push_files', 'push.files'], ['bgh_git_push', 'push.git'], ['bgh_workflow', 'workflow'],
])

export const WRITE_TOOLS = new Set(ACTIONS.keys())
export const MIXED_TOOLS = new Set(['bgh_workflow'])
const WORKFLOW_READ_ACTIONS = new Set(['list-workflows', 'list-runs', 'view-run', 'logs'])

type Args = Record<string, unknown>
type Locale = 'en' | 'zh'

export function isMutatingCall(tool: string, args: Args): boolean {
  if (tool === 'bgh_workflow') return args?.action !== undefined &&
    (typeof args.action !== 'string' || !WORKFLOW_READ_ACTIONS.has(args.action))
  return ACTIONS.has(tool)
}

export function actionAllowed(config: ResolvedConfig, action: string): boolean {
  return !config.readOnly && (config.allowedActions.includes('*') || config.allowedActions.includes(action))
}

export function writeDenied(config: ResolvedConfig, tool: string): string | undefined {
  if (config.readOnly) return 'GitHub is read-only.'
  const action = ACTIONS.get(tool)
  if (!action || !actionAllowed(config, action)) return 'GitHub action "' + (action ?? tool) + '" is not in allowedActions.'
  return undefined
}

const VERBS: Record<string, [string, string]> = {
  bgh_pr_create: ['Create pull request', '创建 PR'],
  bgh_pr_update: ['Update pull request', '更新 PR'],
  bgh_pr_review: ['Review pull request', '评审 PR'],
  bgh_pr_comment: ['Comment on pull request', '评论 PR'],
  bgh_pr_merge: ['Merge pull request', '合并 PR'],
  bgh_issue_create: ['Create issue', '创建 Issue'],
  bgh_issue_update: ['Update issue', '更新 Issue'],
  bgh_push_files: ['Commit files', '提交文件'],
  bgh_git_push: ['Push commit', '推送提交'],
  bgh_workflow: ['Run GitHub Actions', '运行 GitHub Actions'],
}

const fields = {
  state: '状态', draft: '草稿', action: '操作', title: '标题', body: '正文', comment: '评论',
  labels: '添加标签', addLabels: '添加标签', removeLabels: '移除标签', assignees: '设置负责人', reviewers: '请求评审',
  threadId: '评审对话', runId: '运行 ID', failedOnly: '仅失败任务', workflow: '工作流', ref: '引用', message: '提交说明',
}

function preview(value: unknown): string {
  const content = JSON.stringify(value).replace(/[\p{Cc}\p{Cf}]/gu, ' ')
  return cap(redact(content), 900)
}

const MAX_PREVIEW = 5_000

/** Show the entire path, exact decoded size and a short fingerprint even for binary changes. */
function filePreview(file: Args, zh: boolean): string {
  const path = JSON.stringify(file.path)
  if (file.delete === true) return (zh ? '删除 ' : 'delete ') + path
  const encoding = file.encoding === 'base64' ? 'base64' : 'utf-8'
  const bytes = Buffer.from(String(file.content ?? ''), encoding)
  const digest = createHash('sha256').update(bytes).digest('hex').slice(0, 16)
  const excerpt = isUtf8(bytes) && !bytes.includes(0)
    ? preview(cap(redact(bytes.toString('utf8')), 120))
    : (zh ? '二进制前缀 ' : 'hex prefix ') + bytes.subarray(0, 16).toString('hex')
  return (zh ? '写入 ' : 'write ') + path + ' (' + encoding + ', ' + bytes.length + ' B, SHA-256 ' + digest + ') ' + excerpt
}

/** Keep the action, identity, target, branch and risky flags before any untrusted text. */
export function approvalReason(tool: string, args: Args, locale: Locale = 'en'): string {
  const zh = locale === 'zh'
  const verb = VERBS[tool]?.[zh ? 1 : 0] ?? tool
  const target = String(args.repo) + (args.number ? '#' + String(args.number) : '')
  const parts = [verb + ' · ' + target]
  const highImpact = tool === 'bgh_pr_merge' || tool === 'bgh_workflow' || tool === 'bgh_git_push'
    || tool === 'bgh_push_files' || (tool === 'bgh_pr_review' && args.action === 'approve')
  if (highImpact) parts.unshift(zh ? '高风险操作' : 'High impact')
  if (args.force === true) parts.push('--force-with-lease ' + String(args.lease))
  if (args.branch) parts.push((args.remote ? String(args.remote) + '/' : '') + String(args.branch))
  if (args.createBranch) parts.push((zh ? '新建分支，基于 ' : 'new branch from ') + String(args.baseBranch))
  if (args.sha || args.previousHead || args.headSha) parts.push(String(args.sha ?? args.previousHead ?? args.headSha))
  if (args.headRepo && args.headRepo !== args.repo) parts.push((zh ? '来源仓库 ' : 'source ') + String(args.headRepo))
  if (args.head) parts.push(String(args.head) + ' → ' + String(args.base))
  else if (args.base) parts.push((zh ? '目标分支 ' : 'base ') + String(args.base))
  if (tool === 'bgh_pr_merge') {
    parts.push(String(args.method ?? 'squash'))
    parts.push((zh ? '合并状态 ' : 'merge status ') + String(args.mergeStatus ?? 'unknown'))
    if (args.mergeStatus === 'unstable') parts.push(zh ? '部分检查尚未通过' : 'Some checks have not passed.')
    parts.push(zh ? '未请求删除源分支，仓库设置仍可能自动删除' : 'No branch deletion requested. Repository settings may auto-delete the source branch.')
  }
  if (Array.isArray(args.files)) {
    const files = [...args.files] as Args[]
    const deletions = files.filter(file => file.delete === true).length
    parts.push(zh ? files.length + ' 个文件，删除 ' + deletions + ' 个' : files.length + ' files, ' + deletions + ' deleted')
    // Put every deletion before upserts so it is visible even in a clipped card.
    files.sort((a, b) => Number(b.delete === true) - Number(a.delete === true))
    for (const file of files) parts.push(filePreview(file, zh))
  }
  for (const [key, label] of Object.entries(fields)) {
    if (args[key] !== undefined) parts.push((zh ? label : key) + ' ' + preview(args[key]))
  }
  if (Array.isArray(args.comments)) {
    parts.push(String(args.comments.length) + (zh ? ' 条行内评论' : ' inline comments'))
    for (const note of args.comments as Args[]) {
      const range = note.startLine && note.startLine !== note.line ? String(note.startLine) + '-' + String(note.line) : String(note.line)
      parts.push(JSON.stringify(note.path) + ':' + range + ' ' + String(note.side ?? 'RIGHT') + ' ' + preview(note.body))
    }
  }
  return redact(parts.join(' · '))
}

interface Execution extends ToolExecutionLike {
  name: string
  arguments: Args
}

type Decision =
  | { kind: 'allow' }
  | { kind: 'deny'; reason: string }
  | { kind: 'cancel' }
  | { kind: 'ask'; reason: string; displayReason?: Record<Locale, string> }

type Host = { on(event: string, listener: (exec: Execution, next: () => Promise<Decision>) => Promise<Decision>): () => void }

interface PreparedWrite {
  args: Args
  target: Args
  name: string
  login: string
  runtime: ToolRuntime
  lifecycle: AbortSignal
}

/**
 * DSH 0.3.0-rc.4 prepares and dispatches the very same execution and frozen JSON.
 * The host only dispatches an ask after allowed-once. A denied/cancelled execution
 * can be collected without an explicit callback or a pending-requests timer.
 */
const pending = new WeakMap<ToolExecutionLike, PreparedWrite>()

export function takePreparedWrite(runtime: ToolRuntime, exec: ToolExecutionLike, name: string, args: Args): PreparedWrite | undefined {
  const request = pending.get(exec)
  pending.delete(exec)
  if (!request || request.runtime !== runtime || request.args !== args || request.name !== name || request.lifecycle.aborted) return undefined
  return request
}

export function registerApprovalGate(ctx: Host, runtime: ToolRuntime, tools: ToolDefinitionLike[]): () => void {
  const definitions = new Map(tools.map(tool => [tool.name, tool]))
  const lifecycle = new AbortController()
  const unsubscribe = ctx.on('tools/pre-execute', async (exec, next) => {
    if (!definitions.has(exec.name) || !isMutatingCall(exec.name, exec.arguments)) return next()
    const denial = writeDenied(runtime.config, exec.name)
    if (denial) return { kind: 'deny', reason: denial }
    const malformed = invalidArguments(definitions.get(exec.name)!.parameters, exec.arguments)
    if (malformed) return { kind: 'deny', reason: malformed }
    if (!exec.agent) return { kind: 'deny', reason: 'GitHub writes require an active session and approval.' }
    // Respect every downstream refusal. A permissive policy cannot waive our ask.
    const policy = await next()
    if (policy.kind === 'cancel' || policy.kind === 'deny') return policy
    try {
      const call = withLifetime(runtime, exec)
      const status = await runtime.store.status(call.signal, true)
      if (!status.login) return { kind: 'deny', reason: 'Connect GitHub before requesting a change.' }
      const target = structuredClone(await prepareWrite(runtime, call, exec.name, exec.arguments, status.login))
      if (call.signal.aborted || lifecycle.signal.aborted) return { kind: 'cancel' }
      const identity = '@' + status.login + ' · ' + runtime.config.host + ' · '
      const en = identity + approvalReason(exec.name, target)
      const zh = identity + approvalReason(exec.name, target, 'zh')
      if (Math.max(en.length, zh.length) > MAX_PREVIEW) {
        return { kind: 'deny', reason: 'The full approval preview is too long. Split the changes into smaller requests.' }
      }
      pending.set(exec, { args: exec.arguments, target, name: exec.name, login: status.login, runtime, lifecycle: lifecycle.signal })
      return { kind: 'ask', reason: en, displayReason: { en, zh } }
    } catch (error) {
      if (exec.signal.aborted || runtime.lifetime?.aborted || lifecycle.signal.aborted) return { kind: 'cancel' }
      const detail = error instanceof InvalidWrite || error instanceof GhError ? error.message : 'Could not verify the write target.'
      return { kind: 'deny', reason: 'GitHub · ' + cap(redact(detail), 500) }
    }
  })
  return () => {
    lifecycle.abort()
    unsubscribe()
  }
}
