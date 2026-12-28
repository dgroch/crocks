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

test('learning commands use the actual guide, project-independent prelude and checked samples',async ()=>{
  const start = await json('learn')
  assert.ok(start.topics.includes('effects'))
  assert.match(start.content,/crk check/)
  assert.match((await json('learn','effects')).content,/attempt/)
  assert.equal((await json('examples')).examples.length,10)
  assert.ok((await json('examples','checkout')).examples.some(e=>e.id === 3))
  assert.match((await json('learn','3')).examples[0].source,/module Orders/)
  const [split] = (await json('show','split','--library')).definitions
  assert.equal(split.signature.parameters[1].label,'on')
  assert.equal(split.signature.type,'(Text, on: Text) -> List(Text)')
  assert.ok((await json('search',split.signature.type,'--library')).matches.some(m=>m.name === 'Prelude.split'))
  assert.ok((await json('search','Text -> Unit needs Console','--library')).matches.some(m=>m.name === 'Prelude.Console.print'))
})

test('search resolves the source and displayed type for shared declarations in a project',async t=>{
  const file = fixture(t,'module Shopping export (Event(..), start_print)\n'+
    'type Event do Print(Int) end\nstart_print : (Int, Bool, Bool) -> Event\nstart_print(n, _, _) = Print(n)')
  const dir = join(file,'..')
  for (const app of ['Editor','Browser']) writeFileSync(join(dir,app+'.crk'),
    'module '+app+' export (preview)\nimport Shopping (Event(..), start_print)\n'+
    'preview : () -> Event\npreview() = start_print(1, true, false)\n'+
    'test "prints" do expect preview() == Print(1) end')
  const browser = join(dir,'Browser.crk')
  const [def] = (await json('show','Shopping.start_print',dir)).definitions
  assert.equal(def.signature.type,'(Int, Bool, Bool) -> Shopping.Event')
  assert.deepEqual(def.callers.sort(),['Browser.preview','Editor.preview'])
  assert.deepEqual(def.checks.sort(),['Browser.prints','Editor.prints'])
  assert.match(def.source,/start_print\(n/)
  for (const target of [def.signature.type,'(Int, Bool, Bool) -> Event']) {
    for (const entry of [browser,dir]) {
      const hit = await json('search',target,entry)
      assert.deepEqual(hit.matches.map(m=>m.name),['Shopping.start_print'])
    }
  }
  const summary = await json('explore','--project',dir)
  assert.deepEqual(summary.counts,{modules:3,exports:3,checks:2,foreign:0})
  assert.equal(summary.entries.length,2)
  assert.deepEqual(summary.modules.find(m=>m.name === 'Shopping').importedBy.sort(),['Browser','Editor'])
  writeFileSync(join(dir,'More.crk'),'module More export (Event(..))\ntype Event do Stop end')
  assert.match((await json('search','Event',dir)).diagnostics[0].message,/ambiguous Event/)
})

test('block holes have effectful suggestions, ordinary holes require purity',async t=>{
  const file = fixture(t,'send : Text -> Unit needs Console\nsend(x) = Console.print(x)\n'+
    'work : List(Text) -> List(Unit)\nwork(xs) = each(xs, ?action)')
  const [hole] = (await json('hole','action',file)).holes
  assert.equal(hole.block,true)
  assert.ok(hole.suggestions.some(s=>s.insert === 'send' && s.needs.includes('Console')))
  assert.equal((await json('check',file)).ok,false)
  writeFileSync(file,readFileSync(file,'utf8').replace('each(xs','map(xs'))
  assert.ok(!(await json('hole','action',file)).holes[0].suggestions.some(s=>s.insert === 'send'))
})

test('suggested edits use revision-scoped byte offsets and survive rechecking',async t=>{
  const file = fixture(t,'')
  for (const [code,source] of [
    ['UNKNOWN_NAME','main : () -> Int\nmain() = lenght([1,2])'],
    ['UNKNOWN_FIELD','type Item = { unitPrice: Int }\nprice : Item -> Int\nprice(x) = x.unitPriec'],
    ['ARGUMENT_LABEL','main : () -> List(Text)\r\nmain() = split("🍎", trim(" "))'],
    ['ARGUMENT_LABEL','main : () -> List(Text)\nmain() = split("tea", by: " ")'],
    ['ARGUMENT_LABEL','main : () -> Int\nmain() = length(items: [1])'],
    ['MISSING_EFFECT','error Missing\nmain : () -> Int fails Missing # note\nmain() = Clock.now()'],
    ['MISSING_EFFECT','error A\nerror B\nf : Int -> Int fails A\nf(_) = fail B']
  ]) {
    writeFileSync(file,source)
    const {diagnostics:[issue],revision} = await json('check','--suggest',file)
    assert.equal(issue.code,code)
    assert.equal(issue.revision,revision)
    const {start,end,text} = issue.edit
    const bytes = Buffer.from(source)
    writeFileSync(file,Buffer.concat([bytes.subarray(0,start),Buffer.from(text),bytes.subarray(end)]))
    const fixed = await json('check',file)
    assert.equal(fixed.ok,true,JSON.stringify(fixed.diagnostics))
  }
})

test('an imported diagnostic points at the offending source and suggestions stay in scope',async t=>{
  const file = fixture(t,'module Shopping export (counted)\ncounted : () -> Int\ncounted() = lenght([2])')
  const entry = join(file,'..','Use.crk')
  writeFileSync(entry,'module Use export ()\nimport Shopping')
  const [issue] = (await json('check',entry)).diagnostics
  assert.equal(issue.file,file)
  assert.equal(issue.definition,'Shopping.counted')
  assert.equal(issue.edit.text,'length')
  assert.equal(issue.line,3)
  writeFileSync(file,'module Shopping export ()\nfoo : Int\nfoo = 42\nbar : Int\nbar = 1\nbaz : Int\nbaz = baar')
  const [typo] = (await json('check',entry)).diagnostics
  assert.ok(!typo.candidates.some(id=>id.includes('__')))
})

test('a check named for a function cannot replace its API or redirect structural edits',async t=>{
  const code = 'price : Int -> Int\nprice(n) = n * 2\n'
  const example = 'test "price" do expect price(4) == 8 end\n'
  for (const body of [code+example,example+code]) {
    const file = fixture(t,'module Shopping export (price)\n'+body)
    const {definitions:[definition]} = await json('show','Shopping.price',file)
    assert.equal(definition.kind,'function')
    assert.deepEqual(definition.checks,['Shopping.test "price"'])
    assert.deepEqual(definition.callers,definition.checks)
    const {checks:[check]} = await json('why',definition.checks[0],file)
    assert.equal(check.kind,'test')
    assert.deepEqual(check.dependencies,['Shopping.price'])
    const {focus} = await json('context','Shopping.price',file)
    assert.deepEqual(focus.paths.map(n=>n.kind),['sig','eq'])
    const {modules:[{functions:[f]}]} = await json('interop',file)
    assert.equal(f.signature.name,'Shopping.price')
  }
})
