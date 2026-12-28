import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { check } from '../checker/check.mjs'
import { build } from './build.mjs'
import { cli } from './cli.mjs'
import { verify } from '../verify/runner.mjs'

function project(t,files = {}) {
  const dir = mkdtempSync(join(tmpdir(),'crk-modules-'))
  t.after(() => rmSync(dir,{recursive:true,force:true}))
  const write = (name,text) => {
    const path = join(dir,name+'.crk')
    mkdirSync(dirname(path),{recursive:true})
    writeFileSync(path,text)
    return path
  }
  for (const [name,text] of Object.entries(files)) write(name,text)
  return {dir,write,check:source => check(source,{filename:join(dir,'input.crk'),tree:true}),
    run:async source => (await import(pathToFileURL(build(write('input',source)).path))).main()}
}

test('Samples 2, 3 and 6 form one checked project and Orders runs with its dependency',async () => {
  const programs = [...readFileSync(new URL('../SAMPLES.md',import.meta.url),'utf8')
    .matchAll(/~~~elixir\n([\s\S]*?)~~~/g)].map(m => m[1])
  const path = name => fileURLToPath(new URL('../examples/shop/'+name+'.crk',import.meta.url))
  for (const [i,name] of [[2,'Shopping'],[3,'Orders'],[6,'StripeAdapter']]) {
    assert.equal(readFileSync(path(name),'utf8'),programs[i])
    assert.equal(check(programs[i],{filename:path(name)}).tests.length,{2:1,3:5,6:6}[i])
    assert.equal(await cli(['roundtrip',path(name)],{log(){},error:assert.fail}),0)
  }
  const r = await verify(path('Orders'),{cases:10})
  assert.equal(r.ok,true)
  assert.equal(r.checks.filter(c => c.status === 'Passed').length,5)
  assert.throws(() => build(path('StripeAdapter')),/stripe.js.*create_charge/)
})

test('qualified references, named exports, separate modules and ordered paths',async t => {
  const {dir,write} = project(t,{
    'lib/Numbers':`module Numbers export (N(..), unwrap, answer)
type N do N(Int) end
unwrap : N -> Int
unwrap(N(n)) = n
hidden : Int
hidden = 42
answer : N
answer = N(hidden)`,
    'other/Numbers':'module Numbers export ()'
  })
  const file = write('Start',`module Start export (main)
import Numbers
main : () -> Int
main() = Numbers.unwrap(Numbers.answer)`)
  const args = ['--path',join(dir,'lib'),'--path',join(dir,'other'),file]
  const log = []
  assert.equal(await cli(['run',...args],{log:x=>log.push(x),error:assert.fail}),0)
  assert.deepEqual(log,['42'])
  const result = build(file,{paths:[join(dir,'lib')]})
  assert.match(readFileSync(result.path,'utf8'),/from ".\/Numbers.js"/)
  const dep = await import(pathToFileURL(join(dir,'out/Numbers.js')))
  assert.equal(dep.hidden,undefined)
  assert.equal(dep.unwrap({tag:'N',args:[4]}),4n)
  assert.match(readFileSync(join(dir,'out/Numbers.d.ts'),'utf8'),/readonly tag: "N"/)
})

test('explicit lists, private names and hidden representations',t => {
  const p = project(t,{A:`module A export (T, R, make, get)
type T do Secret(Int) end
type R = { n: Int }
make : Int -> T
make(n) = Secret(n)
get : () -> R
get() = { n: 1 }
hidden : Int
hidden = 42`})
  for (const body of [
    'import A (T(..))','import A (hidden)','import A\nx : Int\nx = A.hidden',
    'import A\nx : A.T\nx = make(1)','import A\nx : A.T\nx = A.Secret(1)',
    'import A\nx : Int\nx = A.get().n','import A\nx : A.R\nx = { n: 1 }',
    'import A\nf : A.R -> Int\nf({ n: k }) = k',
    'import A (make)\nf : Int -> Int\nf(make) = make'
  ]) assert.throws(() => p.check(body),SyntaxError,body)
  p.check('import A (make, T)\nx : T\nx = make(1)')
})

test('reject malformed headers, cycles, private signature types and collisions',t => {
  const p = project(t,{A:'module A export (x)\nx : Int\nx = 2',B:'module B export (x)\nx : Int\nx = 3',
    C:'module C export ()\nimport D',D:'module D export ()\nimport C',Wrong:'module Other export ()'})
  for (const s of ['import A (x)\nimport B (x)','import A (x)\nx : Int\nx = 9',
    'import A\nservice A do f : () -> Int end','import Wrong','import C','import Missing',
    'x : Int\nx = 1\nimport A','import A\nmodule Bad export ()'])
    assert.throws(() => p.check(s),SyntaxError,s)
  assert.throws(() => check('module A export (x)\ntype T do T end\nx : T\nx = T'),/private type/)
  assert.throws(() => check('module A export (T(..))\nopaque type T do T end'),/hidden/)
})

