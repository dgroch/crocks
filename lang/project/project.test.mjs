import test from 'node:test'
import assert from 'node:assert/strict'
import { closeSync, openSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { execFileSync } from 'node:child_process'
import { cli } from '../compiler/cli.mjs'
import { build } from '../compiler/build.mjs'
import { init, project } from './project.mjs'
import { buildProject } from './build.mjs'

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(),'crk-project-'))
  t.after(()=>rmSync(root,{force:true,recursive:true}))
  const file = name => join(root,name)
  const write = (name,text) => {
    mkdirSync(dirname(file(name)),{recursive:true})
    writeFileSync(file(name),text)
  }
  return {root,file,write}
}
async function run(...args) {
  const lines = []
  const status = await cli([...args,'--json'],{log:s=>lines.push(s),error:assert.fail})
  assert.equal(lines.length,1)
  const result = JSON.parse(lines[0])
  assert.equal(result.status,status)
  return result
}

test('a new project works from subdirectories and init never overwrites user source',async t=>{
  const {file,root} = fixture(t)
  assert.equal((await run('init',root)).manifest,file('crk.json'))
  assert.throws(()=>init(root),/overwrite/)
  const out = openSync(file('stdout'),'w')
  try {
    execFileSync(process.execPath,[fileURLToPath(new URL('../crk',import.meta.url)),'run'],
      {cwd:file('src'),stdio:['ignore',out,'inherit']})
  } finally { closeSync(out) }
  assert.equal(readFileSync(file('stdout'),'utf8'),'42\n')
  for (const cmd of ['check','roundtrip','build']) {
    const result = await run(cmd,'--project',file('crk.json'))
    assert.equal(result.ok,true)
    assert.equal(result.modules.length,1)
  }
  assert.equal((await run('run',root)).result,'42')
  const result = await run('verify',root,'--cases','5','--all','--fresh')
  assert.equal(result.ok,true)
  assert.ok(result.results[0].checks.some(c=>c.name.includes('twice')))
})

test('independent roots share one stable link for an explicitly imported leaf',async t=>{
  const {root,file,write} = fixture(t)
  write('crk.json',JSON.stringify({version:1,source:'app',paths:['lib'],out:'client/out'}))
  write('lib/Weight.crk','module Weight export (grams)\ngrams : Int -> Int\ngrams(x) = x * 1000')
  write('app/Box.crk','module Box export (box)\nimport Weight\nbox : () -> Int\nbox() = Weight.grams(3)')
  write('app/ui/Screen.crk','module Screen export (total)\nimport Weight (grams)\ntotal : () -> Int\ntotal() = grams(1)')
  write('app/Bag.crk','module Bag export (bag____size)\nimport Box\nbag____size : () -> Int\nbag____size() = Box.box()')
  const first = buildProject(root)
  assert.equal(first.modules.length,4)
  assert.deepEqual(first.entries,[file('app/Bag.crk'),file('app/ui/Screen.crk')])
  assert.equal(first.written.length,10)
  for (const [id,fn,expected] of [['Bag','bag____size',3000n],['Screen','total',1000n],['Weight','grams',2000n]]) {
    const code = await import(pathToFileURL(join(first.out,id+'.js')))
    assert.equal(code[fn](...(id === 'Weight' ? [2] : [])),expected)
  }
  assert.deepEqual(buildProject(root).unchanged,first.written)
  write('lib/Weight.crk','module Weight export (grams)\ngrams : Int -> Int\ngrams(x) = x * 2')
  assert.deepEqual(buildProject(root).written,['Weight.js'])
  assert.throws(()=>build(file('lib/Weight.crk'),{out:first.out}),/managed project output/)
})

