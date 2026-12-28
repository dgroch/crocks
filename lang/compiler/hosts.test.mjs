import test from 'node:test'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { check } from '../checker/check.mjs'
import { build } from './build.mjs'
import { cli } from './cli.mjs'

const example = `module Client export (work, retry_once, wrapped, always, identity)
type Payload = { n: Int, note: Maybe(Text) }
foreign "host:api" do
  fetch : Int -> Payload needs Js fails JsError, BadData
end
foreign "host:api" do
  audit : Text -> Unit needs Js fails JsError, BadData
end
work : Int -> Int needs Js fails JsError, BadData
work(n) = do
  item = fetch(n)
  item.n
end
retry_once : Int -> Int needs Js, Clock fails JsError, BadData
retry_once(n) = retry(attempts(2), delay: milliseconds(0)) do
  work(n)
end
wrapped : Text -> Unit needs Js fails JsError, BadData
wrapped(message) = audit(message)
always : Int -> Int
always(n) = n
identity : a -> a
identity(x) = x
`
function fixture(t,source = example) {
  const root = mkdtempSync(join(tmpdir(),'crk-host-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const write = (name,body)=>{ const file=join(root,name); writeFileSync(file,body); return file }
  const file = write('Client.crk',source)
  const load = name=>import(pathToFileURL(join(root,'out',name+'.js')))
  return {file,write,load,root}
}
async function open(t) {
  const {file,load,root} = fixture(t)
  build(file)
  const runtime = await load('crk_runtime')
  const {start} = await load('Client')
  const supply = {Js:runtime.real_js,Clock:runtime.real_clock}
  const app = await start(supply)
  t.after(()=>app.stop())
  return {app,runtime,start,supply,root}
}

test('host groups are validated at checking, binding and invocation without inspecting getters',async t=>{
  assert.throws(()=>check(example.replace('host:api','host:../bad'),{filename:'Client.crk'}),/host: followed/)
  const {app,start,supply,runtime} = await open(t)
  await assert.rejects(start(supply,{host:{api:{fetch(){}}}}),/missing host callback api.audit/)
  assert.throws(()=>app.withHost({x:{}}),/unknown host group/)
  assert.throws(()=>app.withHost({api:{get(){}}}),/unknown host callback/)
  assert.throws(()=>app.withHost({api:{fetch:'hello'}}),/expected callable/)
  let reads = 0
  assert.throws(()=>app.withHost({api:{get fetch() { reads++; return null }}}),/own data property/)
  assert.equal(reads,0)
  await assert.rejects(app.work(7),e=>e instanceof runtime.CrkDefect && /missing host callback api.fetch/.test(e.message))
})

test('one application snapshots independent host callbacks for overlapping calls, retries and children',async t=>{
  const {app,runtime,start,supply} = await open(t)
  const {none,ok,unwrap} = runtime
  let attempts = 0
  const api = {
    async fetch(n,signal) {
      assert.ok(signal instanceof AbortSignal)
      if (attempts++ === 0) throw Error('retry me')
      return {n:n+1n,note:none}
    }
  }
  const first = app.withHost({api})
  api.fetch = n=>({n:n+2n,note:none})
  const second = app.withHost({api})
  const [a,b] = await Promise.all([first.retry_once(2),second.work(2)])
  assert.deepEqual([a,b],[ok(3n),ok(4n)])
  assert.equal(attempts,2)
  const full = {api:{...api,audit:()=>null}}
  await runtime.withApp(start(supply,{host:full}),async active=>{
    full.api.fetch = ()=>null
    assert.equal(unwrap(await active.work(8)),10n)
    assert.deepEqual(await active.withHost({api:{fetch:()=>null}}).wrapped('ok'),ok(null))
    assert.equal((await active.withHost({api:{fetch:()=>null}}).work(4)).args[0].tag,'BadData')
  })
  await app.stop()
  await assert.rejects(first.work(3),runtime.CrkStopped)
  assert.throws(()=>app.withHost({}),runtime.CrkStopped)
})

test('host capabilities travel through separately installed providers and concurrent child blocks',async t=>{
  const {file,write,load,root} = fixture(t,`module Client export (read_batch)
import Api (Store)
read_batch : List(Int) -> List(Int) needs Store fails JsError, BadData
read_batch(xs) = concurrent(xs, x -> Store.get(x))
`)
  write('Api.crk',`module Api export (Store)
service Store do
  get : Int -> Int fails JsError, BadData
end
`)
  const store = write('Live.crk',`module Live export (live)
import Api (Store)
foreign "host:data" do
  read : Int -> Int needs Js fails JsError, BadData
end
provider live : Store needs Js do
  get(n) = read(n)
end
`)
  build(file)
  build(store)
  if (process.env.CRK_TSC) {
    write('usage.mts',`import { start } from './out/Client.js'
import { live } from './out/Live.js'
import { real_js, unwrap } from './out/crk_runtime.js'
const app = await start({Store:live,Js:real_js})
const view = app.withHost({data:{read:async n=>n+1n}})
const result: readonly bigint[] = unwrap(await view.read_batch([2,4]))
// @ts-expect-error the provider requires Int output
app.withHost({data:{read:n=>String(n)}})
await app.stop()
`)
    typecheck(root,'usage.mts')
  }
  const {live} = await load('Live')
  const {start} = await load('Client')
  const {real_js,withApp,unwrap} = await load('crk_runtime')
  const run = delta=>withApp(start({Store:live,Js:real_js}),async app=>
    unwrap(await app.withHost({data:{read:async n=>n+delta}}).read_batch([2,4])))
  assert.deepEqual(await Promise.all([run(-1n),run(1n)]),[[1n,3n],[3n,5n]])
})

test('foreign exceptions preserve identity at unwrap, malformed data stays BadData, stop joins abort',async t=>{
  const {app,runtime} = await open(t)
  const {unwrap,CrkFailure,err,ok,none,some,toNullable,fromNullable} = runtime
  const cause = Error('unavailable')
  const result = await app.withHost({api:{async fetch(){throw cause}}}).work(4)
  assert.deepEqual(result,err({tag:'JsError',args:['unavailable']}))
  assert.throws(()=>unwrap(result),e=>e === cause)
  assert.throws(()=>unwrap(structuredClone(result)),CrkFailure)
  assert.equal(unwrap(ok(false)),false)
  assert.deepEqual(fromNullable(undefined),none)
  assert.deepEqual(fromNullable(0n),some(0n))
  assert.equal(toNullable(none),null)
  assert.equal(toNullable(some('')),'')
  let finish,aborted = false,stopped = false
  const view = app.withHost({api:{fetch:(_,signal)=>new Promise(resolve=>{
    finish = resolve
    signal.addEventListener('abort',()=>{aborted=true})
  })}})
  const pending = assert.rejects(view.work(42),runtime.CrkCancelled)
  const stopping = app.stop().then(()=>{stopped=true})
  await Promise.resolve()
  assert.ok(aborted)
  assert.equal(stopped,false)
  finish({n:1n,note:none})
  await Promise.all([pending,stopping])
  assert.ok(stopped)
})

test('read-only adapter stubs work before files exist, types show opposite transfer directions',async t=>{
  const {file,root,write} = fixture(t,example.replaceAll('host:api','./client.mjs'))
  const lines = [], report = {log:s=>lines.push(s),error:assert.fail}
  assert.equal(await cli(['interop',file,'--json','--stub','./client.mjs'],report),0)
  const result = JSON.parse(lines.pop())
  const find = name=>result.modules[0].functions.find(f=>f.name===name)
  assert.equal(find('always').mode,'pure')
  assert.equal(find('work').mode,'application')
  assert.match(find('identity').reason,/generic/)
  assert.match(result.stub.code,/export \{ \$fetch as fetch \}/)
  write('client.mjs',result.stub.code)
  build(file)
  const types = readFileSync(join(root,'out','Client.d.ts'),'utf8')
  assert.match(types,/readonly "fetch": \(arg0: bigint, signal: AbortSignal\) => \$InputPayload/)
  assert.match(types,/type \$InputPayload = \{ readonly "n": bigint \| number/)
  assert.match(types,/readonly "audit": \(arg0: string, signal: AbortSignal\) => null/)
})

test('host signatures cannot collide across dependencies',async t=>{
  const {file,write} = fixture(t,example.replace('type Payload','import Peer\ntype Payload'))
  write('Peer.crk',`module Peer export (dummy)
foreign "host:api" do
  fetch : Int -> Int needs Js fails JsError, BadData
end
dummy : () -> Unit
dummy() = ()
`)
  assert.throws(()=>build(file),/duplicate host binding host:api.fetch/)
})

test('data mismatches report a field path, duration and money conversions retain their invariants',async t=>{
  const {app,runtime} = await open(t)
  const {toSafeNumber,decimalFromString,decimalToString} = runtime
  const bad = await app.withHost({api:{fetch:n=>({n,note:runtime.some(4)})}}).work(8)
  assert.equal(bad.args[0].tag,'BadData')
  assert.match(bad.args[0].args[0],/fetch result\.note\.args\[0\]: expected Text/)
  assert.equal(toSafeNumber(3n),3)
  assert.throws(()=>toSafeNumber(9007199254740992n),RangeError)
  assert.throws(()=>decimalFromString('1.1234567'),TypeError)
  const amount = '-9007199254740993.002500'
  assert.equal(decimalToString(decimalFromString(amount)),amount)
  const {file,load} = fixture(t,`module Client export (durations)
durations : List(Duration) -> List(Duration)
durations(xs) = xs
`)
  build(file)
  const {durations} = await load('Client')
  assert.throws(()=>durations([0,-2]),/argument 1\[1\]: expected nonnegative Duration/)
  assert.deepEqual(durations([0,2]),[0n,2n])
})

function typecheck(cwd,...files) {
  execFileSync(process.env.CRK_TSC,['--strict','--noEmit','--target','ES2022','--module','NodeNext',...files],
    {cwd,stdio:'inherit'})
}

test('the typed client example runs as shipped and accepts checked application overrides',async t=>{
  const {root,write} = fixture(t)
  const copy = name=>write(name,readFileSync(new URL('../examples/host/'+name,import.meta.url)))
  build(copy('Prices.crk'))
  copy('shop.mts')
  copy('checks.mts')
  const {prices} = await import(pathToFileURL(join(root,'shop.mts')))
  assert.deepEqual(prices,[598n,500n])
  if (process.env.CRK_TSC) typecheck(root,'shop.mts','checks.mts')
})
