import assert from 'node:assert/strict'
import test from 'node:test'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { cli } from '../compiler/cli.mjs'
import { invoke } from '../agent/tools.mjs'
import { revisionOf } from '../checker/diagnostics.mjs'

const api = 'module Price export (cost)\ncost : Int -> Int\ncost(n) = n * 2'
const buyer = 'module Cart export (total)\nimport Price\ntotal : () -> Int\ntotal() = Price.cost(21)'
const main = 'module Main export (main)\nimport Cart\nmain : () -> Int\nmain() = Cart.total()'
const changes = [
  {file:'src/Price.crk',revision:revisionOf(api),source:api.replaceAll('cost','charge')},
  {file:'src/Cart.crk',revision:revisionOf(buyer),source:buyer.replace('cost','charge')}
]

function fixture(t) {
  const tmp = mkdtempSync(join(tmpdir(),'crk-draft-'))
  t.after(()=>rmSync(tmp,{force:true,recursive:true}))
  const root = join(tmp,'project'), file = name=>join(root,name), request = join(tmp,'request.json')
  mkdirSync(file('src'),{recursive:true})
  writeFileSync(file('crk.json'),'{"version":1}')
  writeFileSync(file('src/Price.crk'),api)
  writeFileSync(file('src/Cart.crk'),buyer)
  writeFileSync(file('src/Main.crk'),main)
  writeFileSync(file('src/Other.crk'),'module Other export ()\nforeign "./never.mjs" do\n  read : () -> Text needs Js fails JsError, BadData\nend')
  writeFileSync(file('src/never.mjs'),'throw Error("adapter executed")')
  const tool = (name,args)=>invoke(root,'crk_'+name,args)
  async function check(drafts,...args) {
    writeFileSync(request,JSON.stringify({drafts}))
    const logs = []
    const status = await cli(['check',root,'--drafts',request,...args,'--json'],{log:s=>logs.push(s),error:assert.fail})
    const result = JSON.parse(logs[0])
    assert.equal(status,result.status)
    return result
  }
  return {file,root,tool,check}
}

test('a coordinated API change checks all entries without changing the project',async t=>{
  const {file,root,tool,check} = fixture(t)
  const disk = readdirSync(root,{recursive:true})
  const saved = tool('check')
  const partial = await check([changes[0]])
  assert.equal(partial.ok,false)
  const issue = partial.diagnostics[0]
  assert.equal(issue.file,file('src/Cart.crk'))
  assert.equal(issue.line,4)
  assert.equal(issue.revision,revisionOf(buyer))
  assert.match(issue.excerpt,/Price\.cost/)
  assert.equal(issue.code,'PRIVATE_NAME')
  const complete = await check(changes)
  assert.equal(complete.ok,true)
  assert.equal(complete.modules,4)
  assert.equal(complete.entries,2)
  assert.notEqual(complete.revision,saved.revision)
  assert.equal(complete.revision,tool('check',{drafts:[...changes].reverse()}).revision)
  assert.deepEqual(complete.drafts,changes.map(({source,...other})=>({...other,sourceRevision:revisionOf(source)})))
  assert.deepEqual(tool('check',{drafts:changes}).drafts,complete.drafts)
  assert.equal(tool('check').revision,saved.revision)
  assert.deepEqual(readdirSync(root,{recursive:true}),disk)
  assert.equal(readFileSync(file(changes[0].file),'utf8'),api)
  assert.equal(readFileSync(file(changes[1].file),'utf8'),buyer)
  assert.ok(!existsSync(file('generated')))
})

test('MCP inspects a proposed API, typed holes, callers and JavaScript exports together',t=>{
  const {tool} = fixture(t)
  const drafts = changes
  assert.match(tool('explore',{drafts}).content,/charge/)
  assert.match(tool('context',{drafts,name:'Price.charge'}).content,/Cart.total/)
  assert.match(tool('interop',{drafts,module:'Price'}).content,/charge/)
  assert.ok(tool('search',{drafts,type:'Int -> Int'}).matches.some(m=>m.name==='Price.charge'))
  assert.ok(tool('why',{drafts,name:'Cart.total'}).ok)
  const hole = {...drafts[1],source:drafts[1].source.replace('21','?quantity')}
  const suggestion = tool('hole',{drafts:[drafts[0],hole],name:'quantity'})
  assert.equal(suggestion.holes[0].expected,'Int')
  assert.equal(tool('check',{drafts:[drafts[0],hole]}).diagnostics[0].code,'UNFILLED_HOLE')
  assert.equal(tool('context',{drafts,library:true}).ok,false)
  assert.equal(tool('check',{drafts,file:changes[0].file,source:api}).ok,false)
})