test('failed checks and collisions leave artifacts intact and stale cleanup honours ownership',async t=>{
  const {root,file,write} = fixture(t)
  init(root)
  write('src/Other.crk','module Other export ()')
  buildProject(root)
  write('generated/manual.js','// hand written')
  const before = readFileSync(file('generated/Main.js'),'utf8')
  const program = readFileSync(file('src/Main.crk'),'utf8')
  write('src/Main.crk',program.replace('twice(21)','true'))
  assert.equal((await run('build',root)).ok,false)
  assert.equal(readFileSync(file('generated/Main.js'),'utf8'),before)
  write('src/Main.crk',program)
  rmSync(file('src/Other.crk'))
  assert.deepEqual(buildProject(root).removed,['Other.js','Other.d.ts'])
  assert.equal(readFileSync(file('generated/manual.js'),'utf8'),'// hand written')
  write('generated/Main.js','local change')
  assert.throws(()=>buildProject(root),/modified file/)
  assert.equal(readFileSync(file('generated/Main.js'),'utf8'),'local change')
})

test('discovery reports cycles, duplicate names and invalid configuration',async t=>{
  const {root,write} = fixture(t)
  write('crk.json','{"version":1,"entry":"a"}')
  assert.throws(()=>project(root),/unknown setting/)
  write('crk.json','{"version":1,"out":"src"}')
  assert.throws(()=>project(root),/dedicated output/)
  write('crk.json','{"version":1}')
  write('src/A.crk','module A export ()\nimport B')
  write('src/B.crk','module B export ()\nimport A')
  assert.match((await run('build',root)).diagnostics[0].message,/A -> B -> A/)
  write('src/B.crk','module B export ()')
  write('src/ui/B.crk','module B export ()')
  assert.throws(()=>buildProject(root),/duplicate module B/)
})

test('project check never executes foreign modules, and a failing adapter prevents partial builds',async t=>{
  const {root,file,write} = fixture(t)
  init(root)
  write('src/Client.crk',`module Client export ()
foreign "./client.mjs" do
  request : () -> Text needs Js fails JsError, BadData
end`)
  write('src/client.mjs','throw Error("adapter failed")')
  assert.equal((await run('check',root)).ok,true)
  assert.match((await run('build',root)).diagnostics[0].message,/adapter failed/)
  assert.equal(existsSync(file('generated/Main.js')),false)
})

test('watch recovers from a failed check and sees edits made during the previous run',async t=>{
  const {root,write} = fixture(t)
  const {watch} = await import('./watch.mjs')
  const stop = new AbortController()
  init(root)
  const events = []
  const result = await watch(['check',root,'--json'],{error:assert.fail,log:line=>{
    const event = JSON.parse(line)
    events.push(event)
    if (event.cycle === 1) write('src/Main.crk','main : () -> Int\nmain() = "bad"')
    if (event.cycle === 2) write('src/Main.crk','main : () -> Int\nmain() = 3')
    if (event.cycle === 3) stop.abort()
  }},cli,{signal:AbortSignal.any([stop.signal,AbortSignal.timeout(3000)]),interval:5})
  assert.equal(result,0)
  assert.deepEqual(events.map(e=>e.ok),[true,false,true])
  assert.ok(events[1].diagnostics.length)
  const errors = []
  assert.equal(await cli(['watch','verify',root,'--integration'],{error:s=>errors.push(s)}),2)
  assert.match(errors[0],/usage/)
})

test('project formatting preflights syntax, preserves comments and writes only on request',async t=>{
  const {root,file,write} = fixture(t)
  const source = 'module A export (f)\n# first\n# second\nf:Int->Int\nf(x)=x+1'
  write('A.crk',source)
  write('B.crk','broken : ')
  assert.equal((await run('format',root,'--write')).ok,false)
  assert.equal(readFileSync(file('A.crk'),'utf8'),source)
  write('B.crk','module B export (g)\n\ng : () -> Int\ng() = 1\n')
  const check = await run('format',root,'--check')
  assert.equal(check.status,1)
  assert.deepEqual(check.changed,[file('A.crk')])
  assert.equal(readFileSync(file('A.crk'),'utf8'),source)
  assert.equal((await run('format',root,'--write')).status,0)
  assert.match(readFileSync(file('A.crk'),'utf8'),/\n# first\n# second\nf : Int -> Int/)
  assert.equal((await run('format',root,'--check')).ok,true)
  assert.deepEqual((await run('format',file('A.crk'),'--write')).changed,[])
})
