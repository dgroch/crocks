import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync,writeFileSync,rmSync,mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { verify } from './runner.mjs'
import { isolated } from './watch.mjs'
import { mutate } from './mutate.mjs'
import { cli } from '../compiler/cli.mjs'

const programs = [...readFileSync(new URL('../SAMPLES.md',import.meta.url),'utf8')
  .matchAll(/~~~elixir\n([\s\S]*?)~~~/g)].map(m => m[1])
const quick = {cases:6,draws:60,seed:3}
function file(t,source) {
  const dir = mkdtempSync(join(tmpdir(),'crk-suite-'))
  t.after(() => rmSync(dir,{recursive:true,force:true}))
  const path = join(dir,(source.match(/^module (\w+)/)?.[1] || 'input')+'.crk')
  writeFileSync(path,source)
  return path
}
const local = r => r.checks.filter(c => !c.builtin)
test('Sample 7 checks the example and all 23 automatic obligations',async t => {
  assert.equal(readFileSync(new URL('../examples/box.crk',import.meta.url),'utf8'),programs[7])
  const report = await verify(file(t,programs[7]))
  assert.equal(report.ok,true)
  const jobs = local(report)
  assert.equal(jobs.length,24)
  assert.equal(jobs[0].status,'Passed')
  assert.equal(jobs.filter(c => c.status === 'Exhaustive').length,4)
  assert.equal(jobs.find(c => c.name === 'Eq(Box(Bool)) transitivity').accepted,8)
  assert.equal(jobs.filter(c => c.status === 'Sampled' && c.accepted === 1000).length,19)
  const without = await verify(file(t,programs[7].split('test "compose')[0]),quick)
  assert.deepEqual(local(without).map(x => x.name),jobs.slice(1).map(x => x.name))
})

for (const i of [1,2,4,5,8,9]) test('run the checks in Sample '+i,async t => {
  const result = await verify(file(t,programs[i]),quick)
  assert.equal(result.ok,true)
  assert.ok(local(result).some(c => c.status === 'Passed'))
  if (i === 8) assert.equal(local(result).filter(c => c.name.startsWith('Store[') && c.accepted === 6).length,2)
})

test('an omitted expect is a static error',async t => {
  await assert.rejects(verify(file(t,'test "empty" do () end'),quick),/top-level expect/)
})

test('filters do not count as successes and empty domains block',async t => {
  const result = await verify(file(t,`law "one" for x: Bool when x do
  expect x
end
law "none" for x: Int when false do
  expect false
end`),quick)
  const [one,none] = local(result)
  assert.deepEqual([one.status,one.generated,one.rejected,one.accepted],['Exhaustive',2,1,1])
  assert.deepEqual([none.status,none.rejected,none.accepted],['Incomplete',60,0])
  assert.equal(result.ok,false)
})

test('shrinking respects the filter and claim, replay rejects edits',async t => {
  const path = file(t,`law "positive" for x: Int when x > 0 do
  expect x > 0
  expect x < 0
end`)
  const [failure] = local(await verify(path,{...quick,seed:1}))
  assert.equal(failure.claim,2)
  assert.deepEqual(failure.smallest,['1n'])
  assert.ok(failure.path.length)
  const replay = await verify(path,{replay:failure.replay})
  assert.equal(replay.checks.length,1)
  assert.equal(replay.checks[0].replay,failure.replay)
  writeFileSync(path,'# changed\n',{flag:'a'})
  await assert.rejects(verify(path,{replay:failure.replay}),/revision mismatch/)
})

test('returns a distinct blocking timeout for busy code',async t => {
  const r = await isolated(file(t,`loop : () -> Bool
loop() = loop()
test "busy" do
  expect loop()
end`),{...quick,timeout:600})
  assert.equal(r.ok,false)
  assert.equal(r.checks.at(-1).status,'Timed out')
})

