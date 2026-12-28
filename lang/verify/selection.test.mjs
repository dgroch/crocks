import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { cli } from '../compiler/cli.mjs'
import { changed } from './selection.mjs'

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(),'crk-selection-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const write = (name,source) => {
    const file = join(dir,name)
    writeFileSync(file,source)
    return file
  }
  const cache = join(dir,'.crk-cache')
  return {dir,write,cache}
}
async function run(...args) {
  const output = []
  const status = await cli(['verify',...args,'--cases','6','--json'],{log:x=>output.push(x),error:assert.fail})
  assert.equal(output.length,1)
  const result = JSON.parse(output[0])
  assert.equal(result.status,status)
  return result
}
const local = {skip:!!process.env.CI}
const example = `module Main export (main)
import Cost
main : () -> Int
main() = Cost.price(1)
test "via indirect" do expect if true then true else main() == 2 end
test "callback" do expect map([0], Cost.price) == [1] end
test "unrelated" do expect 2 + 2 == 4 end`

test('changed selects imported code, closures and untaken branches and never presents skips as passes',local,async t=>{
  const {dir,write,cache} = fixture(t)
  const cost = n=>write('Cost.crk','module Cost export (price)\nprice : Int -> Int\nprice(x) = x + '+n)
  cost(1)
  write('Main.crk',example)
  const verify = async()=>run(dir,'--changed')
  const first = (await verify()).results[0]
  assert.equal(first.selection.mode,'initial')
  assert.ok(first.selection.executed > 100)
  assert.equal(first.selection.executed,first.checks.length)
  const index = join(cache,readdirSync(cache)[0])
  assert.doesNotMatch(readFileSync(index,'utf8'),/Passed|Sampled|Exhaustive/)
  write('Main.crk',example+'\n# just a comment')
  const warm = (await verify()).results[0]
  assert.equal(warm.selection.baseline,first.revision)
  assert.equal(warm.selection.skipped.length,first.checks.length)
  assert.deepEqual(warm.checks,[])
  assert.equal(warm.ok,true)
  const saved = readFileSync(index,'utf8')
  cost(2)
  const edit = await verify()
  assert.equal(edit.ok,false)
  assert.deepEqual(edit.results[0].checks.map(c=>c.name),['via indirect','callback'])
  assert.equal(edit.results[0].checks[1].status,'Failed')
  assert.equal(readFileSync(index,'utf8'),saved)
  assert.equal((await verify()).ok,false)
  cost(1)
  write('Main.crk',example.replace('2 + 2','true + 2'))
  const invalid = await verify()
  assert.equal(invalid.ok,false)
  assert.ok(invalid.diagnostics.length)
})

test('budgets, settings, damaged selection files, quarantine, explicit fresh and CI fall back to full execution',local,async t=>{
  const {write,cache} = fixture(t)
  const file = write('Input.crk','test "ok" do expect true end')
  const select = (options={})=>changed(file,{cases:6,...options})
  await select()
  assert.equal((await select()).selection.executed,0)
  for (const opts of [{cases:5},{cases:5,seed:2},{maxFrames:100},{timeout:6000}]) {
    assert.ok((await select(opts)).selection.executed>100)
  }
  const index = join(cache,readdirSync(cache)[0])
  writeFileSync(index,'{"data":{}}')
  assert.equal((await select()).selection.mode,'initial')
  const saved = readFileSync(index,'utf8')
  assert.equal((await select({fresh:true})).selection.reason,'--fresh')
  const ci = process.env.CI
  try {
    process.env.CI = 'true'
    const full = await select()
    assert.equal(full.selection.reason,'CI')
    assert.ok(full.checks.length>100)
  } finally { if (ci === undefined) delete process.env.CI; else process.env.CI = ci }
  writeFileSync(join(cache,'quarantined'),'audit')
  assert.equal((await select()).selection.reason,'quarantined')
  assert.equal(readFileSync(index,'utf8'),saved)
  assert.equal((await run(file,'--all','--changed')).status,2)
  assert.equal((await run(file,'--integration','--changed')).status,2)
})

test('selection excludes foreign JS and opaque projects, host-only ordinary tests can stay local',local,async t=>{
  const {write,cache} = fixture(t)
  write('local.mjs','export function read(){return 1}')
  const source = 'foreign "./local.mjs" do read : () -> Int needs Js fails JsError, BadData end\ntest "pure" do expect true end'
  const file = write('Example.crk',source)
  assert.equal((await run(file,'--changed')).selection.reason,'foreign modules')
  assert.ok(!existsSync(cache))
  write('Example.crk','opaque type Secret do Hidden end\ntest "pure" do expect true end')
  assert.equal((await run(file,'--changed')).selection.reason,'opaque types')
  assert.ok(!existsSync(cache))
  write('Example.crk',source.replace('./local.mjs','host:local'))
  assert.equal((await run(file,'--changed')).selection.mode,'initial')
  assert.equal((await run(file,'--changed')).selection.executed,0)
})

