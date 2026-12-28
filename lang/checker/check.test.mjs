import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { check } from './check.mjs'

const samples = readFileSync(new URL('../SAMPLES.md',import.meta.url),'utf8')
const sample = n => samples.split('## ' + n + '.')[1].split('~~~elixir\n')[1].split('~~~')[0]
const blocks = sample(9)
const errors = 'error A\nerror B\n'
const run = errors + `run : (do () -> Int) -> Int
run(work) = work()
`
function rejects(source, reason) {
  assert.throws(() => check(source), e => e instanceof SyntaxError && reason.test(e.message))
}

test('check actual sample files without executing their claims', () => {
  assert.equal(check(sample(0)).definitions.length,2)
  assert.equal(check(sample(1)).tests.length,2)
  const box = check(sample(7))
  assert.deepEqual(box.evidence.map(x => x.key),['Functor/Box','Eq/Box','Chain/Box','Functor/Box','Eq/Box'])
  const report = check(blocks)
  assert.equal(report.tests.length,4)
  const find = id => report.definitions.find(d => d.name === id)
  assert.deepEqual(find('relay').fails,[])
  assert.deepEqual(find('repeat_work').needs,['Console'])
  assert.deepEqual(find('remaining').fails,['B'])
  assert.deepEqual(find('raise_one').fails,['A','B'])
})

test('three negative edits specified in Sample 9', () => {
  rejects(blocks.replace('if status == Failed then Console.print("failed") else ()','_ = work()\n    ()'),/cleanup/)
  rejects(blocks.replace('  Flag(false) -> ()\n',''),/omits fails Flag/)
  rejects(blocks.replace('  problem =','  xs = [A]\n  _ = append(xs, B)\n  problem ='),/expected A|expected Errors/)
})

test('forwarding preserves caller effects, never a locally catchable error', () => {
  check(blocks.replace('probe(false, () -> if local then fail A else work())',
    'if local then fail A else probe(false, work)'))
  rejects(blocks.replace('probe(false, () -> if local then fail A else work())',
    'probe(false, work)'),/no locally catchable/)
  rejects(run + 'outer : () -> Int\nouter() = run(() -> fail A)', /omits fails A/)
})

test('count an unused named service block, including its declared errors', () => {
  const program = errors + `service Db do
  read : () -> Int fails B
end
ignore : (do () -> Int) -> Int
ignore(_) = 0
outer : () -> Int needs Db fails B
outer() = ignore(Db.read)`
  const outer = check(program).definitions.at(-1)
  assert.deepEqual(outer.needs,['Db'])
  assert.deepEqual(outer.fails,['B'])
  rejects(program.replace(' needs Db',''),/omits needs Db/)
  rejects(program.replace('needs Db fails B','needs Db'),/omits fails B/)
})

test('blocks cannot escape, even through traversal or ordinary generics', () => {
  for (const expr of ['work','() -> work()','() -> sum(each([1], x -> work()))','identity(work)']) {
    rejects(run + `identity : a -> a
identity(x) = x
escape : (do () -> Int) -> (() -> Int)
escape(work) = ${expr}`, /block cannot escape/)
  }
  check(run + 'capture : (do () -> Int) -> Int\ncapture(work) = sum(each([1], x -> work()))')
})

test('ordinary value projection drops do', () => {
  const source = run + 'alias : () -> Int\nalias() = do\n  f = run\n  f(() -> 1)\nend'
  check(source)
  rejects(source.replace('-> 1','-> fail A'),/pure/)
})

test('cleanup cannot hide a call in a block argument', () => {
  rejects(run + `close : (do () -> Int) -> Int
close(work) = ensure do
  0
cleanup status do
  _ = run(() -> work())
  ()
end`,/cleanup/)
})