test('nested parse, import, export and link diagnostics retain the exact draft location',async t=>{
  const {file,tool,check} = fixture(t)
  for (const [source,pattern] of [
    [buyer.replace('(total)','(missing)'),/private/],
    [buyer.replace('import Price','import Absent'),/cannot find/],
    [buyer.replace('import Price','import Price (absent)'),/private/],
    [buyer.replace('Price.cost','Price.absent'),/private/],
    [buyer.replace('21','"two"'),/expected Int/],
    [buyer.replace('21','"oops'),/unterminated/]
  ]) {
    const draft = {file:'src/Cart.crk',source:'# 🧾\r\n'+source}
    for (const report of [await check([draft]),tool('check',{drafts:[draft]})]) {
      assert.equal(report.ok,false)
      const [d] = report.diagnostics
      assert.equal(d.file,file(draft.file))
      assert.equal(d.revision,revisionOf(draft.source))
      assert.equal(d.excerpt,draft.source.split(/\r?\n/)[d.line-1])
      assert.match(d.message,pattern)
    }
  }
})

test('reject stale, duplicate, malformed and out-of-scope drafts even alongside valid ones',async t=>{
  const {file,check,tool} = fixture(t)
  const a = changes[0]
  const stale = {...a,revision:'0'.repeat(64)}
  assert.equal((await check([stale])).diagnostics[0].code,'STALE_REVISION')
  assert.equal(tool('check',{drafts:[stale]}).code,'STALE_REVISION')
  writeFileSync(file('../Hidden.crk'),'module Hidden export ()')
  symlinkSync(file('../Hidden.crk'),file('src/Hidden.crk'))
  for (const drafts of [null,{},[],[1],[{...a,revision:42}],[{...a,write:true}],
    [a,{...a,file:'src/./Price.crk'}],[a,{...a,file:'src/Hidden.crk'}],[a,{...a,file:file('src/Price.crk')}],
    [a,{...a,file:'../Hidden.crk'}],[{file:a.file}],[{...a,source:'\uD800'}],Array(33).fill(a)]) {
    assert.equal((await check(drafts)).diagnostics[0].code,'INVALID_DRAFT')
    assert.equal(tool('check',{drafts}).ok,false)
  }
  assert.equal((await check(changes,'--write')).ok,false)
  assert.equal(readFileSync(file(a.file),'utf8'),api)
})

test('qualified spelling repairs target the member of the imported API and preserve privacy',async t=>{
  const {check,tool} = fixture(t)
  const draft = {file:'src/Cart.crk',source:'# 🌱\n'+buyer.replace('Price.cost','Price . csot')}
  for (const result of [await check([draft]),tool('check',{drafts:[draft]})]) {
    const [issue] = result.diagnostics
    const start = Buffer.byteLength(draft.source.slice(0,draft.source.indexOf('csot')))
    assert.deepEqual(issue.edit,{start,end:start+4,text:'cost'})
    assert.deepEqual(issue.span,{start,end:start+4})
    assert.equal(issue.revision,revisionOf(draft.source))
  }
  const hidden = {file:'src/Price.crk',source:api+'\ncsot : Int -> Int\ncsot(n) = n'}
  for (const result of [await check([draft,hidden]),tool('check',{drafts:[draft,hidden]})]) {
    const [issue] = result.diagnostics
    assert.equal(issue.code,'PRIVATE_NAME')
    assert.equal(issue.edit,undefined)
    assert.equal(issue.candidates,undefined)
  }
})

