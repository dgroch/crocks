import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync,writeFileSync,mkdtempSync,rmSync,readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from './build.mjs'
import { cli } from './cli.mjs'

const samples = [...readFileSync(new URL('../SAMPLES.md',import.meta.url),'utf8')
  .matchAll(/~~~elixir\n([\s\S]*?)~~~/g)].map(m => m[1])

function fixture(t,source,name = 'example') {
  const dir = mkdtempSync(join(tmpdir(),'crk-test-'))
  t.after(() => rmSync(dir,{recursive:true,force:true}))
  const file = join(dir,name+'.crk')
  writeFileSync(file,source)
  return {file,out:join(dir,'out')}
}
async function compiled(t,source,opts = {}) {
  const {file} = fixture(t,source,source.match(/^module (\w+)/)?.[1])
  return import(pathToFileURL(build(file,opts).path))
}
async function command(...args) {
  const stdout = [], stderr = []
  const status = await cli(args,{log:s => stdout.push(s),error:s => stderr.push(s)})
  return {status,stdout,stderr}
}

test('Sample 0 from the spec runs through both CLI paths',async t => {
  assert.equal(readFileSync(new URL('../examples/first.crk',import.meta.url),'utf8'),samples[0])
  const {file,out} = fixture(t,samples[0],'first')
  assert.deepEqual(await command('run',file,'--max-frames','1'),{ status:0,stdout:['42'],stderr:[] })
  assert.equal((await command('build',file)).status,0)
  assert.deepEqual(readdirSync(out).sort(),['crk_runtime.d.ts','crk_runtime.js','first.d.ts','first.js'])
  const {main} = await import(pathToFileURL(join(out,'first.js')))
  assert.equal(main(),42n)
  assert.match(readFileSync(join(out,'first.d.ts'),'utf8'),/function \$export_main\(\): bigint/)
})

test('run reports typed errors, type failures and missing entry separately',async t => {
  const {file} = fixture(t,'error Missing(Int)\nmain : () -> Int fails Missing\nmain() = fail Missing(5)')
  assert.deepEqual(await command('run',file),{status:1,stdout:[],stderr:['Missing(5)']})
  writeFileSync(file,'main : () -> Int\nmain() = false')
  assert.equal((await command('run',file)).status,2)
  writeFileSync(file,'other : () -> Int\nother() = 4')
  assert.match((await command('run',file)).stderr[0],/main/)
  assert.equal((await command('run',file,'--max-frames','0')).status,2)
})

test('tail calls reuse the entry frame, non-tail calls stay off the JS stack',async t => {
  const {__crk:c} = await compiled(t,`even : Int -> Bool
even(0) = true
even(n) = odd(n - 1)
odd : Int -> Bool
odd(0) = false
odd(n) = even(n - 1)
count : Int -> Int
count(0) = 0
count(n) = 1 + count(n - 1)
main : () -> Bool
main() = even(100000)`,{maxFrames:1})
  assert.equal(c.run('main'),true)
  assert.throws(() => c.run('count',[1n]),/frame limit/)
  assert.equal(c.run('count',[15000n],{maxFrames:15001}),15000n)
  assert.throws(() => c.run('count',[50n],{maxFrames:50}),/frame limit/)
})

test('fold and callback traversal, arithmetic, decimal rounding and list tails',async t => {
  const {__crk:c} = await compiled(t,`numbers : () -> List(Int)
numbers() = [(-7) // 3, 7 % -3, default_to(div(-7, 3), 0), default_to(mod(-7, 3), 0)]
values : () -> List(Text)
values() = [format_decimal(1.245d, places: 2), format_decimal(1.255d, places: 2), trim(" tea ")]
total : List(Int) -> Int
total(xs) = sum(map(drop(xs, 2), x -> x * 2))
short : () -> Bool
short() = any([1, 2], x -> if x == 1 then true else short())`)
  assert.deepEqual(c.run('numbers'),[-3n,-2n,-3n,2n])
  assert.deepEqual(c.run('values'),['1.24','1.26','tea'])
  assert.equal(c.run('total',[[1n,2n,3n,4n]]),14n)
  assert.equal(c.run('short',[],{maxFrames:3}),true)
})