test('coverage retains sibling correlations and partial payloads', () => {
  const source = errors + `handle : ((Bool, Errors(A, B))) -> Unit fails A, B
handle(pair) = match pair do
  (true, A) -> ()
  (_, rest) -> fail rest
end`
  check(source)
  rejects(source.replace('fails A, B','fails B'),/omits fails A/)
  rejects(source.replace('(_, rest) -> fail rest','_ -> ()\n  _ -> ()'),/unreachable/)
  rejects(source.replace('  (_, rest) -> fail rest\n',''),/non-exhaustive/)
})

test('narrow inside Result and reject widening of existing containers', () => {
  check(errors + `f : Result(Int, Errors(A, B)) -> Int fails B
f(value) = match value do
  Ok(n) -> n
  Err(A) -> 0
  Err(other) -> fail other
end`)
  check(errors + 'f : () -> Result(Int, Errors(A, B))\nf() = Err(A)')
  for (const name of ['Result(Int, ','List(']) {
    rejects(errors + `f : ${name}Errors(A)) -> ${name}Errors(A, B))\nf(x) = x`,/expected/)
  }
})

test('direct joins are independent of argument order', () => {
  for (const expr of ['if flag then A else B','choose(flag, B, A)','choose(flag, A, B)']) {
    const result = check(blocks.replace('problem = choose(flag, A, B)','problem = ' + expr))
    assert.deepEqual(result.definitions.find(d => d.name === 'raise_one').fails,['A','B'])
  }
  check(errors + 'both : () -> List(Errors(B, A, A))\nboth() = [A, B]')
})

test('invalid signatures and implementation evidence are rejected', () => {
  for (const t of ['Int','a']) rejects(`f : (do ${t}) -> Int\nf(_) = 1`,/requires an arrow/)
  for (const t of ['Int','a','Errors(A)']) rejects(errors + `f : Errors(${t}) -> Int\nf(_) = 1`,/concrete error/)
  rejects(sample(7).replace(/implement Apply\(Box\)[\s\S]*?end\n/,''),/missing parent Apply/)
  rejects(sample(7) + 'implement Monad(Box) do\nend',/duplicate implementation/)
  rejects(sample(7).replace('Box(transform(value))','Box(value)'),/expected/)
})

test('nested calls leave the outer union bounds open', () => {
  for (const expression of ['pick(id(A),B)','pick(B,id(A))','[id(A),B]','[B,id(A)]']) {
    check(errors + `id : a -> a
id(x) = x
pick : (a,a) -> a
pick(x,y) = x
f : () -> Unit
f() = do
  _ = ${expression}
  ()
end`)
  }
})

test('Sample 4 counts clock, service, timeout and checks provider cells', () => {
  const quotes = sample(4)
  const f = check(quotes).definitions.find(d => d.name === 'fetch_quote')
  assert.deepEqual(f.needs.sort(),['Clock','Quotes'])
  assert.deepEqual(f.fails,['Timeout'])
  rejects(quotes.replace('needs Quotes, Clock','needs Quotes'),/omits needs Clock/)
  rejects(quotes.replace(' fails Timeout',''),/omits fails Timeout/)
  rejects(quotes.replace('state.put(status == Cancelled)','state.put(1)'),/expected Bool/)
})

test('a state read cannot outlive its supply via nested traversal', () => {
  rejects(`service Counter do
  reader : () -> (() -> Int)
end
provider counter : Counter do
  state : Int = 0
  reader() = () -> sum(each([1], x -> state.get()))
end`,/state outside/)
})

test('deferred bounds must still fit the declared result', () => {
  for (const expression of ['pick(A,B)','if flag then A else B']) {
    rejects(errors + `pick : (a,a) -> a
pick(x,y) = x
f : Bool -> Errors(A)
f(flag) = ${expression}`,/expected/)
  }
})

test('providers discharge services but keep declared failures and dependencies', () => {
  const source = errors + `service Db do
  read : () -> Int fails A
end
provider memory : Db needs Clock do
  read() = Clock.now()
end
f : () -> Int needs Clock fails A
f() = with Db = memory do
  Db.read()
end`
  check(source)
  rejects(source.replace('needs Clock fails A','needs Clock'),/omits fails A/)
  rejects(source.replace('needs Clock fails A','fails A'),/omits needs Clock/)
  rejects(source.replace('Db = memory','Db = memory, Db = memory'),/duplicate/)
})

