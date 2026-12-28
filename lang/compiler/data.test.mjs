import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { cli } from './cli.mjs'
import { build } from './build.mjs'

const source = `module Editor export (Action(..), Draft(..), Issue, Private, Wrapper(..), R(..), revision, read)
type Draft = { message: Text, copies: Int, notes: List((Text, Int)) }
type Action do
  Edit(Draft)
  Pick(Text, Int)
  Save
end
type R do R(Int) end
type Private do Internal(Text) end
type Wrapper(a) do Wrap(a) end
error Issue(Text)
revision : Action -> Int
revision(Edit(d)) = d.copies
revision(Pick(_, n)) = n
revision(Save) = 0
read : R -> Int
read(R(n)) = n`

async function editor(t) {
  const dir = mkdtempSync(join(tmpdir(),'crk-data-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const file = join(dir,'Editor.crk')
  writeFileSync(file,source)
  const {path} = build(file,{projectSeparator:'__'})
  return {dir,file,mod:await import(pathToFileURL(path))}
}

test('tag helpers normalize safe numbers, copy data and keep errors and linked names usable',async t=>{
  const {mod} = await editor(t)
  const {Action,Draft,Issue,R} = mod
  const input = {message:'🎈',copies:3,notes:[['copy',7]]}
  const event = Action.Edit(input)
  const draft = Draft.from(input)
  input.notes[0][1] = 1
  assert.deepEqual(draft,{message:'🎈',copies:3n,notes:[['copy',7n]]})
  assert.deepEqual(event,{tag:'Edit',args:[draft]})
  assert.equal(mod.revision(event),3n)
  assert.deepEqual(Action.Save(),{tag:'Save',args:[]})
  assert.deepEqual(Action.from({tag:'Pick',args:['x',7]}),Action.Pick('x',7n))
  assert.deepEqual(Action.tryFrom(event),{tag:'Ok',args:[event]})
  assert.equal(Draft.match,undefined)
  assert.equal(mod.Private,undefined)
  assert.equal(mod.Wrapper,undefined)
  assert.equal(mod.read(R.R(7)),7n)
  const failure = Issue.create('lost')
  assert.deepEqual(failure,{tag:'Issue',args:['lost']})
  assert.deepEqual(mod.decodeIssue(mod.encodeIssue(failure)),failure)
  assert.deepEqual(mod.decodeAction(mod.encodeAction(event)),event)
})

test('host validation rejects wrong tags, invalid fields, cycles, getters and arity mistakes',async t=>{
  const {mod:{Action,Draft}} = await editor(t)
  assert.throws(()=>Action.Pick('x',1.5),/Action.args\[1\].*Int/)
  assert.throws(()=>Action.Pick('x'),/plain data/)
  assert.throws(()=>Action.Save(42),/plain data/)
  assert.throws(()=>Action.from({tag:'unknown',args:[]}),/Action/)
  const bad = Draft.tryFrom({message:'',copies:1,notes:[['x',9007199254740992]]})
  assert.equal(bad.tag,'Err')
  assert.match(bad.args[0],/Draft.notes\[0\]\[1\].*Int/)
  const draft = {message:'',copies:1,notes:[]}
  draft.notes.push(['x',draft])
  assert.throws(()=>Draft.from(draft),/acyclic/)
  Object.defineProperty(draft,'message',{get:()=>assert.fail('getter should never run')})
  assert.equal(Draft.tryFrom(draft).tag,'Err')
})

test('JavaScript matches are exhaustive, normalize arguments and call one own method',async t=>{
  const {mod:{Action}} = await editor(t)
  const state = []
  const handlers = {
    Edit:()=>assert.fail('wrong case'),
    Pick:(name,n)=>{ state.push(name); return n },
    Save:()=>true
  }
  assert.equal(Action.match({tag:'Pick',args:['label',2]},handlers),2n)
  assert.equal(Action.match(Action.Save(),handlers),true)
  assert.deepEqual(state,['label'])
  assert.throws(()=>Action.match(Action.Save(),{Save:()=>false}),/handler for Edit/)
  assert.throws(()=>Action.match(Action.Save(),Object.create(handlers)),/handler for Edit/)
  Object.defineProperty(handlers,'Edit',{get:()=>assert.fail('getter should never run')})
  assert.throws(()=>Action.match(Action.Save(),handlers),/handler for Edit/)
})

test('interop identifies constructors without evaluating anything',async t=>{
  const {file} = await editor(t)
  let report
  assert.equal(await cli(['interop',file,'--json'],{log:s=>{report=JSON.parse(s)},error:assert.fail}),0)
  const data = report.modules[0].codecs
  assert.deepEqual(data.find(c=>c.name === 'Action').constructors,['Edit','Pick','Save'])
  assert.deepEqual(data.find(c=>c.name === 'Draft').helpers,['from','tryFrom'])
  assert.ok(data.find(c=>c.name === 'Issue').helpers.includes('create'))
  assert.equal(data.some(c=>c.name === 'Private' || c.name === 'Wrapper'),false)
})

test('one TypeScript import provides both a static type and checked methods',async t=>{
  const {dir} = await editor(t)
  const file = join(dir,'example.mts')
  writeFileSync(file,`import { Action, Issue, Draft, R, read, revision, type Wrapper } from './out/Editor.js'
import type { Action as A } from './out/Editor.js'
const draft: Draft = Draft.from({message:"ok",copies:1,notes:[]})
const edited: Action = Action.Edit(draft)
const tag: 'Pick' = Action.Pick('id',1).tag
const n: bigint = revision(edited)
const other: A = Action.Save()
const wrapped: Wrapper<string> = {tag:'Wrap',args:['ok']}
const failure: Issue = Issue.create('lost')
const same: number | string | bigint = Action.match(edited,{
  Edit: draft => draft.message,
  Pick: (name,count) => count + 1n,
  Save: () => 5
})
const x = Draft.tryFrom(JSON.parse('null'))
const checked: bigint | string = x.tag === 'Ok' ? x.args[0].copies : x.args[0]
const special: bigint = read(R.R(1))
// @ts-expect-error include Save even though the value was created with Edit
Action.match(edited,{Edit: () => 1, Pick: () => 2})
// @ts-expect-error bad arity
Action.Save(1)
// @ts-expect-error the second field is an integer
Action.Pick('id','one')
// @ts-expect-error incomplete record
Draft.from({message:"missing fields"})
// @ts-expect-error generic type has no runtime constructors
Wrapper.Wrap(true)`)
  if (process.env.CRK_TSC)
    execFileSync(process.env.CRK_TSC,['--strict','--noEmit','--verbatimModuleSyntax','--target','ES2022','--module','NodeNext',file],
      {cwd:dir,stdio:'inherit'})
  else t.diagnostic('Set CRK_TSC for strict checks of generated declarations')
})
