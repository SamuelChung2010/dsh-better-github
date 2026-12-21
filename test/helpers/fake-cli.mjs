/** Install a local, network-free gh executable for an isolated DSH profile. */
import { execFile } from 'node:child_process'
import { access, chmod, copyFile, mkdir, mkdtemp, readFile, realpath, rename, writeFile } from 'node:fs/promises'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { harbor } from '../fixtures/harbor.mjs'

const execute = promisify(execFile)
const fixtures = fileURLToPath(new URL('../fixtures/', import.meta.url))

async function install(bin) {
  const script = join(bin, 'fake-gh.mjs')
  await copyFile(join(fixtures, 'fake-gh.mjs'), script)
  if (process.platform !== 'win32') {
    const cli = join(bin, 'gh')
    await writeFile(cli, "#!/usr/bin/env node\nimport('./fake-gh.mjs')\n")
    await chmod(cli, 0o755)
    return cli
  }
  const compiler = name => join(process.env.SystemRoot ?? process.env.WINDIR ?? 'C:\\Windows', 'Microsoft.NET', name, 'v4.0.30319', 'csc.exe')
  let csc = compiler('Framework64')
  try { await access(csc) } catch { csc = compiler('Framework') }
  const cli = join(bin, 'gh.exe')
  await writeFile(join(bin, 'node-path'), process.execPath)
  await execute(csc, ['/nologo', '/target:exe', '/optimize+', '/out:' + cli, join(fixtures, 'fake-gh.cs')], {
    cwd: bin, windowsHide: true, env: { ...process.env, TMP: bin, TEMP: bin },
  })
  return cli
}

/**
 * The caller owns dir and its lifetime. No global config is touched. Pass
 * fake.env() to the isolated host, or fake.env(process.env, true) to give an
 * isolated CLI test a PATH that only contains the fixture and Node.
 */
export async function createFakeGh(dir) {
  const base = resolve(dir)
  await mkdir(base, { recursive: true })
  // On macOS /tmp and /var can be symlinks. Match Node's resolved module path.
  const root = await mkdtemp(join(await realpath(base), 'fake-gh-'))
  const bin = join(root, 'bin')
  const config = join(root, 'config')
  await Promise.all([mkdir(bin), mkdir(config)])
  const executable = await install(bin)
  const statePath = join(config, 'harbor.json')
  const callsPath = join(config, 'calls.jsonl')
  const read = async () => JSON.parse(await readFile(statePath, 'utf8'))
  const calls = async () => (await readFile(callsPath, 'utf8')).split('\n').filter(Boolean).map(line => JSON.parse(line))
  const reset = async (mode = 'normal') => {
    const state = harbor(mode)
    const tmp = statePath + '.new'
    await writeFile(tmp, JSON.stringify(state))
    await rename(tmp, statePath)
    await writeFile(callsPath, '')
  }
  const env = (source = process.env, strict = false) => {
    const target = {}
    let search = ''
    for (const key of Object.keys(source)) {
      if (key.toUpperCase() === 'PATH') search = source[key] ?? ''
      else if (!/^(?:GH_|GITHUB_|DSH_TEST_GH_ARGS)/iu.test(key)) target[key] = source[key]
    }
    target.PATH = [bin, dirname(process.execPath), strict ? '' : search].filter(Boolean).join(delimiter)
    target.GH_CONFIG_DIR = config
    return target
  }
  await reset()
  // Verify the absolute executable, never an existing gh on PATH.
  const version = await execute(executable, ['--version'], { env: env(process.env, true), windowsHide: true, timeout: 15_000 })
  if (!version.stdout.includes('harbor-fixture')) throw new Error('The local GitHub CLI fixture did not start.')
  return { bin, config, executable, reset, read, calls, env }
}
