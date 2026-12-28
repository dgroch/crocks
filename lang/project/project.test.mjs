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
  assert.equal(first.written.length,11)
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

test('host and library starters run under CommonJS parents with an explicit ESM output',async t=>{
  const {root,file,write} = fixture(t)
  write('package.json','{"type":"commonjs"}\n')
  for (const [template,client,expected] of [['library','report.mjs','pie 1\ntea 2'],['host','shop.mts','598n 500n']]) {
    const dir = join(root,template)
    const created = await run('init',dir,'--template',template,'--agent')
    assert.equal(created.template,template)
    assert.match(readFileSync(join(dir,'AGENTS.md'),'utf8'),/context Module\.function/)
    if (template === 'host') {
      write(template+'/crk.json','{"version":1,"source":"src","out":"dist/code"}')
      const stub = await run('interop',join(dir,'src','Prices.crk'),'--stub','host:shop')
      assert.ok(stub.stub.code.includes('../dist/code/Prices.js'))
      write(template+'/crk.json','{"version":1,"source":"src","out":"out"}')
    }
    const build = await run('build',dir)
    assert.ok(build.ok,JSON.stringify(build.diagnostics))
    assert.equal(JSON.parse(readFileSync(join(build.out,'package.json'))).type,'module')
    assert.ok((await run('format',dir,'--check')).ok)
    const output = openSync(file('result'),'w')
    try {
      execFileSync(process.execPath,[client],{cwd:dir,stdio:['ignore',output,'inherit']})
    } finally {closeSync(output)}
    assert.equal(readFileSync(file('result'),'utf8').trim(),expected)
    assert.equal((await run('verify',dir,'--all','--fresh','--cases','3')).ok,true)
  }
  assert.equal(readFileSync(file('package.json'),'utf8'),'{"type":"commonjs"}\n')
})

test('init refuses starter or agent collisions before creating the project',async t=>{
  const {file,write} = fixture(t)
  for (const name of ['AGENTS.md','shop.mts','report.mjs']) {
    const dir = file(name+'-test')
    const path = join(dir,name)
    write(name+'-test/'+name,'keep')
    assert.match((await run('init',dir,'--template',name==='report.mjs'?'library':'host','--agent')).diagnostics[0].message,/overwrite/)
    assert.equal(readFileSync(path,'utf8'),'keep')
    assert.ok(!existsSync(join(dir,'crk.json')) && !existsSync(join(dir,'src')))
  }
  assert.ok(!(await run('init',file('missing'),'--template','unknown')).ok)
  assert.ok(!existsSync(file('missing')))
})

test('check mode previews generation, changed artifacts and retirement without touching output',async t=>{
  const {file,write,root} = fixture(t)
  init(root)
  const first = await run('build','--check',root)
  assert.equal(first.status,1)
  assert.equal(first.current,false)
  assert.ok(first.pending.write.includes('Main.js'))
  assert.ok(!existsSync(file('generated')))
  write('src/Other.crk','module Other export ()')
  assert.ok((await run('build',root)).ok)
  assert.equal((await run('build',root,'--check')).current,true)
  const original = readFileSync(file('generated/Main.js'),'utf8')
  const inventory = readFileSync(file('generated/.crk-build.json'),'utf8')
  write('src/Main.crk',readFileSync(file('src/Main.crk'),'utf8').replace('twice(21)','twice(22)'))
  rmSync(file('src/Other.crk'))
  const changes = await run('build',root,'--check')
  assert.deepEqual(changes.pending.write,['Main.js'])
  assert.deepEqual(changes.pending.remove,['Other.js','Other.d.ts'])
  assert.equal(readFileSync(file('generated/Main.js'),'utf8'),original)
  assert.equal(readFileSync(file('generated/.crk-build.json'),'utf8'),inventory)
  assert.ok(existsSync(file('generated/Other.js')))
})

