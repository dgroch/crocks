import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { closeSync, copyFileSync, mkdtempSync, openSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { buildProject } from '../project/build.mjs'
import { build } from '../compiler/build.mjs'

const entry = fileURLToPath(new URL('../examples/wire/Order.crk',import.meta.url))
async function modules(t) {
  const out = mkdtempSync(join(tmpdir(),'crk-json-'))
  t.after(()=>rmSync(out,{recursive:true,force:true}))
  const {path} = build(entry,{out})
  return {order:await import(pathToFileURL(path)),json:await import(pathToFileURL(join(out,'Json.js')))}
}

test('ordinary wire JSON decodes through a real Crk module with exact values and nested paths',async t=>{
  const {order,json} = await modules(t)
  const {lines} = order
  assert.deepEqual(lines('{"items":[{"id":9007199254740993,"price":12.34,"ok":true}]}'),
    {tag:'Ok',args:[[{id:9007199254740993n,price:{units:12340000n}}]]})
  assert.deepEqual(lines('{"items":[{"id":1,"price":2},{"price":null}]}').args[0],
    {tag:'Missing',args:[[{tag:'Key',args:['items']},{tag:'Index',args:[1n]},{tag:'Key',args:['id']}]]})
  const raw = '{"x":-0,"x":1e500,"__proto__":4.500000,"a":9007199254740993012345678}'
  const value = json.parse(raw).args[0]
  assert.equal(json.stringify(value).args[0],raw)
  assert.equal(json.field(value,'x').args[0].args[0],'1e500')
  assert.equal(json.as_float(json.field(value,'x').args[0]).tag,'Err')
  assert.equal(json.as_int(json.field(value,'a').args[0]).args[0],9007199254740993012345678n)
  assert.equal(json.as_decimal(json.field(value,'__proto__').args[0]).args[0].units,4500000n)
})

test('malformed numbers, escapes and incomplete containers cannot be mistaken for values',async t=>{
  const {json} = await modules(t)
  for (const raw of ['', '00','-','+1','.5','1.','1..0','01.45','1e','1e--1','1e+-1','1e+',
    'NaN','-Infinity','0x1','1_2','1,2','3 ',' 4','3\n','3\r','{"n":1}','4],"extra":[3']) {
    const invalid = json.stringify({tag:'Number',args:[raw]})
    assert.equal(invalid.tag,'Err',raw)
    assert.equal(json.as_int({tag:'Number',args:[raw]}).tag,'Err',raw)
  }
  for (const raw of ['','\ufeff1','null null','tr ue','TrUe','\u00a01','[1,]','[1 2]','{,}','[','{"x":}',
    '{"x" 1}','{"x":1,}','{true:3}', '"x\n"','"\\q"','"\\uD800"','"\\uDC00"','"\t"','\\','"x\\"',
    '1e-','-01','0x1','[1\n2]','/* x */ null']) assert.equal(json.parse(raw).tag,'Err',raw)
  assert.deepEqual(json.parse('["🍎",]').args[0],{tag:'Invalid',args:[5n,'expected a value']})
  assert.equal(json.parse('"\\uD83C\\uDF4E"').args[0].args[0],'🍎')
  assert.throws(()=>json.parse('\ud800'),/expected Text/)
})

test('wire spellings round trip and JSON grammar agrees with JavaScript on generated scalar inputs',async t=>{
  const {json} = await modules(t)
  let seed = 189104
  const next = ()=>((seed = Math.imul(seed,1664525)+1013904223 >>> 0)/4294967296)
  const pick = list=>list[Math.floor(next()*list.length)]
  const list = n=>Array.from({length:Math.floor(next()*n)})
  const string = ()=>list(12).map(()=>pick(['λ','🍑',' ','|','9','"','\\','\t','\n','\r','\u0000','a','é','/'])).join('')
  function sample(depth) {
    switch (Math.floor(next()*(depth ? 7 : 5))) {
      case 0: return string()
      case 1: return pick([true,false,null])
      case 2: return Math.floor(next()*1e15)-1e12
      case 3: return next()*1e234
      case 4: return next()*1e-99
      case 5: return list(6).map(()=>sample(depth-1))
      default: return Object.fromEntries(list(5).map(()=>[string(),sample(depth-1)]))
    }
  }
  function check(s) {
    let result
    try { result = JSON.parse(s) } catch (e) { assert.ok(e instanceof SyntaxError) }
    const parsed = json.parse(s)
    if (result === undefined) return assert.equal(parsed.tag,'Err',s)
    assert.equal(parsed.tag,'Ok',s)
    const encoded = json.stringify(parsed.args[0])
    assert.equal(encoded.tag,'Ok',s)
    assert.deepEqual(JSON.parse(encoded.args[0]),result,s)
    assert.deepEqual(json.parse(encoded.args[0]),parsed,s)
  }
  const large = process.env.CRK_EXTENDED === '1'
  for (let i=0;i<(large ? 1500 : 120);i++) {
    const raw = JSON.stringify(sample(4),null,pick([0,2,'\t']))
    check(raw)
    const parts = [...raw], n = Math.floor(next()*parts.length)
    parts.splice(n,1,pick(['',':','"','[',']','true',',','/','+','☘️','\\']))
    check(parts.join(''))
  }
  for (let i=0;i<(large ? 7000 : 260);i++) check(list(12).map(()=>pick('012eE+-.#35')).join(''))
})

test('nested and wide JSON containers have explicit limits and preserve order',async t=>{
  const {json} = await modules(t)
  const nested = n=>'['.repeat(n)+'8'+']'.repeat(n)
  const value = json.parse(nested(256)).args[0]
  assert.equal(json.stringify(value).args[0],nested(256))
  assert.equal(json.stringify({tag:'Array',args:[[value]]}).tag,'Err')
  assert.equal(json.parse(nested(257)).args[0].args[0],256n)
  assert.equal(json.parse(nested(9000)).tag,'Err')
  const large = JSON.stringify(Array.from({length:2000},(_,i)=>i))
  assert.equal(json.stringify(json.parse(large).args[0]).args[0],large)
})

test('the TypeScript consumer of the wire example keeps bigint and Decimal exact',t=>{
  const root = mkdtempSync(join(tmpdir(),'crk-order-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  copyFileSync(entry,join(root,'Order.crk'))
  copyFileSync(new URL('../examples/wire/read.mts',import.meta.url),join(root,'read.mts'))
  buildProject(root)
  const stdout = openSync(join(root,'stdout'),'w')
  try {
    execFileSync(process.execPath,['read.mts'],{cwd:root,stdio:['ignore',stdout,'inherit']})
  } finally { closeSync(stdout) }
  assert.equal(readFileSync(join(root,'stdout'),'utf8').trim(),'9007199254740993 12.340000')
  if (process.env.CRK_TSC)
    execFileSync(process.env.CRK_TSC,['--strict','--noEmit','--target','ES2022','--module','NodeNext','read.mts'],
      {cwd:root,stdio:'inherit'})
})