test('an attempt inside a block can handle its own typed errors', () => {
  check(run + `f : () -> Int
f() = run(() -> match attempt do
  if true then 1 else fail A
end do
  Ok(n) -> n
  Err(A) -> 0
end)`)
})

test('error payloads cannot hide callbacks inside data', () => {
  rejects(`type Wrapped do
  Wrapped(Int -> Int)
end
error Invalid(Wrapped)`,/transparent data/)
})

test('attempt preserves service requirements and has invariant result errors', () => {
  const program = errors + `service Store do
  get : () -> Int fails A
end
read : () -> Result(Int, Errors(A)) needs Store
read() = attempt do Store.get() end`
  check(program)
  rejects(program.replace(' needs Store',''),/omits needs Store/)
  rejects(program.replace('Errors(A)','Errors(A,B)'),/expected/)
})

test('CLI checks independent files and reports a failing location', async () => {
  const { main } = await import('./cli.mjs')
  const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const dir = mkdtempSync(join(tmpdir(),'crk-test-'))
  try {
    const good = join(dir,'good.crk')
    const bad = join(dir,'bad.crk')
    writeFileSync(good,blocks)
    writeFileSync(bad,'f : () -> Int\nf() = true\n')
    const stdout = [], stderr = []
    const output = { log:s => stdout.push(s), error:s => stderr.push(s) }
    assert.equal(main([good],output),0)
    assert.equal(main([good,bad],output),1)
    assert.equal(JSON.parse(stdout[1]).tests.length,4)
    assert.match(stderr[0],/bad\.crk:2:7: expected Int, found Bool/)
  } finally {
    rmSync(dir,{recursive:true})
  }
})

test('check unused dependencies, cycles and self-calls hidden by supplies',() => {
  const defs = `service A do read : () -> Int end
service B do read : () -> Int end
provider from_b : A needs B do read() = B.read() end
provider from_a : B needs A do read() = A.read() end
provider zero : A do read() = 0 end
`
  rejects(defs+'test "unused" with A = from_b do expect true end',/missing test supply B/)
  rejects(defs+'test "cycle" with A = from_b, B = from_a do expect true end',/cyclic supply/)
  rejects(defs+'provider bad : A do read() = with A = zero do A.read() end end',/own service/)
})

test('service contract filters are pure and cannot observe test-only state',() => {
  const law = filter => `service Gate do
  open : () -> Bool
  law "gate" for x: Bool when ${filter} do expect Gate.open() end
end`
  rejects(law('Gate.open()'),/pure filter/)
  rejects(law('pending_children() == 0'),/unknown name/)
  check(law('x'))
})

test('reserve generated names only when generating an application or codec',() => {
  check('module A export (stop)\nstop : Int\nstop = 1')
  rejects('module A export (stop, now)\nstop : Int\nstop = 1\nnow : () -> Int needs Clock\nnow() = Clock.now()',/stop.*application/)
  rejects('module A export (T(..), encodeT)\ntype T do T end\nencodeT : Int\nencodeT = 1',/encodeT.*codec/)
})

test('foreign calls require monomorphic transparent arguments and results',() => {
  for (const sig of ['a -> a','(Int -> Int) -> Int','Int -> Secret','Int']) {
    rejects('opaque type Secret do Secret(Int) end\nforeign "./local.js" do read : '+sig+' needs Js fails JsError, BadData end',/concrete transparent/)
  }
})