test('exported wrappers copy nested values and reject unsafe input iteratively',async t => {
  const api = await compiled(t,`module Trees export (Tree(..), identity, rest)
type Tree do
  Leaf(Int)
  Branch(Tree)
end
identity : Tree -> Tree
identity(x) = x
rest : List(Int) -> List(Int)
rest([_, ..xs]) = xs
rest([]) = []`)
  let v = { tag:'Leaf', args:[12] }
  for (let i=0;i<12000;i++) v = {tag:'Branch',args:[v]}
  let copy = api.identity(v)
  assert.notEqual(v,copy)
  for (let i=0;i<12000;i++) copy = copy.args[0]
  assert.deepEqual(copy,{tag:'Leaf',args:[12n]})
  v.args[0] = v
  assert.throws(() => api.identity(v),/acyclic/)
  assert.throws(() => api.identity({get tag(){throw Error('getter invoked')},args:[]}),TypeError)
  assert.throws(() => api.rest([Number.MAX_SAFE_INTEGER+1]),TypeError)
  assert.throws(() => api.rest([1,,3]),TypeError)
  assert.deepEqual(api.rest([1,2,3]),[2n,3n])
})

test('execute expressions using Samples 1, 2, 5, 7 and 8', async t => {
  const cases = [
    [1,'Int','eval(3, Add(Mul(Variable, Variable), Num(2)))','11'],
    [2,'Money','total(sample_cart)','Money(12)'],
    [5,'Int','saving(summer_sale,101)','30'],
    [7,'Box(Int)','chain(map(Box(2), increment), twice)','Box(6)'],
    [8,'Text fails TitleEmpty, TitleTooLong','with Store = in_memory do\n  _ = add("tea")\n  status()\nend','"0 of 1 done"']
  ]
  for (const [n,ty,expr,expected] of cases) {
    const {__crk:c} = await compiled(t,samples[n]+'\nprobe : () -> '+ty+'\nprobe() = '+expr)
    assert.equal(c.show(c.run('probe')),expected)
  }
})

test('scheduler runs busy children to a wait and cancels queued losers',async t => {
  const {__crk:c} = await compiled(t,`job : Text -> Text needs Console, Clock
job(id) = do
  Console.print(id <> "1")
  Console.print(id <> "2")
  Clock.wait(milliseconds(0))
  Console.print(id <> "3")
  id
end
both : () -> List(Text) needs Clock, Console
both() = parallel do
  job("a")
  job("b")
end
winner : () -> Text needs Clock, Console
winner() = race do
  "first"
  job("never")
end`)
  const lines = [], options = {print:s => lines.push(s)}
  assert.deepEqual(c.run('both',[],options),['a','b'])
  assert.deepEqual(lines,['a1','a2','b1','b2','a3','b3'])
  assert.equal(c.run('winner',[],options),'first')
  assert.equal(lines.length,6)
})

test('Sample 4 waits for masked joins and removes timers',async t => {
  const {__crk:c} = await compiled(t,samples[4]+
    ['slow_primary','stubborn_primary'].map((provider,i) => `
case${i} : () -> Int needs Clock fails Timeout
case${i}() = with Quotes = ${provider} do
  _ = fetch_quote("ACME")
  Clock.now()
end`).join('\n'))
  assert.equal(c.run('case0'),1000n)
  assert.equal(c.run('case1'),30000n)
})

test('a deadline cancels waiting work, same-time wakes win and cleanup is joined',async t => {
  const {__crk:c} = await compiled(t,`bounded : Int -> Int needs Clock, Console fails Timeout
bounded(n) = Clock.timeout(seconds(1)) do
  ensure do
    Clock.wait(seconds(n))
    42
  cleanup status do
    Clock.wait(milliseconds(20))
    Console.print(show(status))
  end
end`)
  const lines = [], opts = { print:x => lines.push(x) }
  assert.equal(c.run('bounded',[1n],opts),42n)
  assert.throws(() => c.run('bounded',[2n],opts),e => e.value.tag === 'Timeout')
  assert.deepEqual(lines,['Completed','Cancelled'])
})

test('Sample 9 failure ownership survives nesting, retry, ensure and race',async t => {
  const {__crk:c} = await compiled(t,samples[9]+`
first : () -> Result(Int, Errors(A))
first() = probe(true, () -> 1)
second : () -> Result(Result(Int, Errors(A)), Errors(A))
second() = relay(true, () -> 1)
third : () -> Result(Result(Int, Errors(A)), Errors(A)) fails A
third() = relay(false, () -> fail A)
retry_case : () -> Int needs Console fails A
retry_case() = repeat_work(() -> fail A)
success : () -> Int fails A
success() = fallback(() -> fail A)
exhausted : () -> Result(Int, Errors(A)) fails A
exhausted() = all_fail(() -> fail A)`)
  assert.equal(c.show(c.run('first')),'Err(A)')
  assert.equal(c.show(c.run('second')),'Err(A)')
  const lines = []
  for (const name of ['third','retry_case','exhausted'])
    assert.throws(() => c.run(name,[],{print:s => lines.push(s)}),e => e.value?.tag === 'A' && !e.boundary)
  assert.equal(c.run('success'),7n)
  assert.deepEqual(lines,['failed','failed'])
})

