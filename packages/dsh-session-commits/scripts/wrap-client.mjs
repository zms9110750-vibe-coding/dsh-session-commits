/**
 * Wrap the bundled browser half in the harness module-table registration.
 *
 * Input:  lib/client.bundle.cjs — the CommonJS bundle of src/client/client-entry.ts,
 *         with react and @deepseek-ai/* left external.
 * Output: lib/client.js — `window.__ModuleLoader__.load({ id, factory })`, whose
 *         factory body is that bundle. Inside it, `require('react')` and friends
 *         resolve through the factory's `require` (the module table), which is
 *         exactly the contract the shell expects.
 *
 * The `id` must equal the package name: it is the bootstrap graph row key.
 */
import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const PACKAGE_ID = 'dsh-session-commits'
const root = process.cwd()
const source = join(root, 'lib', 'client.bundle.cjs')
const target = join(root, 'lib', 'client.js')

const bundle = await readFile(source, 'utf8')
const wrapped = [
  `window.__ModuleLoader__.load({`,
  `  id: ${JSON.stringify(PACKAGE_ID)},`,
  `  factory(require) {`,
  `    const module = { exports: {} };`,
  `    const exports = module.exports;`,
  bundle.replace(/\n?$/, '\n'),
  `    return module.exports;`,
  `  },`,
  `});`,
  ``,
].join('\n')

await writeFile(target, wrapped, 'utf8')
await rm(source, { force: true })
console.log(`wrapped ${target}`)