test('project integrations run shared checks once, select local checks and reject empty integration runs',async t=>{
  const {write,dir} = fixture(t)
  const path = join(dir,'called.txt')
  write('local.mjs',`import {appendFileSync} from 'node:fs'
export function ping() { appendFileSync(new URL('./called.txt',import.meta.url),'x'); return null }`)
  write('Shared.crk',`module Shared export (value)
foreign "./local.mjs" do
  ping : () -> Unit needs Js fails JsError, BadData
end
value : () -> Int
value() = 2
integration test "ping once" do expect ping() == () end`)
  for (const name of ['A','B']) write(name+'.crk',`module ${name} export (value)
import Shared
value : () -> Int
value() = Shared.value()
integration test "${name} check" do expect value() == 2 end`)
  write('C.crk','module C export (other)\nother : () -> Bool\nother() = true')
  const report = await run(dir,'--integration')
  assert.equal(report.ok,true,JSON.stringify(report.diagnostics))
  assert.deepEqual(report.results.flatMap(r=>r.checks.map(c=>c.name)),['ping once','A check','B check'])
  assert.equal(readFileSync(path,'utf8'),'x')
  const empty = fixture(t)
  empty.write('App.crk','test "ordinary" do expect true end')
  const none = await run(empty.dir,'--integration')
  assert.equal(none.ok,false)
  assert.match(none.diagnostics[0].message,/No integration/)
})

test('a checked project can skip worker startup only for an exact, complete entry plan',local,async t=>{
  const {dir,write,cache} = fixture(t)
  const price = n=>write('Cost.crk','module Cost export (price)\nprice : Int -> Int\nprice(x) = x + '+n)
  price(1)
  write('Main.crk',example)
  write('Other.crk','module Other export ()\ntest "independent" do expect 17 == 17 end')
  const verify = async(...opts)=>run(dir,'--changed',...opts)
  const first = (await verify()).results
  const again = (await verify()).results
  for (const [i,r] of again.entries()) {
    assert.equal(r.selection.reusedPlan,true)
    assert.equal(r.selection.executed,0)
    assert.deepEqual(r.checks,[])
    assert.deepEqual(r.config,first[i].config)
    assert.equal(r.revision,first[i].revision)
    assert.deepEqual(r.selection.skipped.map(({index,name})=>[index,name]),first[i].checks.map((c,i)=>[i,c.name]))
  }
  for (const name of readdirSync(cache)) {
    const {data} = JSON.parse(readFileSync(join(cache,name),'utf8'))
    assert.deepEqual(Object.keys(data.jobs[0]),['index','name','key'])
    assert.equal(typeof data.snapshot,'string')
  }
  price(2)
  const broken = await verify()
  assert.equal(broken.ok,false)
  assert.equal(broken.results[0].selection.reusedPlan,undefined)
  assert.ok(broken.results[0].checks.some(c=>c.name==='callback' && c.status==='Failed'))
  assert.equal(broken.results[1].selection.reusedPlan,true)
  assert.equal((await verify()).ok,false)
  price(1)
  assert.ok((await verify()).results.every(r=>r.selection.reusedPlan))
  const next = await verify('--seed','8')
  assert.ok(next.results.every(r=>r.selection.executed>100 && !r.selection.reusedPlan))
  assert.ok((await verify('--seed','8')).results.every(r=>r.selection.reusedPlan))
  const fresh = await verify('--seed','8','--fresh')
  assert.ok(fresh.results.every(r=>r.selection.reason === '--fresh' && !r.selection.reusedPlan))
  const ci = process.env.CI
  try {
    process.env.CI = '1'
    assert.ok((await verify('--seed','8')).results.every(r=>r.selection.reason === 'CI' && !r.selection.reusedPlan))
  } finally { if (ci === undefined) delete process.env.CI; else process.env.CI = ci }
  write('Main.crk',example.replace('Cost.price(1)','Cost.price(true)'))
  assert.equal((await verify('--seed','8')).ok,false)
})

test('missing contracts remain visible every cycle even with an unchanged project',local,async t=>{
  const {dir,write} = fixture(t)
  const source = readFileSync(new URL('../examples/todos/Todos.crk',import.meta.url),'utf8')
  write('Todos.crk',source.replace('contract Store with Store = in_memory',''))
  for (const i of [0,1,2]) {
    const result = (await run(dir,'--changed')).results[0]
    assert.equal(result.selection.reusedPlan,undefined)
    assert.ok(result.checks.some(c=>c.name==='in_memory' && c.status==='Not covered'))
    if (i) assert.ok(result.selection.skipped.length)
  }
})