test('Foldable content catches discarded elements even when fold agreement passes',async t => {
  const report = await verify(file(t,`type Bag(a) do
  Bag(a)
end
implement Foldable(Bag) do
  fold(Bag(x), z, f) = z
end`),quick)
  const [agreement,content] = local(report)
  assert.equal(agreement.status,'Sampled')
  assert.equal(content.status,'Failed')
  assert.equal(content.name,'Foldable(Bag) content')
})

test('claims stop on the first mismatch and typed failures are observable',async t => {
  const result = await verify(file(t,`error Bad(Int)
bad : () -> Unit fails Bad
bad() = fail Bad(1)
test "observed" do
  expect bad() fails Bad(_)
  expect bad() fails Bad(2)
  expect false
end
test "unexpected" do
  expect bad() succeeds
end`),quick)
  const [a,b] = local(result)
  assert.equal(a.status,'Failed')
  assert.equal(a.claim,2)
  assert.equal(b.status,'Failed')
  assert.match(b.reason,/Bad\(1\)/)
})

test('mutations run in isolation and leave source unchanged',async t => {
  const source = `add : (Int, Int) -> Int
add(x,y) = x + y
unused : Int -> Int
unused(n) = n * 3
test "sum" do
  expect add(2,3) == 5
end`
  const path = file(t,source)
  const report = await mutate(path,quick)
  assert.ok(report.checks.some(c => c.status === 'Killed'))
  assert.ok(report.checks.some(c => c.status === 'Survived' && c.passed.includes('sum')))
  assert.ok(report.checks.some(c => c.status === 'Uncovered'))
  assert.equal(readFileSync(path,'utf8'),source)
  await assert.rejects(mutate(path,{integration:true}),/simulated/)
})

test('CLI exposes JSON and separates integration tests',async t => {
  const path = file(t,`test "ordinary" do expect true end
integration test "external" do expect false end`)
  const logs = []
  const output = {log:s => logs.push(JSON.parse(s)),error:assert.fail}
  const args = ['verify',path,'--json','--cases','2']
  assert.equal(await cli(args,output),0)
  assert.equal(await cli([...args,'--integration'],output),1)
  assert.equal(local(logs[0])[0].name,'ordinary')
  assert.equal(logs[1].checks[0].name,'external')
})

test('custom interface laws run without a call site',async t => {
  const result = await verify(file(t,`interface Flip(a) do
  flip : a -> a
  law "involution" for x: a do
    expect flip(flip(x)) == x
  end
end
implement Flip(Bool) do
  flip(x) = false
end`),quick)
  const [bad] = local(result)
  assert.equal(bad.name,'Flip(Bool) involution')
  assert.equal(bad.status,'Failed')
  assert.deepEqual(bad.original,[true])
})

test('opaque laws use supplied Generate and Observe',async t => {
  const source = `opaque type Token do
  Token(Int)
end
implement Generate(Token) do
  generate(s, n) = Token(s)
end
implement Observe(Token) do
  same(x,y,s,n) = true
end
law "opaque" for x: Token, y: Token do
  expect x == y
end`
  const result = await verify(file(t,source),quick)
  assert.equal(result.ok,true)
  assert.equal(local(result)[0].accepted,quick.cases)
  const broken = await verify(file(t,source.replace('= true','= false')),quick)
  assert.equal(local(broken)[0].status,'Failed')
  assert.equal(local(broken)[0].probe,local(broken)[0].seed)
})

test('a frame budget is incomplete, never an expected typed failure',async t => {
  const r = await verify(file(t,`error Bad
deep : Int -> Int fails Bad
deep(0) = fail Bad
deep(n) = deep(n - 1) + 1
test "limited" do
  expect deep(10) fails Bad
end`),{...quick,maxFrames:4})
  assert.equal(local(r)[0].status,'Incomplete')
  assert.equal(r.ok,false)
})

test('warnings for absent contracts stay nonblocking',async t => {
  const source = programs[8].replace('contract Store with Store = in_memory','')
  const result = await verify(file(t,source),quick)
  assert.ok(local(result).some(c => c.name === 'in_memory' && c.status === 'Not covered'))
  assert.equal(result.ok,true)
})

