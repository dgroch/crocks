import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { check } from '../checker/check.mjs'
import { checkedFormat } from '../checker/format.mjs'
import { verify } from '../verify/runner.mjs'
import { init } from '../project/init.mjs'
import launcher from './vscode/server.cjs'

const read = name=>JSON.parse(readFileSync(new URL('./vscode/'+name,import.meta.url),'utf8'))
const {contributes} = read('package.json')
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(),'Crk editor (test) '))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  return dir
}

test('editor defaults produce checked Crk programs and passing example tests',async t=>{
  const file = join(fixture(t),'Main.crk')
  const snippets = read(contributes.snippets[0].path)
  const used = new Set()
  for (const {prefix,body} of Object.values(snippets)) {
    assert.match(prefix,/^crk[a-z]+$/)
    assert.ok(!used.has(prefix))
    used.add(prefix)
    const values = {0:''}
    const defaults = body.join('\n')
      .replace(/\$\{(\d+):([^}]*)\}/g,(_,n,value)=>values[n]=value)
      .replace(/\$(\d+)/g,(_,n)=>{assert.ok(Object.hasOwn(values,n)); return values[n]})
    assert.ok(!defaults.includes('$'))
    check(checkedFormat(defaults),{filename:file})
    if (/^(test|law) /m.test(defaults)) {
      writeFileSync(file,defaults)
      assert.ok((await verify(file,{cases:10})).ok,prefix)
    }
  }
  assert.ok(used.has('crkblock') && used.has('crkhost') && used.has('crktest'))
})

test('the JSON contribution covers all starter settings without fetching a schema',t=>{
  const [{fileMatch,url}] = contributes.jsonValidation
  assert.equal(fileMatch,'crk.json')
  assert.ok(url.startsWith('./'))
  const schema = read(url)
  assert.equal(schema.additionalProperties,false)
  assert.deepEqual(schema.required,['version'])
  assert.equal(schema.properties.version.const,1)
  assert.equal(schema.properties.source.default,'src')
  assert.equal(schema.properties.out.default,'generated')
  assert.equal(schema.properties.paths.type,'array')
  const root = fixture(t)
  for (const template of ['main','host','library']) {
    const {manifest} = init(join(root,template),{template})
    const project = JSON.parse(readFileSync(manifest,'utf8'))
    assert.equal(project.version,schema.properties.version.const)
    for (const key of Object.keys(project)) assert.ok(Object.hasOwn(schema.properties,key))
  }
})

test('VS Code commands use explicit process arguments and the nearest in-folder manifest',t=>{
  const root = fixture(t)
  const sub = join(root,'shop & team')
  const src = join(sub,'src','Main.crk')
  const manifest = join(sub,'crk.json')
  assert.equal(launcher.taskFor('crk.verify',root,src),undefined)
  mkdirSync(sub)
  writeFileSync(manifest,'{"version":1}')
  writeFileSync(join(root,'crk.json'),'{"version":1}')
  assert.equal(launcher.taskFor('crk.verify',sub,join(root,'Other.crk')),undefined)
  assert.equal(launcher.taskFor('crk.verify',join(sub,'src'),src),undefined)
  assert.equal(launcher.taskFor('crk.unknown',root,src),undefined)
  const compiler = fileURLToPath(new URL('../crk',import.meta.url))
  const expected = new Map([['crk.verify',['verify','--all','--fresh']],
    ['crk.quick',['verify','--changed','--cases','20']],['crk.build',['build']]])
  assert.deepEqual(new Set(contributes.commands.map(c=>c.command)),new Set(expected.keys()))
  for (const [id,args] of expected) {
    const spec = launcher.taskFor(id,root,src,compiler,process.execPath)
    assert.equal(spec.command,process.execPath)
    assert.deepEqual(spec.args,[compiler,...args,'--project',manifest])
    assert.equal(spec.options.cwd,root)
    assert.equal(spec.options.shell,undefined)
  }
  assert.deepEqual(launcher.taskFor('crk.build',root,manifest).args,['build','--project',manifest])
})
