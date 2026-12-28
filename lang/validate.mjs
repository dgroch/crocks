// Run from any directory with Node.js 24. All generated fixtures are disposable.
import { cli } from './compiler/cli.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('.', import.meta.url))
const tests = ['checker', 'compiler', 'verify', 'project', 'stdlib', 'editor', 'agent'].flatMap(dir =>
  readdirSync(join(root, dir)).filter(name => name.endsWith('.test.mjs')).sort().map(name => join(dir, name)))
execFileSync(process.execPath, ['--test', '--test-isolation=none', ...tests], { cwd: root, stdio: 'inherit' })

const dir = mkdtempSync(join(tmpdir(), 'crk-release-'))
function fixtures(doc, language, count) {
  const source = readFileSync(join(root, doc), 'utf8')
  const blocks = [...source.matchAll(new RegExp('^~~~' + language + '\\n([\\s\\S]*?)^~~~$', 'gm'))]
  assert.equal(blocks.length, count, doc)
  return blocks.map(([, code], i) => {
    const name = /^module (\w+)/m.exec(code)?.[1] ?? language + i
    const file = join(dir, name + '.crk')
    writeFileSync(file, code, { flag: 'wx' })
    return file
  })
}

async function crk(...args) {
  const lines = []
  const status = await cli(args, { log: line => lines.push(line), error: console.error })
  assert.equal(status, 0, args.join(' ') + '\n' + lines.join('\n').slice(0, 1000))
  return lines.join('\n')
}

async function verify(file, ...args) {
  const report = JSON.parse(await crk('verify', file, '--fresh', '--json', ...args))
  assert.equal(report.ok, true, file)
  assert.ok(report.checks.some(check => !check.builtin), 'No project checks in ' + file)
}

try {
  const samples = fixtures('SAMPLES.md', 'elixir', 10)
  const guide = fixtures('SKILL.md', 'crk', 6)
  writeFileSync(join(dir, 'stripe.js'), `export async function create_charge(amount, signal) {
    if (amount !== 12n || !(signal instanceof AbortSignal)) throw Error('Unexpected adapter arguments')
    return { tag: 'Charged', args: ['c1'] }
  }`)
  for (const [i, file] of samples.entries()) {
    await crk('roundtrip', file)
    if (i === 0) assert.equal((await crk('run', file)).trim(), '42')
    else if (i === 6) await verify(file, '--integration')
    else await verify(file, '--all')
    console.log('Passed Sample', i)
  }
  await verify(join(root, 'examples/stock.crk'), '--all')
  console.log('Passed stock contracts')
  await verify(join(root,'examples/wire/Order.crk'),'--all')
  console.log('Passed wire JSON example')
  for (const [i, file] of guide.entries()) {
    await crk('roundtrip', file)
    await verify(file, '--cases', '20', '--draws', '300')
    console.log('Passed guide example', i + 1)
  }
} finally {
  rmSync(dir, { recursive: true, force: true })
}

const options = process.env.CRK_TSC ? ['--tsc',process.env.CRK_TSC] : []
execFileSync(process.execPath,[join(root,'evaluate.mjs'),...options],{stdio:'inherit'})
