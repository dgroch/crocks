import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync, cpSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from './build.mjs'
import { cli } from './cli.mjs'
import { verify } from '../verify/runner.mjs'

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(),'crk-adapter-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const write = (path,source) => {writeFileSync(join(dir,path),source); return join(dir,path)}
  return {dir,write,load:path=>import(pathToFileURL(join(dir,path)))}
}

test('Sample 6 calls a controlled local adapter through both the integration runner and Orders.start',async t => {
  const {dir,write,load} = fixture(t)
  cpSync(new URL('../examples/shop/',import.meta.url),dir,{recursive:true})
  write('stripe.js',`export async function create_charge(n,signal) {
    if (!(signal instanceof AbortSignal)) throw Error("signal")
    if (n === 2n) return {tag:"Declined",args:[]}
    if (n === 3n) return {tag:"Charged",args:[]}
    return {tag:"Charged",args:["id"+n]}
  }`)
  const file = join(dir,'StripeAdapter.crk')
  const report = await verify(file,{integration:true})
  assert.equal(report.ok,true)
  build(file)
  const {stripe} = await load('out/StripeAdapter.js')
  const {start} = await load('out/Orders.js')
  const {real_js} = await load('out/crk_runtime.js')
  await assert.rejects(start({Payments:stripe}),/missing Js/)
  const app = await start({Payments:stripe,Js:real_js})
  const charge = n => app.checkout({items:[{name:'tea',price:{tag:'Money',args:[n]},quantity:{tag:'Quantity',args:[1]}}]})
  assert.deepEqual(await charge(12),{tag:'Ok',args:[{charge_id:'id12'}]})
  assert.equal((await charge(2)).args[0].tag,'CardDeclined')
  assert.equal((await charge(3)).args[0].tag,'PaymentsUnavailable')
  await app.stop()
})

const source = `module Input export (work)
foreign "./adapter.mjs" do
  compute : Int -> Int needs Js fails JsError, BadData
end
work : Int -> Int needs Js fails JsError, BadData
work(n) = compute(n)`

test('reject missing named exports at build and repeat the check at startup',async t => {
  const {write,load} = fixture(t)
  const file = write('Input.crk',source)
  const bad = 'export default {compute(){}}'
  write('adapter.mjs',bad)
  assert.throws(()=>build(file),/adapter.mjs.*compute/)
  write('adapter.mjs','export function compute(n){return n}')
  build(file)
  write('adapter.mjs',bad)
  const {start} = await load('out/Input.js')
  const {real_js} = await load('out/crk_runtime.js')
  await assert.rejects(start({Js:real_js}),/adapter.mjs.*compute/)
})

test('typed adapter failures and abort wait for settlement even when an adapter ignores cancellation',async t => {
  const {write,load} = fixture(t)
  write('adapter.mjs',`export const events = []
export function compute(n,signal) {
  if (!n) throw "bad request"
  if (n===1n) return Promise.reject(Error("denied"))
  if (n===2n) return "bad data"
  return new Promise(resolve=>{
    signal.addEventListener("abort",()=>events.push("abort"))
    setTimeout(()=>{ events.push("done"); resolve(n) },15)
  })
}`)
  build(write('Input.crk',source))
  const {start} = await load('out/Input.js')
  const {real_js,CrkCancelled} = await load('out/crk_runtime.js')
  const app = await start({Js:real_js})
  assert.deepEqual((await app.work(0)).args[0],{tag:'JsError',args:['bad request']})
  assert.deepEqual((await app.work(1)).args[0],{tag:'JsError',args:['denied']})
  assert.equal((await app.work(2)).args[0].tag,'BadData')
  const result = assert.rejects(app.work(3),CrkCancelled)
  await app.stop()
  assert.deepEqual((await load('adapter.mjs')).events,['abort','done'])
  await result
})

test('crk run resolves a package subpath against the source directory and retries fresh',async t => {
  const {dir,write} = fixture(t)
  mkdirSync(join(dir,'node_modules/shop'),{recursive:true})
  write('node_modules/shop/package.json',JSON.stringify({name:'shop',type:'module',exports:{'./calc':{import:'./calc.js'}}}))
  write('node_modules/shop/calc.js','let n=0; export function compute(x){ if(!n++) throw Error("busy"); return x+1n }')
  const file = write('Input.crk',source.replace('./adapter.mjs','shop/calc').replace('export (work)','export (main)')+
    '\nmain : () -> Int needs Js fails JsError, BadData\nmain() = retry(attempts(2)) do work(41) end')
  const lines = []
  assert.equal(await cli(['run',file],{log:s=>lines.push(s),error:assert.fail}),0)
  assert.deepEqual(lines,['42'])
})

test('foreign results are copied before later mutations and inspection faults become BadData',async t => {
  const {write,load} = fixture(t)
  write('adapter.mjs',`const row = {inner:{value:1}}
export function fetch_row(n) {
  if (n === 0n) return row
  if (n === 1n) row.inner.value = 100
  return {get inner(){ throw Error("inspection") }}
}`)
  build(write('Input.crk',`module Input export (read)
type Inner = { value: Int }
type Row = { inner: Inner }
foreign "./adapter.mjs" do
  fetch_row : Int -> Row needs Js fails JsError, BadData
end
read : () -> Int needs Js fails JsError, BadData
read() = do
  row = fetch_row(0)
  match attempt do fetch_row(1) end do
    Err(BadData(_)) -> row.inner.value
    _ -> 0
  end
end`))
  const {start} = await load('out/Input.js')
  const {real_js} = await load('out/crk_runtime.js')
  const app = await start({Js:real_js})
  assert.deepEqual(await app.read(),{tag:'Ok',args:[1n]})
  await app.stop()
})

test('a cancelled foreign acquisition waits for the resource and releases it exactly once',async t => {
  const {write,load} = fixture(t)
  write('adapter.mjs',`export const events = []
export async function compute(n,signal) {
  if (n === 0n) {
    signal.addEventListener('abort',()=>events.push("abort"))
    await new Promise(resolve=>setTimeout(resolve,10))
    return 42n
  }
  events.push(n)
  return n
}`)
  build(write('Input.crk',source.replace('work(n) = compute(n)',`work(n) = ensure handle = compute(n) do
  compute(1)
cleanup status do
  _ = attempt do compute(handle) end
  ()
end`)))
  const {start} = await load('out/Input.js')
  const {real_js,CrkCancelled} = await load('out/crk_runtime.js')
  const app = await start({Js:real_js})
  const cancelled = assert.rejects(app.work(0),CrkCancelled)
  await app.stop()
  await cancelled
  assert.deepEqual((await load('adapter.mjs')).events,[42n])
})