test('doctor reports tool identity, adapter requirements and output drift without loading any JS',async t=>{
  const {file,write,root} = fixture(t)
  init(root)
  const release = await run('--version')
  assert.match(release.compiler,/^[a-f0-9]{64}$/)
  const generated = await run('build',root)
  assert.ok(generated.ok)
  const extra = 'foreign "./not-installed.mjs" do\n  ask : () -> Text needs Js fails JsError, BadData\nend'
  write('src/Other.crk','module Other export ()\n'+extra)
  let info = await run('doctor',root)
  assert.equal(info.tool.compiler,release.compiler)
  assert.equal(info.ok,true)
  assert.equal(info.project.modules.length,2)
  assert.equal(info.adapters[0].specifier,'./not-installed.mjs')
  assert.equal(info.generated.count,generated.written.length)
  rmSync(file('generated/Main.js'))
  write('generated/crk_runtime.d.ts','manual')
  info = await run('doctor',root)
  assert.equal(info.status,1)
  assert.deepEqual(info.generated.missing,['Main.js'])
  assert.deepEqual(info.generated.modified,['crk_runtime.d.ts'])
  assert.ok(!existsSync(file('generated/Main.js')))
})

test('a build preserves a user ESM package and refuses to change other module modes',async t=>{
  const {file,root,write} = fixture(t)
  init(root)
  write('generated/frontend.js','module.exports = 2')
  assert.throws(()=>buildProject(root),/unmanaged/)
  assert.ok(!existsSync(file('generated/package.json')))
  write('generated/package.json','{"type":"commonjs"}')
  assert.throws(()=>buildProject(root),/type module/)
  const own = '{"type":"module","name":"my-library"}'
  write('generated/package.json',own)
  assert.ok((await run('build',root)).ok)
  assert.equal(readFileSync(file('generated/package.json'),'utf8'),own)
  assert.equal((await run('build',root,'--check')).current,true)
})

test('explicit files and unsaved buffers inherit the nearest manifest import paths without checking siblings',async t=>{
  const {root,file,write} = fixture(t)
  write('crk.json',JSON.stringify({version:1,source:'app',paths:['shared']}))
  write('shared/Sugar.crk','module Sugar export (grams)\ngrams : () -> Int\ngrams() = 150')
  write('override/Sugar.crk','module Sugar export (grams)\ngrams : () -> Int\ngrams() = 5')
  write('app/Other.crk','unfinished(')
  write('app/Order.crk','module Order export (total)\nimport Sugar\ntotal : () -> Int\ntotal() = Sugar.grams()')
  const source = 'module Main export (main)\nimport Order\nmain : () -> Int\nmain() = Order.total()'
  const entry = file('app/checkout/Main.crk')
  write('app/checkout/Main.crk',source)
  assert.equal((await run('check',root)).ok,false)
  for (const args of [['check'],['roundtrip'],['interop'],['context','Sugar.grams'],['build'],['verify','--fresh','--cases','2']]) {
    const result = await run(...args,entry)
    assert.equal(result.ok,true,JSON.stringify(result.diagnostics))
  }
  assert.equal((await run('run',entry)).result,'150')
  assert.equal((await run('run',entry,'--path',file('override'))).result,'5')
  write('buffer',source)
  const input = openSync(file('buffer'),'r'), out = openSync(file('stdout'),'w')
  try {
    execFileSync(process.execPath,[fileURLToPath(new URL('../crk',import.meta.url)),'check','--stdin',entry,'--json'],
      {cwd:tmpdir(),stdio:[input,out,'inherit']})
  } finally { closeSync(input); closeSync(out) }
  assert.ok(JSON.parse(readFileSync(file('stdout'),'utf8')).ok)
})

test('starter instructions reflect a single module and keep installed dependencies out of git',async t=>{
  const {file,root} = fixture(t)
  init(root)
  assert.match(readFileSync(file('.gitignore'),'utf8'),/^node_modules\/$/m)
  for (const cmd of ['doctor','check','build']) {
    const lines = []
    assert.equal(await cli([cmd,root],{log:s=>lines.push(s),error:assert.fail}),0)
    assert.match(lines.join('\n'),cmd==='build' ? /Built 1 module in / : /Checked 1 module from 1 entry/)
  }
  const other = fixture(t)
  other.write('.gitignore','keep this\n')
  init(other.root)
  assert.equal(readFileSync(other.file('.gitignore'),'utf8'),'keep this\n')
})