test('the CLI refuses to replay against different source',async t => {
  const path = file(t,'test "failing" do expect false end')
  const [bad] = local(await verify(path,quick))
  writeFileSync(path,'test "fixed" do expect true end')
  let error
  assert.equal(await cli(['replay',bad.replay],{error:s => { error = s }}),2)
  assert.match(error,/revision mismatch/)
})

test('a file without local checks reports uncovered mutants',async t => {
  const report = await mutate(file(t,programs[0]),quick)
  assert.ok(report.checks.length > 0)
  assert.ok(report.checks.every(c => c.status === 'Uncovered'))
})

test('integration tests use a real clock, ordinary checks start at zero',async t => {
  const path = file(t,`test "simulated" do expect Clock.now() == 0 end
integration test "real" do
  Clock.wait(milliseconds(1))
  expect Clock.now() > 1000000000000
end`)
  assert.equal((await verify(path,quick)).ok,true)
  const r = await verify(path,{...quick,integration:true})
  assert.equal(r.ok,true)
  assert.match(r.schedule,/real clock/)
})

test('stock rollback is joined, and a broken release fails the contract and cancellation example',async t => {
  const stock = readFileSync(new URL('../examples/stock.crk',import.meta.url),'utf8')
  const config = {cases:20,draws:300}
  const good = await verify(file(t,stock),config)
  assert.equal(good.ok,true)
  assert.deepEqual(local(good).map(c=>c.status),['Sampled','Passed','Passed'])
  const bad = await verify(file(t,stock.replace('state.get() + n','state.get() - n')),config)
  assert.deepEqual(local(bad).map(c=>c.status),['Failed','Failed','Passed'])
})

test('retry joins cleanup before its delay and shares the surrounding provider cell',async t => {
  const r = await verify(file(t,`error Busy
service Server do send : () -> Int fails Busy end
provider flaky : Server needs Console do
  state : Int = 0
  send() = ensure do
    state.put(state.get() + 1)
    if state.get() < 3 then fail Busy else state.get()
  cleanup status do
    Console.print(show(status))
  end
end
test "third try" with Server = flaky do
  expect retry(attempts(3), delay: milliseconds(7)) do Server.send() end == 3
  expect Clock.now() == 14
  expect snapshot(Server) == 3
  expect snapshot(Console) == ["Failed", "Failed", "Completed"]
end`),quick)
  assert.equal(r.ok,true)
})

test('a delayed charge failure joins the sibling and its cleanup before the caller resumes',async t => {
  const path = file(t,`error Declined
service Payments do charge : Int -> Int fails Declined end
provider delayed : Payments needs Clock do
  state : List(Text) = []
  charge(n) = ensure do
    state.put(append(state.get(), show(n)))
    Clock.wait(milliseconds(n))
    if n == 1 then fail Declined else n
  cleanup status do
    Clock.wait(milliseconds(2))
    state.put(append(state.get(), show(status)))
  end
end
test "both started" with Payments = delayed do
  expect concurrent([1, 20], Payments.charge) fails Declined
  expect snapshot(Payments) == ["1", "20", "Failed", "Cancelled"]
  expect Clock.now() == 5
  expect pending_children() == 0
end`)
  const result = await verify(path,quick)
  assert.equal(result.ok,true)
})

test('mutation swaps compound arguments and reports individual surviving claims',async t=>{
  const path = file(t,`difference : (Int, Int) -> Int
difference(x,y) = x - y
score : Int -> Int
score(x) = difference(x + 1, 5)
test "scores" do
  expect score(4) == 0
  expect score(6) == 2
end`)
  const report = await mutate(path,quick)
  const swap = report.checks.find(c=>c.name.startsWith('score ') && c.name.includes('swap arguments'))
  assert.equal(swap.status,'Killed')
  assert.deepEqual(swap.claims,[{check:'scores',claim:1,passed:1,failed:0},{check:'scores',claim:2,passed:0,failed:1}])
})