test('compact and full drafts yield the same project, tool results and saved file identities',async t=>{
  const {file,check,tool} = fixture(t)
  const saved = tool('check')
  const price = {file:changes[0].file,revision:revisionOf(api),edits:[
    {match:'cost(n)',text:'charge(n)'},{match:'(cost)',text:'(charge)'},{match:'cost :',text:'charge :'}
  ]}
  const caller = {file:changes[1].file,revision:revisionOf(buyer),
    edits:[{match:'Price.cost',text:'Price.charge'}]}
  const complete = await check(changes)
  assert.equal((await check([price])).diagnostics[0].file,file(caller.file))
  for (const drafts of [[caller,price],[changes[1],price],[caller,changes[0]]]) {
    const cli = await check(drafts)
    assert.equal(cli.revision,complete.revision)
    assert.deepEqual(cli.drafts,[...complete.drafts].reverse())
    const mcp = tool('check',{drafts})
    assert.equal(mcp.revision,complete.revision)
    assert.deepEqual(mcp.drafts,cli.drafts)
    assert.match(tool('context',{name:'Price.charge',drafts}).content,/Cart\.total/)
    assert.match(tool('interop',{module:'Price',drafts}).content,/charge/)
  }
  assert.deepEqual(tool('check'),saved)
  assert.equal(readFileSync(file(price.file),'utf8'),api)
  assert.equal(readFileSync(file(caller.file),'utf8'),buyer)
})

test('structural paths, UTF-8 byte ranges and unique literal matches share the saved buffer',async t=>{
  const {file,check,tool} = fixture(t)
  const path = 'src/Price.crk'
  const unicode = '# 🌸 $1\r\n'+api.replaceAll('\n','\r\n')
  writeFileSync(file(path),unicode)
  const {focus} = tool('context',{name:'Price.cost'})
  const equation = focus.paths.find(node=>node.kind==='eq')
  assert.ok(equation)
  const doc = {file:path,revision:focus.revision}
  const {revision} = await check([{file:path,source:unicode.replace('2','42')}])
  for (const edit of [{...equation,text:'cost(n) = n * 42'},
    {start:equation.end-1,end:equation.end,text:'42'},{match:'2',text:'42'}]) {
    const drafts = [{...doc,edits:[edit]}]
    assert.equal((await check(drafts)).revision,revision)
    assert.equal(tool('check',{drafts}).revision,revision)
  }
  const bad = [{...doc,edits:[{match:'2',text:'"bad"'},{match:'🌸',text:'🌷💐'}]}]
  const broken = unicode.replace('🌸','🌷💐').replace('2','"bad"')
  for (const result of [await check(bad),tool('check',{drafts:bad})]) {
    const issue = result.diagnostics[0]
    assert.equal(issue.file,file(path))
    assert.equal(issue.revision,revisionOf(broken))
    assert.equal(issue.line,4)
    assert.match(issue.excerpt,/"bad"/)
  }
  assert.equal(readFileSync(file(path),'utf8'),unicode)
})

test('compact drafts fail closed on old, invalid, ambiguous or conflicting edits',async t=>{
  const {file,check,tool} = fixture(t)
  const doc = {file:changes[0].file,revision:revisionOf(api)}
  const edit = {match:'n * 2',text:'n + n'}
  const stale = [{...doc,revision:'f'.repeat(64),edits:[{match:'missing',text:'never'}]}]
  assert.equal((await check(stale)).diagnostics[0].code,'STALE_REVISION')
  assert.equal(tool('check',{drafts:stale}).code,'STALE_REVISION')
  const bad = [{file:doc.file,edits:[edit]},{...doc,source:api,edits:[edit]},
    ...[[],null,{},[null],[edit,edit],[edit,{match:'* 2',text:''}],[{match:'cost',text:'charge'}],
      [{match:'',text:''}],[{match:'unknown',text:'unknown'}],[{...edit,start:0,end:2}],
      [{...edit,write:true}],[{...edit,text:'\ud800'}],[{...edit,path:[1]}],[{path:[-1],text:'x'}],
      [{start:0,text:'x'}],[{start:-1,end:0,text:'x'}],[{start:1,end:2,text:'x',kind:'bad'}],
      [{...edit,text:'x'.repeat(500000)}],Array(129).fill(edit)].map(edits=>({...doc,edits}))]
  for (const row of bad) {
    const drafts = [changes[1],row]
    const cli = await check(drafts)
    assert.ok(['INVALID_DRAFT','INVALID_EDIT'].includes(cli.diagnostics[0]?.code))
    assert.equal(tool('check',{drafts}).code,cli.diagnostics[0].code)
  }
  assert.equal(readFileSync(file(doc.file),'utf8'),api)
})