test('a diamond shares one module and preserves distinct same-spelling errors',async t => {
  const p = project(t,{Base:'module Base export (k)\nk : Int\nk = 21\ntest "once" do expect k == 21 end',
    A:'module A export (Oops, f)\nimport Base\nerror Oops\nf : () -> Int fails Oops\nf() = Base.k',
    B:'module B export (Oops, f)\nimport Base\nerror Oops\nf : () -> Int fails Oops\nf() = Base.k'})
  const source = `import A
import B
main : () -> Int fails A.Oops, B.Oops
main() = A.f() + B.f()`
  assert.throws(() => p.check(source.replace(', B.Oops','')),/omits fails/)
  assert.equal((await p.run(source)).args[0],42n)
  const r = await verify(p.write('input',source),{cases:3})
  assert.equal(r.checks.filter(c => c.name === 'once').length,1)
})

test('qualified service calls and imported providers use the same identity',async t => {
  const p = project(t,{Api:`module Api export (Reader, fixed)
service Reader do read : () -> Int end
provider fixed : Reader do read() = 42 end`})
  assert.equal(await p.run(`import Api
fetch : () -> Int needs Api.Reader
fetch() = Api.Reader.read()
main : () -> Int
main() = with Api.Reader = Api.fixed do fetch() end`),42n)
})

test('a local can shadow a prelude operation without hiding its qualifier',async t => {
  const p = project(t)
  assert.equal(await p.run(`f : Int -> Int
f(count) = count + Prelude.count([1,2], x -> x > 1)
main : () -> Int
main() = f(41)`),42n)
})

test('interface operations and laws cross module boundaries, orphan implementations do not',async t => {
  const p = project(t,{Ops:`module Ops export (Flip)
interface Flip(a) do
  flip : a -> a
  law "twice" for x: a do expect flip(flip(x)) == x end
end`,Data:`module Data export (Bit(..))
import Ops
type Bit do
  Yes
  No
end
implement Ops.Flip(Bit) do
  flip(Yes) = No
  flip(No) = Yes
end`})
  const source = `import Ops (Flip)
import Data (Bit(..))
main : () -> Bool
main() = flip(Yes) == No`
  assert.equal(await p.run(source),true)
  const report = await verify(p.write('input',source),{cases:4})
  assert.equal(report.checks.find(c => c.name.endsWith('twice')).status,'Exhaustive')
  assert.throws(() => p.check(source+'\nimplement Flip(Bit) do flip(x) = x end'),/must own/)
})

test('short and qualified error tags depend on the declared union at each boundary',async t => {
  const p = project(t,{A:'module A export (Oops)\nerror Oops',B:'module B export (Oops)\nerror Oops'})
  const file = p.write('Entry',`module Entry export (wide, narrow, echo)
import A
import B
wide : () -> Int fails A.Oops, B.Oops
wide() = fail B.Oops
narrow : () -> Int fails B.Oops
narrow() = fail B.Oops
echo : List(Errors(A.Oops, B.Oops)) -> List(Errors(A.Oops, B.Oops))
echo(xs) = xs`)
  const {path} = build(file)
  const api = await import(pathToFileURL(path))
  assert.equal(api.wide().args[0].tag,'B.Oops')
  assert.equal(api.narrow().args[0].tag,'Oops')
  const row = [{tag:'A.Oops',args:[]},{tag:'B.Oops',args:[]}]
  assert.deepEqual(api.echo(row),row)
  assert.throws(() => api.echo([{tag:'Oops',args:[]}]),TypeError)
  assert.match(readFileSync(join(p.dir,'out/Entry.d.ts'),'utf8'),/readonly tag: "A.Oops"/)
})

test('replay tracks dependency edits and mutation preserves the import search path',async t => {
  const p = project(t,{'lib/A':'module A export (n)\nn : Int\nn = 2'})
  const file = p.write('input',`import A
add : Int -> Int
add(x) = x + A.n
test "answer" do expect add(40) == 42 end`)
  const options = {paths:[join(p.dir,'lib')],cases:4}
  const { mutate } = await import('../verify/mutate.mjs')
  const result = await mutate(file,options)
  assert.ok(result.checks.some(c => c.status === 'Killed'))
  p.write('lib/A','module A export (n)\nn : Int\nn = 1')
  const {replay} = (await verify(file,options)).checks[0]
  assert.ok(replay)
  assert.equal((await verify(file,{replay})).checks[0].status,'Failed')
  p.write('lib/A','module A export (n)\nn : Int\nn = 0')
  await assert.rejects(verify(file,{replay}),/revision mismatch/)
})

test('a duplicate physical module name is rejected across import directories',t => {
  const p = project(t,{'a/Left':'module Left export ()\nimport Shared','b/Right':'module Right export ()\nimport Shared',
    'a/Shared':'module Shared export ()','b/Shared':'module Shared export ()'})
  assert.throws(() => check('import Left\nimport Right',{filename:join(p.dir,'input.crk'),
    paths:['a','b'].map(s => join(p.dir,s))}),/duplicate module Shared/)
})

test('a shadowed prelude function has a diagnostic and remains explicitly callable',async t => {
  const p = project(t,{Local:'module Local export (count)\ncount : Int -> Int\ncount(n) = n'})
  const header = 'import Local (count)\nmain : () -> Int\nmain() = '
  assert.throws(() => p.check(header+'count([1], x -> true)'),/hides Prelude.count/)
  assert.equal(await p.run(header+'count(41) + Prelude.count([1], x -> true)'),42n)
})
