import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync,readFileSync,rmSync,writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { cli } from '../compiler/cli.mjs'

const shopping = fileURLToPath(new URL('../examples/shop/Shopping.crk',import.meta.url))
async function json(...args) {
  const lines = []
  const status = await cli([...args,'--json'],{log:s=>lines.push(s),error:assert.fail})
  assert.equal(lines.length,1)
  const result = JSON.parse(lines[0])
  assert.equal(result.status,status)
  return result
}
function fixture(t,source) {
  const dir = mkdtempSync(join(tmpdir(),'crk-query-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const path = join(dir,'Shopping.crk')
  writeFileSync(path,source)
  return path
}
test('typed hole finds cost with the right location and cannot be built',async t=>{
  const file = fixture(t,readFileSync(shopping,'utf8').replace('map(cost)','map(?calculate)'))
  const [hole] = (await json('hole','calculate',file)).holes
  assert.equal(hole.expected,'(Item) -> Int')
  assert.equal(hole.suggestions[0].insert,'cost')
  assert.equal(hole.suggestions[0].location.line,15)
  assert.match((await json('build',file)).diagnostics[0].message,/unfilled hole/)
})
test('show, why and search follow references through the shopping pipeline',async ()=>{
  const [cost] = (await json('show','cost',shopping)).definitions
  assert.deepEqual(cost.callers,['Shopping.total'])
  assert.ok(cost.checks.includes('Shopping.totals include quantity'))
  const [check] = (await json('why','totals include quantity',shopping)).checks
  assert.ok(check.dependencies.includes('Shopping.cost'))
  const [match] = (await json('search','Item -> Int',shopping)).matches
  assert.equal(match.name,'Shopping.cost')
})
test('structured command results include locations, expected types and effects',async t=>{
  const file = fixture(t,'main : () -> Int\nmain() = true')
  const [d] = (await json('check',file)).diagnostics
  assert.equal(d.line,2)
  assert.equal(d.expected,'Int')
  assert.equal(d.actual,'Bool')
  writeFileSync(file,'main : () -> Int\nmain() = Clock.now()')
  assert.equal((await json('check',file)).diagnostics[0].code,'MISSING_EFFECT')
  writeFileSync(file,'main : () -> Int\nmain() = 42')
  assert.equal((await json('run',file)).result,'42')
})
