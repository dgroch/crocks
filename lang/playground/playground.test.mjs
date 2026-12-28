import assert from 'node:assert/strict'
import test from 'node:test'
import { Worker } from 'node:worker_threads'
import { readFileSync } from 'node:fs'
import { buildWorker, page, inline } from './build.mjs'
import { reference } from '../checker/find.mjs'

const read = path=>readFileSync(new URL(path,import.meta.url),'utf8')
const program = await buildWorker()
// Node does not import Blob URLs. Adapt only that transport and worker messages
// to run the actual browser bundle in a fresh thread per action.
const harness = [
  "const {parentPort} = require('node:worker_threads')",
  "globalThis.self = {postMessage:result=>parentPort.postMessage(result)}",
  "globalThis.Blob = class { constructor(parts) { this.text = parts.join('') } }",
  "URL.createObjectURL = blob=>'data:text/javascript;base64,'+Buffer.from(blob.text).toString('base64')",
  program,
  "parentPort.once('message',data=>self.onmessage({data}))"
].join(';\n')

async function run(source,action='run') {
  const thread = new Worker(harness,{eval:true})
  let timer
  try {
    return await new Promise((resolve,reject)=>{
      timer = setTimeout(()=>reject(new Error('worker did not respond')),8000)
      thread.once('error',reject)
      thread.once('message',resolve)
      thread.postMessage({source,action})
    })
  } finally { clearTimeout(timer); await thread.terminate() }
}

test('use real main, exact arithmetic, console, simulated time, services and cleanup',async ()=>{
  const first = await run(read('../examples/first.crk'))
  assert.equal(first.value,'42',JSON.stringify(first))
  const host = await run('main : () -> Int needs Clock, Console\nmain() = do\n  Console.print("🍏")\n  Clock.wait(seconds(30))\n  Clock.now() + 9007199254740993\nend')
  assert.equal(host.value,'9007199254770993',JSON.stringify(host))
  assert.deepEqual(host.console,['🍏'])
  const stock = await run(read('../examples/stock.crk'))
  assert.ok(stock.ok,JSON.stringify(stock))
  assert.deepEqual(stock.checks.map(c=>c.status),['Sampled','Passed','Passed'])
  assert.equal(stock.checks[0].accepted,20)
})

test('execute every reference example, including imports, without counting imported tests',async ()=>{
  const {entries} = reference()
  for (const owner of new Set(entries.map(e=>e.name.split('.')[0]))) {
    const result = await run(read('../examples/reference/'+owner+'Examples.crk'))
    assert.ok(result.ok,JSON.stringify(result))
    assert.deepEqual(result.checks.map(c=>c.name).sort(),
      entries.filter(e=>e.name.startsWith(owner+'.')).map(e=>e.name).sort())
  }
})

test('provide errors, draft edits, formatting, failures and counterexamples',async ()=>{
  const typo = await run('main : () -> Int\nmain() = lenght(["🍏"])','check')
  assert.equal(typo.ok,false)
  assert.equal(typo.line,2)
  assert.equal(typo.edit.text,'length')
  const bad = await run('main : () -> Int\nmain() = "wrong"')
  assert.match(bad.error,/expected Int, found Text/)
  const formatted = await run('main:()->Int\nmain()=42','format')
  assert.match(formatted.formatted,/main\(\) = 42/)
  const problem = await run('error Missing\nmain : () -> Int fails Missing\nmain() = fail Missing')
  assert.match(problem.error,/Missing/)
  const failed = await run('test "bad" do expect 2 == 3 end')
  assert.equal(failed.ok,false)
  assert.equal(failed.checks[0].claim,1)
  assert.equal(failed.checks[0].location.line,1)
  assert.deepEqual(failed.checks[0].comparison,{operator:'==',left:'2',right:'3'})
  const law = await run('law "all numbers are zero" for n: Int do expect n == 0 end')
  assert.equal(law.checks[0].status,'Failed')
  assert.ok(law.checks[0].counterexample.length)
})

test('decline foreign adapters and integrations and resolve only embedded modules',async ()=>{
  for (const code of [
    'foreign "./printer.mjs" do print_it : () -> Int needs Js fails JsError, BadData end',
    'foreign "host:printer" do print_it : () -> Int needs Js fails JsError, BadData end',
    'integration test "live" do expect true end',
    'import MissingModule\nmain : () -> Int\nmain() = 1'
  ]) {
    const response = await run(code)
    assert.equal(response.ok,false)
    assert.match(response.error,/local CLI|cannot find module/,response.error)
  }
})

test('the generated page carries the offline worker and an escaped, local reference',async ()=>{
  const html = await page()
  const payload = JSON.parse(html.match(/<script id="data" type="application\/json">([\s\S]*?)<\/script>/)[1])
  assert.equal(payload.worker,program)
  assert.deepEqual(payload.entries,reference().entries)
  assert.ok(!/<script[^>]*\bsrc=|<link[^>]*href="https?:/i.test(html))
  assert.ok(!inline('</script>').includes('<'))
  assert.equal(JSON.parse(inline('</script>')),'</script>')
})
