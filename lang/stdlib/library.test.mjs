import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { standardDirectory } from '../checker/modules.mjs'
import { query } from '../checker/queries.mjs'
import { build } from '../compiler/build.mjs'
import { cli } from '../compiler/cli.mjs'
import { plan,project } from '../project/project.mjs'
import { verify } from '../verify/runner.mjs'

async function load(t,source,files = {}) {
  const dir = mkdtempSync(join(tmpdir(),'crk-standard-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const file = join(dir,'Example.crk')
  for (const [name,text] of Object.entries(files)) writeFileSync(join(dir,name+'.crk'),text)
  writeFileSync(file,'module Example export ('+source)
  return import(pathToFileURL(build(file).path))
}

test('all shipped modules round trip and pass their own examples and laws',async ()=>{
  const {roots} = plan(project(standardDirectory))
  for (const file of roots) {
    assert.equal(await cli(['roundtrip',file],{log(){},error:assert.fail}),0)
    const result = await verify(file,{cases:20})
    assert.equal(result.ok,true,JSON.stringify(result.checks.filter(item=>item.status === 'Failed')))
    assert.ok(result.checks.some(c=>c.status === 'Passed'))
  }
})

test('library discovery exposes usable signatures, examples and public types, omitting private helpers',async ()=>{
  let lines = []
  const out = {log:s=>lines.push(s),error:assert.fail}
  assert.equal(await cli(['library','--json'],out),0)
  const index = JSON.parse(lines.pop())
  assert.ok(index.ok)
  assert.ok(index.modules.some(m=>m.name === 'Prelude'))
  assert.ok(index.modules.some(m=>m.name === 'Csv' && m.types.some(t=>t.name === 'Csv.Problem')))
  assert.ok(!index.modules.flatMap(m=>m.exports).some(f=>!f.exported))
  assert.equal(await cli(['library','Dict'],out),0)
  assert.match(lines.pop(),/Dict.get : \(Dict.Dict\(k, v\), k\) -> Maybe\(v\) given Ord\(k\)/)
  const {matches} = query('search','(Dict.Dict(Text, Int), Text) -> Maybe(Int)',null,[],{library:true})
  assert.ok(matches.some(f=>f.name === 'Dict.get'))
  const show = target=>query('show',target,null,[],{library:true})
  assert.ok(show('Text.words').definitions[0].examples.length)
  assert.throws(()=>show('Dict.balance'),/unknown name/)
})

test('local modules take precedence over bundled files',async t=>{
  const mod = await load(t,`run)
import Text
run : Text -> Text
run(x) = Text.upper(x)
`,{Text:'module Text export (upper)\nupper : Text -> Text\nupper(x) = "local " <> x'})
  assert.equal(mod.run('ok'),'local ok')
})

test('persistent dictionaries handle sorted input, collisions and deletion in both directions',async t=>{
  const mod = await load(t,`remaining, groups)
import Dict
remaining : (List(Int), List(Int)) -> List((Int, Int))
remaining(xs, deletes) = Dict.entries(fold(deletes, Dict.frequencies(xs), Dict.remove))
groups : List(Int) -> List((Int, List(Int)))
groups(xs) = Dict.entries(Dict.group_by(xs, n -> n % 3))
`)
  for (const reverse of [true,false]) {
    const xs = Array.from({length:1200},(_,i)=>reverse ? 1199-i : i)
    const deletes = xs.filter(x=>x%4 !== 0)
    const wanted = Array.from({length:300},(_,i)=>[BigInt(i*4),2n])
    assert.deepEqual(mod.remaining(xs.concat(xs),deletes),wanted)
  }
  assert.deepEqual(mod.groups([3,2,1,4,0]),[[0n,[3n,0n]],[1n,[1n,4n]],[2n,[2n]]])
})

test('stable sorting and extrema respect user ordering, including through the prelude',async t=>{
  const mod = await load(t,`ordered, grouped, best)
type Score do
  Score(Int)
end
implement Ord(Score) do
  lte(Score(x), Score(y)) = x >= y
end
unwrap : Score -> Int
unwrap(Score(n)) = n
ordered : List(Int) -> List(Int)
ordered(xs) = map(sort(map(xs, Score)), unwrap)
grouped : List(Int) -> List(Int)
grouped(xs) = sort_by(xs, x -> Score(x % 2))
best : List(Int) -> Maybe(Int)
best(xs) = map(minimum(map(xs, Score)), unwrap)
`)
  assert.deepEqual(mod.ordered([3,0,9,3]),[9n,3n,3n,0n])
  assert.deepEqual(mod.grouped([2,5,1,6,3,0]),[5n,1n,3n,2n,6n,0n])
  assert.deepEqual(mod.best([2,7,1]),{tag:'Some',args:[7n]})
})

test('large batches, traversals and suffixes retain order without JS recursion',async t=>{
  const mod = await load(t,`run, suffix)
import List
run : List(Int) -> Maybe(List(Int))
run(xs) = List.collect(map(flatten(List.chunks(sort(xs), size: 7)), Some))
suffix : List(Int) -> List(Int)
suffix(xs) = drop(drop(xs, 2), 1)
`)
  const xs = Array.from({length:12000},(_,i)=>BigInt(i))
  assert.deepEqual(mod.run(xs.toReversed()),{tag:'Some',args:[xs]})
  assert.deepEqual(mod.suffix(xs),xs.slice(3))
})

test('civil dates agree with UTC at the limits and over a 400-year leap cycle',async t=>{
  const mod = await load(t,`dates, days)
import Date
dates : List(Int) -> List(Text)
dates(xs) = map(xs, n -> default_to(map(Date.from_epoch_days(n), Date.iso), ""))
days : List(Text) -> List(Int)
days(xs) = map(xs, s -> default_to(map(Date.parse(s), Date.epoch_days), 0))
`)
  const days = [-719162,-1,0,1,2932896,...Array.from({length:420},(_,i)=>-60000+349*i)]
  const iso = days.map(n=>new Date(n*86400000).toISOString().slice(0,10))
  assert.deepEqual(mod.dates(days),iso)
  assert.deepEqual(mod.days(iso),days.map(BigInt))
  assert.deepEqual(mod.dates([-719163,2932897]),['',''])
})

test('Unicode runs are lossless and do not recurse per output segment',async t=>{
  const mod = await load(t,`parts, trim, prefix)
import Text
parts : Text -> List(Text)
parts(value) = Text.segments(value, Text.is_space)
trim : Text -> Text
trim(value) = Text.trim(value)
prefix : Text -> (Text, Text)
prefix(value) = Text.span(value, Text.is_letter)
`)
  const long = '㊗️  '.repeat(3200)
  const pieces = mod.parts(long)
  assert.equal(pieces.length,6400)
  assert.equal(pieces.join(''),long)
  assert.deepEqual(pieces.slice(-2),['㊗️','  '])
  const wide = '雪'.repeat(12000)
  assert.deepEqual(mod.prefix(wide+'🍏'),[wide,'🍏'])
  for (const value of ['', '  \u00a0', '\ufeff\t café\u3000\u00a0', '\nA\nB  ']) assert.equal(mod.trim(value),value.trim())
})
