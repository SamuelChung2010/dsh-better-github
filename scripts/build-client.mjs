#!/usr/bin/env node
/**
 * Validate the hand-written browser bundle.
 *
 * The host executes `lib/client.js` as a classic script, so a stray `export`
 * or a missing `__ModuleLoader__.load` wrapper would fail at page load rather
 * than at build time. This script checks both and confirms the package id the
 * bundle registers matches `package.json`.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const file = join(root, 'lib', 'client.js')
const text = readFileSync(file, 'utf8')

const failures = []
if (!text.includes('window.__ModuleLoader__.load(')) failures.push('client.js does not call window.__ModuleLoader__.load()')
if (/^\s*export\s/m.test(text)) failures.push('client.js contains a top-level `export` (the bundle must be a classic script)')
if (!text.includes(`id: '${pkg.name}'`)) failures.push(`client.js does not register the package id "${pkg.name}"`)
if (!text.includes('inject: [')) failures.push('client.js does not declare its client services')

// Syntax-check without executing the module loader.
try {
  new Function(text) // eslint-disable-line no-new-func
} catch (error) {
  failures.push(`client.js is not valid JavaScript: ${error.message}`)
}

if (failures.length > 0) {
  console.error(failures.join('\n'))
  process.exit(1)
}
console.log(`client bundle ok: ${pkg.name} (${text.length} bytes)`)