test('exhausting the frame budget still runs cleanup at the minimum limit',async t => {
  const {__crk:c} = await compiled(t,`deep : Int -> Int
deep(0) = 0
deep(n) = 1 + deep(n - 1)
main : () -> Int needs Console
main() = ensure do
  deep(15)
cleanup status do
  Console.print(show(status))
end`)
  for (const maxFrames of [1,5]) {
    const lines = []
    assert.throws(() => c.run('main',[],{maxFrames,print:s => lines.push(s)}),/frame limit/)
    assert.deepEqual(lines,['Crashed'])
  }
})

test('child inherits depth and a defect joins a cancelled sibling before returning',async t => {
  const {__crk:c} = await compiled(t,`deep : Int -> Int
deep(0) = 0
deep(n) = 1 + deep(n - 1)
work : () -> Int needs Console, Clock
work() = ensure do
  race do
    ensure do
      Clock.wait(seconds(2))
      0
    cleanup status do
      Console.print(show(status))
    end
    deep(2)
  end
cleanup outer do
  Console.print(show(outer))
end
main : () -> Int needs Console, Clock
main() = 1 + work()`)
  const lines = []
  assert.throws(() => c.run('main',[],{maxFrames:3,print:x => lines.push(x)}),/frame limit/)
  assert.deepEqual(lines,['Cancelled','Crashed'])
})

test('queue ordering and cancellation apply to bounded traversal',async t => {
  const {__crk:c} = await compiled(t,`work : Int -> Int needs Clock, Console
work(n) = do
  Console.print(show(n))
  Clock.wait(milliseconds(n))
  Console.print("done " <> show(n))
  n
end
main : () -> List(Int) needs Clock, Console
main() = concurrent_limit([5, 1, 2], limit: 2, work)`)
  const log = []
  assert.deepEqual(c.run('main',[],{print:x => log.push(x)}),[5n,1n,2n])
  assert.deepEqual(log,['5','1','done 1','2','done 2','done 5'])
})

test('generic bodies dispatch through the selected evidence', async t => {
  const {main} = await compiled(t,samples[7]+`
lift : (f(a), a -> b) -> f(b) given Functor(f)
lift(xs, op) = map(xs, op)
main : () -> Box(Int)
main() = lift(Box(8), increment)`)
  assert.deepEqual(main(),{tag:'Box',args:[9n]})
})

test('state and service bindings stay with the writer of a block',async t => {
  const {main} = await compiled(t,`service Get do
  read : () -> Int
end
provider one : Get do
  read() = 1
end
provider two : Get do
  read() = 2
end
inside : (do () -> Int) -> Int
inside(work) = with Get = two do
  Get.read() + work()
end
main : () -> Int
main() = with Get = one do
  inside(Get.read)
end`)
  assert.equal(main(),3n)
})

test('run requires Show and distinguishes ordinary records from runtime shapes',async t => {
  const {file} = fixture(t,'main : () -> (Int -> Int)\nmain() = x -> x')
  const result = await command('run',file)
  assert.equal(result.status,2)
  assert.match(result.stderr[0],/Show/)
  writeFileSync(file,'type Weight = { units: Int }\nmain : () -> Weight\nmain() = { units: 42 }')
  assert.deepEqual((await command('run',file)).stdout,['{ units: 42 }'])
})

test('cold and warm workers keep the same tail-call budget',async t => {
  const { Worker } = await import('node:worker_threads')
  const {file} = fixture(t,`count : Int -> Int
count(0) = 42
count(n) = count(n - 1)
main : () -> Int
main() = count(25000)`)
  const url = pathToFileURL(build(file,{maxFrames:1}).path).href
  const program = `
    import {parentPort} from "node:worker_threads"
    import {main} from ${JSON.stringify(url)}
    parentPort.postMessage([main(),main()])
  `
  const worker = new Worker(new URL('data:text/javascript,'+encodeURIComponent(program)))
  t.after(() => worker.terminate())
  const values = await new Promise((resolve,reject) => {
    worker.once('message',resolve)
    worker.once('error',reject)
  })
  assert.deepEqual(values,[42n,42n])
})

