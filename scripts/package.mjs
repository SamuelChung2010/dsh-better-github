/** npm supplies the exact CLI entrypoint on Windows, macOS and Linux. Never invoke a shell. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = await realpath(fileURLToPath(new URL('../', import.meta.url)))
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const npm = process.env.npm_execpath
assert.ok(npm, 'Run npm run pack:local from the project root.')
assert.equal(pkg.name, 'dsh-better-github')
assert.match(pkg.version, /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/u)
assert.equal(Object.keys(pkg.dependencies ?? {}).length, 0)
const dest = join(root, 'artifacts')
await mkdir(dest, { recursive: true })
assert.equal(await realpath(dest), dest, 'Refusing to pack into a redirected directory.')

const expected = new Set([
  'package.json', 'README.md', 'LICENSE', 'THIRD_PARTY_NOTICES.md',
  'docs/DETAIL.md', 'docs/DETAIL.zh.md', 'lib/client.js',
  'cordis.patch.yml', 'icon.svg', 'locale/en.json', 'locale/zh.json',
])
for (const entry of await readdir(join(root, 'src'), { recursive: true })) {
  if (!entry.endsWith('.ts') || entry.endsWith('.d.ts')) continue
  const file = 'dist/' + entry.replaceAll('\\', '/').slice(0, -3)
  for (const ext of ['.js', '.js.map', '.d.ts']) expected.add(file + ext)
}

const filename = pkg.name + '-' + pkg.version + '.tgz'
function pack(dryRun) {
  const args = [npm, 'pack', '--ignore-scripts', '--json', '--pack-destination', dest]
  if (dryRun) args.push('--dry-run')
  const [result] = JSON.parse(execFileSync(process.execPath, args, { cwd: root, windowsHide: true, encoding: 'utf8' }))
  assert.equal(result.filename, filename)
  const actual = result.files.map(file => file.path.replaceAll('\\', '/'))
  assert.deepEqual(actual.sort(), [...expected].sort(), 'Unexpected or stale package contents. Inspect the build tree.')
  return result
}

pack(true)
const result = pack(false)
const archive = await readFile(join(dest, filename))
assert.equal(result.size, archive.length)
const digest = createHash('sha256').update(archive).digest('hex')
await writeFile(join(dest, filename + '.sha256'), digest + '  ' + filename + '\n')
console.log('artifacts/' + filename, result.files.length + ' files', archive.length + ' bytes')
console.log('SHA-256', digest)
