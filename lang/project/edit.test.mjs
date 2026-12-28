import test from 'node:test'
import assert from 'node:assert/strict'
import { closeSync, openSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { cli } from '../compiler/cli.mjs'
import { revisionOf } from '../checker/diagnostics.mjs'
import { init } from './project.mjs'

const script = fileURLToPath(new URL('../crk',import.meta.url))
const shop = fileURLToPath(new URL('../examples/shop/Shopping.crk',import.meta.url))
async function json(...args) {
  const lines = []
  const status = await cli([...args,'--json'],{log:s=>lines.push(s),error:assert.fail})
  assert.equal(lines.length,1)
  const result = JSON.parse(lines[0])
  assert.equal(status,result.status)
  return result
}

function create(t) {
  const dir = mkdtempSync(join(tmpdir(),'crk-edit-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const {main} = init(dir)
  const patch = join(dir,'edits.json')
  const apply = (request,...options)=>{
    writeFileSync(patch,JSON.stringify(request))
    return json('edit',main,'--patch',patch,...options)
  }
  return {dir,main,apply}
}

test('a budgeted context links checked source, dependencies, types, clients and tests',async ()=>{
  const total = await json('context','total',shop)
  assert.equal(total.focus.revision,revisionOf(readFileSync(shop)))
  assert.notEqual(total.revision,total.focus.revision)
  assert.match(total.content,/type Cart =/)
  assert.match(total.content,/Shopping.cost : Item -> Int/)
  assert.match(total.content,/test "totals include quantity"/)
  assert.match(total.content,/law "joining carts/)
  assert.equal(total.omitted,0)
  const cost = await json('context','cost',shop)
  assert.match(cost.content,/Called by\nShopping.total/)
  const small = await json('context','total',shop,'--max-bytes','256')
  assert.ok(small.omitted > 0)
  assert.equal(Buffer.byteLength(small.content),small.bytes)
  assert.ok(small.bytes <= 256 && small.content.isWellFormed())
  assert.deepEqual(small,await json('context','total',shop,'--max-bytes','256'))
  assert.equal((await json('context','total',shop,'--max-bytes','-1')).ok,false)
  assert.match((await json('context','Text','--library')).content,/Text.words/)
})

test('context handles holes and multiple entries, including constructor references',async t=>{
  const {main,dir} = create(t)
  const dep = join(dir,'src','Shop.crk')
  writeFileSync(dep,'module Shop export (Mode(..), twice)\ntype Mode do Deep\nFast end\ntwice : Int -> Int\ntwice(n) = n * 2')
  writeFileSync(main,'module Main export (twice)\nimport Shop (Mode(..))\ntwice : List(Int) -> List(Int)\ntwice(items) = map(items, ?calc)\nf : () -> Bool\nf() = Deep != Fast')
  const result = await json('context','Main.twice',dir)
  assert.match(result.content,/\?calc : \(Int\) -> Int · try .*Shop.twice/)
  assert.match((await json('context','f',dir)).content,/type Mode do/)
  const choices = await json('context','twice',dir)
  assert.equal(choices.ambiguous,true)
  assert.match(choices.content,/Shop.twice/)
  assert.match((await json('context','--project',dir)).content,/2 module/)
  assert.match((await json('context',dir)).content,/2 module/)
})

test('context paths support preview and compare-before-write on Unicode CRLF source', async t=>{
  const {main,apply} = create(t)
  const source = '# 🐬\r\n'+readFileSync(main,'utf8').replace('n * 2','n * 2  # keep').replaceAll('\n','\r\n')
  writeFileSync(main,source)
  const {focus:{revision,paths}} = await json('context','twice',main)
  const request = {revision,edit:{...paths[1],text:'twice(n) = n + n'}}
  const preview = await apply(request)
  assert.equal(preview.written,false)
  assert.equal(preview.edits[0].before,'twice(n) = n * 2')
  assert.equal(readFileSync(main,'utf8'),source)
  writeFileSync(main,source+' ')
  assert.equal((await apply(request,'--write')).diagnostics[0].code,'STALE_REVISION')
  assert.equal(readFileSync(main,'utf8'),source+' ')
  writeFileSync(main,source)
  const result = await apply(request,'--write')
  assert.equal(result.written,true)
  assert.equal(result.nextRevision,preview.nextRevision)
  assert.equal(readFileSync(main,'utf8'),source.replace('n * 2','n + n'))
  assert.equal(result.nextRevision,revisionOf(readFileSync(main)))
})

test('edits cannot split scalars, overlap, escape a node or silently target a symlink',async t=>{
  const {main,dir,apply} = create(t)
  const source = '# 🐬\n'+readFileSync(main,'utf8')
  writeFileSync(main,source)
  const {focus:{revision,paths}} = await json('context','twice',main)
  for (const edits of [
    [{start:3,end:5,text:'oops'}],
    [{start:0,end:1,text:'#'},{start:0,end:2,text:'##'}],
    [{path:[-1],text:'1'}],
    [{path:paths[1].path,text:'twice(x) = x\nother : Int\nother = 2'}],
    [{path:paths[0].path,start:2,text:'twice : Int -> Int'}],
    [{start:0,end:0,text:'\ud800'}],
    [{start:0,end:10000,text:'none'}]
  ]) {
    const result = await apply({revision,edits},'--write')
    assert.equal(result.ok,false)
    assert.equal(readFileSync(main,'utf8'),source)
  }
  const alias = join(dir,'Link.crk')
  symlinkSync(main,alias)
  assert.match((await json('edit',alias,'--patch',join(dir,'edits.json'),'--write')).diagnostics[0].message,/regular/)
  assert.equal(readFileSync(main,'utf8'),source)
})

test('project edits check dependents before writing and never evaluate adapters',async t=>{
  const {main,dir} = create(t)
  const dep = join(dir,'src','Amount.crk')
  const patch = join(dir,'edits.json')
  writeFileSync(dep,'module Amount export (price)\nprice : Int\nprice = 41')
  writeFileSync(main,'module Main export (main)\nimport Amount (price)\nforeign "./throw.js" do\n call : () -> Text needs Js fails JsError, BadData\nend\nmain : () -> Int\nmain() = price + 1')
  writeFileSync(join(dir,'src','throw.js'),'throw new Error("evaluated foreign code")')
  const {focus:{revision,paths}} = await json('context','price',dir)
  const run = async (type,expr)=>{
    writeFileSync(patch,JSON.stringify({revision,edits:[
      {path:paths[1].path,text:'price = '+expr},{path:paths[0].path,text:'price : '+type}
    ]}))
    return json('edit',dep,'--patch',patch,'--write')
  }
  const problem = await run('Bool','true')
  assert.equal(problem.ok,false)
  assert.equal(problem.diagnostics[0].file,main)
  assert.equal(revisionOf(readFileSync(dep)),revision)
  const result = await run('Int','42')
  assert.equal(result.written,true)
  assert.equal(result.checked.modules,2)
  assert.match(readFileSync(dep,'utf8'),/price = 42/)
})

test('a check diagnostic is directly reviewable as a patch on stdin',async t=>{
  const {main,dir} = create(t)
  writeFileSync(main,'main : () -> Int\nmain() = lenght(["🥭"])')
  const check = await json('check',main,'--suggest')
  const run = (input,...args)=>{
    const path = join(dir,'stdin'), dest = join(dir,'stdout')
    writeFileSync(path,input)
    const stdin = openSync(path,'r'), stdout = openSync(dest,'w')
    try {
      const p = spawnSync(process.execPath,[script,...args,'--json'],{cwd:dir,stdio:[stdin,stdout,'inherit']})
      assert.ifError(p.error)
    } finally { closeSync(stdin); closeSync(stdout) }
    return JSON.parse(readFileSync(dest,'utf8'))
  }
  const fixed = run(JSON.stringify(check),'edit',main,'--write')
  assert.equal(fixed.written,true)
  const buffer = 'main : () -> Int\nmain() = length([1,2,3])'
  const virtual = join(dir,'Scratch.crk')
  const unsaved = run(buffer,'check',virtual,'--stdin')
  assert.equal(unsaved.revision,revisionOf(buffer))
  assert.equal(unsaved.ok,true)
  assert.equal(existsSync(virtual),false)
  const bad = buffer.replace('length','lenght')
  const issue = run(bad,'check',main,'--stdin','--suggest')
  assert.equal(issue.revision,revisionOf(bad))
  assert.equal(issue.diagnostics[0].revision,issue.revision)
  assert.equal(run(JSON.stringify(issue),'edit',main,'--write').diagnostics[0].code,'STALE_REVISION')
  assert.match(readFileSync(main,'utf8'),/length\(\["🥭"\]\)/)
})

test('literal edits locate a unique original span including overlap and preserve replacement text',async t=>{
  const {main,apply} = create(t)
  const source = '# 🐬 aaa\r\n'+readFileSync(main,'utf8')
  writeFileSync(main,source)
  const revision = revisionOf(source)
  for (const edit of [{match:'aa',text:'X'},{match:'',text:'X'},{match:'twice',text:'X'},
    {match:'gone',text:'X'},{match:'🐬',start:0,end:1,text:'X'}]) {
    assert.equal((await apply({revision,edit},'--write')).diagnostics[0].code,'INVALID_EDIT')
  }
  const edits = [{match:'n * 2',text:'n + n'},{match:'🐬',text:'$& $1 🌸'}]
  const preview = await apply({revision,edits})
  assert.equal(preview.ok,true)
  assert.deepEqual(preview.edits[0],{start:2,end:6,text:'$& $1 🌸',before:'🐬'})
  assert.equal(readFileSync(main,'utf8'),source)
  const result = await apply({revision,edits},'--write')
  assert.equal(result.nextRevision,preview.nextRevision)
  assert.equal(readFileSync(main,'utf8'),source.replace('🐬',()=>'$& $1 🌸').replace('n * 2','n + n'))
})