test('a defect cancels siblings before the failing task waits in cleanup',async t => {
  const {__crk:c} = await compiled(t,`deep : Int -> Int
deep(0) = 0
deep(n) = 1 + deep(n - 1)
main : () -> Int needs Clock, Console
main() = race do
  ensure do
    deep(20)
  cleanup status do
    Clock.wait(milliseconds(5))
    Console.print(show(status))
  end
  do
    Console.print("must not start")
    2
  end
end`)
  const lines = []
  assert.throws(() => c.run('main',[],{maxFrames:6,print:s=>lines.push(s)}),/frame limit/)
  assert.deepEqual(lines,['Crashed'])
})

test('first defect survives a second defect in cleanup and outer cleanup runs',async t => {
  const {__crk:c} = await compiled(t,`main : () -> Unit needs Console
main() = ensure do
  ensure do
    Console.print("first")
  cleanup inner do
    Console.print("second")
  end
cleanup outer do
  Console.print(show(outer))
end`)
  const lines = []
  const print = s => { lines.push(s); if (s !== 'Crashed') throw new Error(s) }
  assert.throws(() => c.run('main',[],{print}),/first/)
  assert.deepEqual(lines,['first','second','Crashed'])
})

test('simulated timers distinguish adjacent instants beyond the safe number range',async t => {
  const {__crk:c} = await compiled(t,`main : () -> Int needs Clock
main() = do
  Clock.wait(milliseconds(9007199254740992))
  Clock.wait(milliseconds(1))
  Clock.now()
end`)
  assert.equal(c.run('main'),9007199254740993n)
})

test('providers use the whole supply at installation, independent of order and inner calls',async t => {
  const {main} = await compiled(t,`service A do read : () -> Int end
service B do read : () -> Int end
provider from_b : A needs B do read() = B.read() end
provider one : B do read() = 1 end
provider two : B do read() = 2 end
inner : () -> Int needs A
inner() = with B = two do A.read() end
main : () -> (Int, Int)
main() = (with A = from_b, B = one do inner() end, with B = one, A = from_b do inner() end)`)
  assert.deepEqual(main(),[1n,1n])
})

test('masked acquisition registers release before cancellation and skips a failed acquire',async t => {
  const {__crk:c} = await compiled(t,`error Unavailable
open : Bool -> Int needs Clock fails Unavailable
open(ok) = do
  Clock.wait(milliseconds(10))
  if ok then 42 else fail Unavailable
end
main : Bool -> Int needs Clock, Console fails Timeout, Unavailable
main(ok) = Clock.timeout(milliseconds(1)) do
  ensure handle = open(ok) do
    Console.print("entered")
    handle
  cleanup status do
    Clock.wait(milliseconds(1))
    Console.print(show(handle))
    Console.print(show(status))
    Console.print(show(Clock.now()))
  end
end`)
  const lines = [], opts = {print:s=>lines.push(s)}
  assert.throws(() => c.run('main',[true],opts),e=>e.value?.tag === 'Timeout')
  assert.deepEqual(lines,['42','Cancelled','11'])
  lines.length = 0
  assert.throws(() => c.run('main',[false],opts),e=>e.value?.tag === 'Unavailable')
  assert.deepEqual(lines,[])
})

test('cancelling a deep tree of deadline scopes stays off the host stack',async t => {
  const {__crk:c} = await compiled(t,`nested : Int -> Unit needs Clock fails Timeout
nested(0) = Clock.wait(seconds(10))
nested(n) = Clock.timeout(seconds(5)) do nested(n - 1) end
main : () -> Unit needs Clock fails Timeout
main() = Clock.timeout(milliseconds(1)) do nested(6000) end`)
  assert.throws(() => c.run('main'),e => e.value?.tag === 'Timeout')
})

test('Sample 8 keeps state across calls and isolates independent application scopes',async t => {
  const source = readFileSync(new URL('../examples/todos/Todos.crk',import.meta.url),'utf8')
  assert.equal(source,samples[8])
  const api = await compiled(t,source)
  const supply = {Store:api.in_memory}
  const a = await api.start(supply), b = await api.start(supply)
  const tea = (await a.add(' Buy tea ')).args[0]
  const text = api.encodeTodo(tea)
  assert.deepEqual(JSON.parse(text),{title:'Buy tea',id:'1',done:false})
  assert.deepEqual(api.decodeTodo(text),tea)
  assert.throws(()=>api.decodeTodo(text.replace('"1"','"01"')),TypeError)
  tea.title = 'changed'
  await a.add('Post letter')
  await a.toggle(1)
  assert.equal((await a.status()).args[0],'1 of 2 done')
  assert.equal((await b.status()).args[0],'0 of 0 done')
  assert.equal((await a.list_all()).args[0][0].title,'Buy tea')
  assert.deepEqual(await a.toggle(9),{tag:'Err',args:[{tag:'NotFound',args:[9n]}]})
  assert.equal((await a.add('   ')).args[0].tag,'TitleEmpty')
  await assert.rejects(a.toggle(1.5),TypeError)
  await assert.rejects(api.start({extra:1}),/Store.*extra/)
  await assert.rejects(api.start({Store:{}}),TypeError)
  await Promise.all([a.stop(),a.stop(),b.stop()])
  await assert.rejects(a.status(),{name:'CrkStopped'})
})

