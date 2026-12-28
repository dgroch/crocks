import assert from 'node:assert/strict'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const client = `import { Item, type $Host } from './out/Prices.js'
import { Action } from './out/Editor.js'
import { some, none } from './out/crk_runtime.js'
const tea: Item = Item.from({title:'Tea',price:4,note:none})
const host: $Host = {shop:{lookup(sku,signal){ signal.throwIfAborted(); return some(tea) }}}
const action: Action = Action.Pick('box',2)
const amount: bigint = Action.match(action,{Pick:(key,n)=>n,Cancel:()=>0n})
// @ts-expect-error missing Cancel
Action.match(action,{Pick:()=>0n})
// @ts-expect-error string for an integer argument
Action.Pick('box','2')
// @ts-expect-error host must return a Maybe
const invalid: $Host = {shop:{lookup:()=>tea}}`

export async function interop({cwd,write,command,crk,tsc,exercise}) {
  crk(cwd,['init','.','--template','host'])
  write(join(cwd,'src/Editor.crk'),`module Editor export (Action(..), pick, Missing)
type Action do
  Pick(Text, Int)
  Cancel
end
error Missing(Text)
pick : Action -> Int fails Missing
pick(Pick(_, n)) = n
pick(Cancel) = fail Missing("cancelled")`)
  write(join(cwd,'src/Disk.crk'),`module Disk export (request)
foreign "./reader.mjs" do
  count_items : Text -> Int needs Js fails JsError, BadData
end
request : Text -> Int needs Js fails JsError, BadData
request(s) = count_items(s)`)
  await exercise('Explore an adapter contract and generate a stub before the file exists',()=>{
    const result = crk(cwd,['interop','src/Disk.crk','--stub','./reader.mjs'])
    assert.match(result.stub.code,/count_items/)
    assert.match(result.stub.code,/signal/)
    assert.match(result.stub.code,/\$Adapters/)
    assert.equal(result.modules[0].functions[0].mode,'application')
  })
  write(join(cwd,'src/reader.mjs'),`export async function count_items(s, signal) {
    signal.throwIfAborted()
    return [...s].length
  }`)
  crk(cwd,['build'])
  const load = name=>import(pathToFileURL(join(cwd,'out',name+'.js')))
  const [R,editor,prices,disk] = await Promise.all(['crk_runtime','Editor','Prices','Disk'].map(load))
  const {Action,Missing,pick} = editor
  const {Item,cents,start} = prices
  const supply = {Js:R.real_js}
  const lookup = n=>R.some({title:'Tea',price:n,note:R.none})

  await exercise('Run the generated TypeScript host with its real typed callback',()=>{
    assert.equal(command(cwd,['shop.mts']).trim(),'598n 500n')
    if (tsc) {
      write(join(cwd,'client.mts'),client)
      command(cwd,[tsc,'--noEmit','--strict','--module','NodeNext','--target','ES2022','shop.mts','client.mts'])
    }
  })
  await exercise('Pass exact integers and reject unsafe host numbers',()=>{
    const item = {title:'Tea',price:9007199254740993n,note:R.none}
    assert.equal(cents(item),item.price)
    assert.throws(()=>cents({...item,price:Number(item.price)}),/price/)
    assert.throws(()=>R.toSafeNumber(item.price),RangeError)
    assert.equal(R.decimalToString(R.decimalFromString('12.340001')),'12.340001')
  })
  await exercise('Normalize a nested record and reject a getter without invoking it',()=>{
    const item = {title:'Tea',price:2,note:R.some('warm')}
    const copy = Item.from(item)
    item.note.args[0] = 'cold'
    assert.equal(R.toNullable(copy.note),'warm')
    assert.equal(copy.price,2n)
    Object.defineProperty(item,'price',{get:()=>assert.fail('called a getter')})
    assert.equal(Item.tryFrom(item).tag,'Err')
  })
  await exercise('Build and exhaustively match a variant and handle a typed domain error',()=>{
    const chosen = Action.Pick('box',2)
    assert.equal(Action.match(chosen,{Pick:(_,n)=>n,Cancel:()=>0n}),2n)
    assert.throws(()=>Action.match(chosen,{Pick:()=>true}),/Cancel/)
    assert.deepEqual(pick(chosen),R.ok(2n))
    assert.deepEqual(pick(Action.Cancel()),R.err(Missing.create('cancelled')))
  })
  await exercise('Load a relative JavaScript adapter and normalize its result',async()=>{
    await R.withApp(disk.start(supply),async app=>{
      assert.equal(R.unwrap(await app.request('🍎é')),2n)
    })
  })
  await exercise('Keep two overlapping calls on separate host bindings',async()=>{
    await R.withApp(start(supply),async app=>{
      const binding = price=>app.withHost({shop:{lookup:async()=>lookup(price)}})
      const replies = await Promise.all([binding(2).quote('tea',5),binding(3).quote('tea',5)])
      assert.deepEqual(replies.map(r=>R.toNullable(R.unwrap(r))),[10n,15n])
    })
  })
  await exercise('Locate the invalid field in a malformed callback response',async()=>{
    await R.withApp(start(supply),async app=>{
      const result = await app.withHost({shop:{lookup:()=>lookup('5')}}).quote('tea',1)
      assert.equal(result.tag,'Err')
      assert.equal(result.args[0].tag,'BadData')
      assert.match(result.args[0].args[0],/price/)
    })
  })
  await exercise('Preserve the original JavaScript exception across a typed call',async()=>{
    await R.withApp(start(supply),async app=>{
      const cause = new Error('offline')
      const view = app.withHost({shop:{lookup(){ throw cause }}})
      const result = await view.quote('tea',1)
      assert.equal(result.args[0].tag,'JsError')
      assert.throws(()=>R.unwrap(result),e=>e===cause)
    })
  })
  await exercise('Abort a pending callback and join it before application shutdown',async()=>{
    const app = await start(supply)
    let signal, finish, stopped = false
    const view = app.withHost({shop:{lookup:(_,s)=>new Promise(resolve=>{ signal = s; finish = resolve })}})
    const pending = assert.rejects(view.quote('tea',1),R.CrkCancelled)
    const stopping = app.stop().then(()=>{ stopped = true })
    await Promise.resolve()
    assert.equal(signal.aborted,true)
    assert.equal(stopped,false)
    finish(R.none)
    await Promise.all([pending,stopping])
    assert.equal(stopped,true)
    await assert.rejects(view.quote('tea',1),R.CrkStopped)
  })
}
