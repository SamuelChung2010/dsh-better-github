import childProcess from 'node:child_process'
import { EventEmitter } from 'node:events'
import { syncBuiltinESMExports } from 'node:module'
import { PassThrough } from 'node:stream'

/** Give isolated CLI tests a minimal environment with no real user credentials. */
export function isolateGhEnv(t) {
  const original = process.env
  process.env = Object.fromEntries(Object.keys(original)
    .filter(key => /^(?:path|pathext|systemroot|windir|temp|tmp|tmpdir)$/iu.test(key))
    .map(key => [key, original[key]]))
  t.after(() => { process.env = original })
}

/**
 * Intercept just the gh executable, including ESM named imports. Each test file
 * runs in its own Node process. Use this with serial tests in that file.
 */
export function mockGh(t, handler) {
  const calls = []
  const spawn = childProcess.spawn
  const mock = t.mock.method(childProcess, 'spawn', (file, args, options) => {
    if (file !== 'gh') return spawn(file, args, options)
    const call = { args, input: '', options, killed: false }
    calls.push(call)
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      exitCode: null,
      kill() {
        call.killed = true
        finish(null)
        return true
      },
    })
    let closed = false
    function finish(code) {
      if (closed) return
      closed = true
      child.exitCode = code
      child.stdout.end()
      child.stderr.end()
      queueMicrotask(() => child.emit('close', code))
    }
    child.stdin.setEncoding('utf8')
    child.stdin.on('data', chunk => { call.input += chunk })
    child.stdin.on('end', async () => {
      try {
        if (closed) return
        const result = await handler(args, call.input, options)
        if (closed) return
        if (result.stdout) child.stdout.write(result.stdout)
        if (!closed && result.stderr) child.stderr.write(result.stderr)
        finish(result.code ?? 0)
      } catch (error) {
        if (closed) return
        child.emit('error', error)
        finish(null)
      }
    })
    return child
  })
  syncBuiltinESMExports()
  t.after(() => {
    mock.mock.restore()
    syncBuiltinESMExports()
  })
  return calls
}

/** Fixture following gh auth status --json hosts. */
export function signedIn(login = 'octocat', host = 'github.com') {
  const entry = { host, login, active: true, state: 'success', scopes: 'repo, read:org', tokenSource: 'keyring' }
  return { stdout: JSON.stringify({ hosts: { [host]: [entry] } }) }
}