test('stop cancels waiting calls, joins release, and defects only end their call',async t => {
  const {file,out} = fixture(t,`module App export (sleepy, log, overflow)
sleepy : () -> Unit needs Clock, Console
sleepy() = ensure do
  Clock.wait(seconds(60))
cleanup status do
  Clock.wait(milliseconds(1))
  Console.print(show(status))
end
log : () -> Unit needs Console
log() = Console.print("alive")
deep : Int -> Int
deep(0) = 0
deep(n) = 1 + deep(n - 1)
overflow : () -> Int needs Console
overflow() = deep(20)`,'App')
  const {start} = await import(pathToFileURL(build(file).path))
  const r = await import(pathToFileURL(join(out,'crk_runtime.js')))
  const lines = []
  const app = await start({Clock:r.real_clock,Console:r.real_console},{maxFrames:5,print:s=>lines.push(s)})
  const cancelled = assert.rejects(app.sleepy(),r.CrkCancelled)
  await assert.rejects(app.overflow(),r.CrkDefect)
  assert.deepEqual(await app.log(),{tag:'Ok',args:[null]})
  await app.stop()
  assert.deepEqual(lines,['alive','Cancelled'])
  await cancelled
})

test('application supply validates transitive requirements, service identity and cycles',async t => {
  const api = await compiled(t,`module App export (A, B, from_b, from_a, fixed, query)
service A do read : () -> Int end
service B do read : () -> Int end
provider from_b : A needs B do read() = B.read() end
provider from_a : B needs A do read() = A.read() end
provider fixed : B do read() = 42 end
query : () -> Int needs A
query() = A.read()`)
  await assert.rejects(api.start({A:api.from_b}),/missing App.B/)
  await assert.rejects(api.start({A:api.from_b,B:api.from_a}),/cycle.*App.A.*App.B/)
  const app = await api.start({A:api.from_b,B:api.fixed})
  assert.deepEqual(await app.query(),{tag:'Ok',args:[42n]})
  await app.stop()
})

test('derived Json passes concrete nested types through generic evidence',async t=>{
  const {main} = await compiled(t,`type Row = { amount: Int }
encode_value : a -> Text given Json(a)
encode_value(x) = encode(x)
decode_value : Text -> Maybe(a) given Json(a)
decode_value(text) = decode(text)
main : () -> (Text, Maybe(List(Row)))
main() = do
  rows: List(Row) = [{amount: 9007199254740993}]
  text = encode_value(rows)
  (text, decode_value(text))
end`)
  assert.deepEqual(main(),['[{"amount":"9007199254740993"}]',{tag:'Some',args:[[{amount:9007199254740993n}]]}])
})

test('language Generate works outside verification and malformed JSON gives None',async t=>{
  const {main} = await compiled(t,`type Row = { amount: Int }
main : () -> (Row, Maybe(Int))
main() = (generate(seed: 7, size: 10), decode("123"))`)
  const [row,missing] = main()
  assert.equal(typeof row.amount,'bigint')
  assert.deepEqual(missing,{tag:'None',args:[]})
  assert.deepEqual(main()[0],row)
})

test('recursive equality, display and typed codecs work starting from a JSON collection',async t=>{
  const {main} = await compiled(t,`module Example export (main)
import Json

main : () -> Bool
main() = do
  pairs = [("x", Json.Array([Json.int(1), Json.Null]))]
  values = [Json.Object(pairs)]
  decoded: Maybe(List(Json.Value)) = decode(encode(values))
  expect_pairs = Json.as_object(Json.Object(pairs)) == Ok(pairs)
  expect_values = Json.as_array(Json.Array(values)) == Ok(values)
  expect_pairs and expect_values and decoded == Some(values) and text_length(show(values)) > 0
end`)
  assert.equal(main(),true)
})
