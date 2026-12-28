import assert from 'node:assert/strict'
import { existsSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'

export async function projects({cwd,read,write,command,crk,exercise}) {
  const path = file=>join(cwd,file)
  const run = (...args)=>crk(cwd,args)
  const main = path('src/Main.crk')
  await exercise('Start a project and run it from a nested directory',()=>{
    run('init','.','--agent')
    assert.match(read(path('AGENTS.md')),/crk check/)
    assert.equal(crk(path('src'),['run']).result,'42')
    const original = read(main)
    crk(cwd,['init','.'],{status:2})
    assert.equal(read(main),original)
  })
  await exercise('Build an ESM library inside a CommonJS package and run a JavaScript consumer',()=>{
    run('init','client','--template','library')
    run('build','client')
    assert.equal(JSON.parse(read(path('client/generated/package.json'))).type,'module')
    assert.equal(command(cwd,['client/report.mjs']).trim(),'pie 1\ntea 2')
  })
  const definition = n=>'module Cost export (price)\nprice : Int -> Int\nprice(n) = n * '+n+'\n'
  const entry = 'module Main export (main)\nimport Cost\nmain : () -> Int\nmain() = Cost.price(21)\n'+
    'test "check a price" do expect main() == 42 end\n'
  const cost = path('lib/Cost.crk'), other = path('src/view/View.crk')
  const compiled = path('generated/Cost.js')
  const manifest = path('crk.json')
  write(manifest,JSON.stringify({...JSON.parse(read(manifest)),paths:['lib']}))
  write(main,entry)
  write(cost,definition(2))
  write(other,'module View export (price)\nimport Cost\nprice : () -> Int\nprice() = Cost.price(3)')
  await exercise('Resolve a shared import through the manifest for two independent entries',()=>{
    const info = run('doctor')
    assert.equal(info.project.entries.length,2)
    assert.equal(info.project.modules.length,3)
    assert.equal(run('roundtrip').ok,true)
    assert.equal(run('run',main).result,'42')
    assert.equal(run('build').written.filter(s=>s==='Cost.js').length,1)
  })
  await exercise('Leave all artifacts and their timestamps alone on a repeat build',()=>{
    const time = statSync(compiled,{bigint:true}).mtimeNs
    const r = run('build')
    assert.deepEqual(r.written,[])
    assert.ok(r.unchanged.includes('Cost.js'))
    assert.equal(statSync(compiled,{bigint:true}).mtimeNs,time)
    assert.equal(run('build','--check').current,true)
  })
  await exercise('Preview an implementation change and replace only its JavaScript',()=>{
    const original = read(compiled)
    write(cost,definition(3))
    const preview = crk(cwd,['build','--check'],{status:1})
    assert.deepEqual(preview.pending.write,['Cost.js'])
    assert.equal(read(compiled),original)
    assert.deepEqual(run('build').written,['Cost.js'])
    assert.equal(run('run').result,'63')
    write(cost,definition(2))
    run('build')
  })
  await exercise('Protect a hand-edited output and report its path without a partial build',()=>{
    const original = read(compiled), changed = original+'// manual change\n'
    const other = path('generated/Main.js'), before = read(other)
    try {
      write(compiled,changed)
      write(main,entry.replace('21','20'))
      const report = crk(cwd,['doctor'],{status:1})
      assert.deepEqual(report.generated.modified,['Cost.js'])
      crk(cwd,['build'],{status:2})
      assert.equal(read(compiled),changed)
      assert.equal(read(other),before)
    } finally { write(compiled,original); write(main,entry) }
  })
  await exercise('Retire only the managed files of a removed module',()=>{
    const note = path('generated/notes.txt')
    write(note,'owned by caller')
    rmSync(other)
    assert.deepEqual(run('build').removed.sort(),['View.d.ts','View.js'])
    assert.equal(existsSync(path('generated/View.js')),false)
    assert.equal(read(note),'owned by caller')
  })
  await exercise('Check formatting before writing and preserve source comments',()=>{
    const messy = '# 🎁 keep this line\n'+entry.replace('main() = Cost.price(21)','main()=Cost.price( 21 )')
    write(main,messy)
    assert.ok(crk(cwd,['format','--check'],{status:1}).changed.includes(main))
    assert.equal(read(main),messy)
    run('format','--write')
    assert.deepEqual(run('format','--check').changed,[])
    assert.ok(read(main).startsWith('# 🎁 keep this line'))
    assert.equal(run('run').result,'42')
  })
  const selection = ['verify','--changed','--cases','12']
  await exercise('Select changes locally and distinguish skipped jobs from fresh execution',()=>{
    const first = run(...selection).results[0]
    assert.ok(first.checks.length>0)
    const again = run(...selection).results[0]
    if (process.env.CI) {
      assert.equal(again.selection.reason,'CI')
      assert.equal(again.checks.length,first.checks.length)
    } else {
      assert.equal(again.selection.reusedPlan,true)
      assert.equal(again.selection.skipped.length,first.checks.length)
      assert.deepEqual(again.checks,[])
    }
    const full = run('verify','--all','--fresh','--cases','12').results[0]
    assert.equal(full.checks.length,first.checks.length)
    assert.ok(full.checks.every(c=>c.status!=='Failed'))
  })
  await exercise('Catch a broken dependency in quick and fresh runs and replay the same failure',()=>{
    write(cost,definition(4))
    const failure = r=>r.checks.find(c=>c.name==='check a price' && c.status==='Failed')
    try {
      const local = failure(crk(cwd,selection,{status:1}).results[0])
      const fresh = failure(crk(cwd,['verify','--all','--fresh','--cases','12'],{status:1}).results[0])
      assert.equal(local.name,fresh.name)
      const repeated = failure(crk(cwd,['replay',local.replay],{status:1}))
      assert.deepEqual(repeated.smallest,local.smallest)
      assert.equal(repeated.claim,fresh.claim)
    } finally { write(cost,definition(2)) }
  })
}