test('reject implementations with unexecutable law binders or comparisons during checking',()=>{
  const source = `opaque type Secret do Secret(Int) end
interface Identity(a) do
  keep : a -> a
  law "keeps values" for x: a do expect keep(x) == x end
end
implement Identity(Secret) do keep(x) = x end`
  rejects(source,/keeps values.*Generate.*Secret/)
  const generated = source+'\nimplement Generate(Secret) do generate(s,n) = Secret(s) end'
  rejects(generated,/keeps values.*Observe.*Secret/)
  check(generated+'\nimplement Observe(Secret) do same(Secret(a),Secret(b),s,n) = a == b end')
  rejects('law "function equality" for f: Int -> Int do expect f == f end',/function equality.*Observe.*Fn/)
})

test('an effect in a pure slot identifies the parameter and both alternatives',()=>{
  rejects('f : () -> List(Unit) needs Console\nf() = map(["hi"], Console.print)',/parameter #2 of map.*each.*match/)
})

test('derivation starting at a collection reuses a transparent recursive field',()=>{
  const tree = `type Tree do
  Tip(Int)
  Branch(List(Tree))
end
`
  const source = tree+`same_trees : (List(Tree), List(Tree)) -> Bool
same_trees(x, y) = x == y
render : List(Tree) -> Text
render(xs) = show(xs)
wire : List(Tree) -> Text
wire(xs) = encode(xs)
random_tree : () -> List(Tree)
random_tree() = generate(seed: 3, size: 2)
`
  const {evidence} = check(source)
  for (const id of ['Eq','Show','Json','Generate']) {
    const proof = evidence.find(e=>e.key===id+'/List')
    assert.equal(proof.dependencies[0].dependencies[1].key,proof.key)
    assert.ok(proof.dependencies[0].dependencies[1].recursive)
  }
  const ask = 'same_trees : List(Tree) -> Bool\nsame_trees(xs) = xs == xs'
  rejects(tree.replace('Tip(Int)','Tip(Int -> Int)')+ask,/no evidence for Eq/)
  rejects(tree.replace('Branch(List(Tree))','Branch(List(Tree), Int -> Int)')+ask,/no evidence for Eq/)
  rejects(tree.replace('type Tree','opaque type Tree')+ask,/no evidence for Eq/)
})

test('a recursive argument change cannot hide a function field or an explicit evidence cycle',()=>{
  rejects(`type Tree(a) do
  Leaf(a)
  More(Tree(Int -> Int))
end
same_tree : Tree(Int) -> Bool
same_tree(t) = t == t`,/no evidence for Eq/)
  rejects(`opaque type Box(a) do Box(a) end
implement Eq(Box(a)) given Eq(a) do equal(Box(x), Box(y)) = x == y end
type Tree do
  Tip
  Branch(Box(Tree))
end
same_tree : Tree -> Bool
same_tree(t) = t == t`,/cyclic evidence/)
})

test('growing recursive arguments require a valid general rule and concrete evidence',()=>{
  const source = `type Tree(a) do
  Leaf(a)
  More(Tree(List(a)))
end
same_tree : Tree(Int) -> Bool
same_tree(t) = t == t`
  check(source)
  check(source.replace('Tree(List(a))','Tree(List(Int))'))
  check(source.replace('Tree(Int) ->','Tree(Tree(Int)) ->'))
  check(`type Tree(a, b) do
  Leaf(a)
  More(Tree(b, List(a)))
end
same_tree : Tree(Int, Text) -> Bool
same_tree(t) = t == t`)
  rejects(source.replace('List(a)','List(a -> a)'),/no evidence for Eq/)
  rejects(`opaque type Box(a) do Box(a) end
implement Eq(Box(a)) given Ord(a) do equal(Box(x), Box(y)) = x == y end
`+source.replace('Leaf(a)','Leaf(Box(a))'),/no evidence for Ord/)
  check(`opaque type Box(a) do Box(a) end
implement Generate(Box(a)) given Generate(a) do
  generate(s, n) = Box(generate(seed: s, size: n))
end
implement Eq(Box(a)) given Eq(a) do equal(Box(x), Box(y)) = x == y end
type Tree(a) do Leaf(a) end
same_tree : Tree(Box(Tree(Int))) -> Bool
same_tree(t) = t == t`)
})
