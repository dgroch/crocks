import assert from 'node:assert/strict'
import test from 'node:test'
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Source } from './source.mjs'
import { Workspace } from './workspace.mjs'
import { encode,Frames } from './server.mjs'

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(),'crk-editor-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const uri = name=>pathToFileURL(join(dir,name+'.crk')).href
  const file = name=>join(dir,name+'.crk')
  const reports = new Map()
  const ws = new Workspace((method,msg)=>{
    assert.equal(method,'textDocument/publishDiagnostics')
    reports.set(msg.uri,msg)
  })
  function open(name,text) {
    ws.update('textDocument/didOpen',{textDocument:{uri:uri(name),text,version:1}})
  }
  function change(name,version,text,range) {
    ws.update('textDocument/didChange',{textDocument:{uri:uri(name),version},contentChanges:[{text,range}]})
  }
  function request(method,name,options={}) {
    return ws.request('textDocument/'+method,{textDocument:{uri:uri(name)},...options})
  }
  return {ws,open,change,request,dir,uri,file,diagnostics:name=>reports.get(uri(name)).diagnostics}
}

test('UTF-16 edits after emoji target the current buffer and stale edits are discarded',t=>{
  const {open,change,request,diagnostics,uri} = fixture(t)
  const text = 'main : () -> Text\r\nmain() = "🍎" <> trmi("hi")\r\n'
  open('Main',text)
  const [issue] = diagnostics('Main')
  assert.equal(issue.code,'UNKNOWN_NAME')
  const start = {line:1,character:17}, end = {line:1,character:21}
  assert.deepEqual(issue.range,{start,end})
  const params = {range:issue.range,context:{diagnostics:[issue]}}
  const [action] = request('codeAction','Main',params)
  const [{textDocument,edits}] = action.edit.documentChanges
  assert.deepEqual(textDocument,{uri:uri('Main'),version:1})
  assert.deepEqual(edits,[{range:{start,end},newText:'trim'}])
  change('Main',2,'trim',{start,end})
  assert.deepEqual(diagnostics('Main'),[])
  change('Main',1,text)
  assert.deepEqual(diagnostics('Main'),[])
  change('Main',3,text+'# changed\n')
  assert.deepEqual(request('codeAction','Main',params),[])
  const s = new Source('Main.crk',text)
  assert.equal(s.offset(start),Buffer.byteLength(text.slice(0,text.indexOf('trmi'))))
  assert.deepEqual(s.position(s.offset(start)),start)
})

test('unsaved module and caller buffers update hover, definitions, references and dependent errors',t=>{
  const {open,change,ws,request,diagnostics,uri,file,dir} = fixture(t)
  writeFileSync(join(dir,'crk.json'),JSON.stringify({version:1,source:'.'}))
  writeFileSync(file('Other'),'module Other export (f)\nimport Cost\nf : () -> Int\nf() = Cost.price(2)')
  const cost = 'module Cost export (price)\nprice : Int -> Int\nprice(n) = n + 2'
  open('Cost',cost)
  open('Main','import Cost\nmain : () -> Int\nmain() = Cost.price(3)')
  assert.deepEqual(diagnostics('Main'),[])
  assert.ok(!existsSync(file('Cost')))
  const p = {position:{line:2,character:16}}
  assert.match(request('hover','Main',p).contents.value,/Cost.price : Int -> Int/)
  assert.deepEqual(request('definition','Main',p),{uri:uri('Cost'),
    range:{start:{line:1,character:0},end:{line:1,character:5}}})
  const refs = request('references','Main',{...p,context:{includeDeclaration:true}})
  assert.deepEqual(new Set(refs.map(r=>r.uri)),new Set(['Cost','Main','Other'].map(uri)))
  const local = request('definition','Cost',{position:{line:2,character:11}})
  assert.deepEqual(local.range.start,{line:2,character:6})
  assert.match(request('hover','Cost',{position:{line:2,character:11}}).contents.value,/n : Int/)
  change('Cost',2,cost.replace('-> Int','-> Text').replace('n + 2','show(n)'))
  assert.equal(diagnostics('Main')[0].code,'TYPE_MISMATCH')
  change('Cost',3,cost)
  assert.deepEqual(diagnostics('Main'),[])
  ws.update('textDocument/didClose',{textDocument:{uri:uri('Cost')}})
  assert.equal(diagnostics('Main')[0].code,'MODULE_NOT_FOUND')
  writeFileSync(file('Cost'),cost)
  ws.update('workspace/didChangeWatchedFiles',{})
  assert.deepEqual(diagnostics('Main'),[])
})

test('typed hole completion inserts the full expression and incomplete imports remain browsable',t=>{
  const {open,change,request,diagnostics} = fixture(t)
  const source = 'module M export (f)\nimport Text\nf : List(Text) -> List(Text)\nf(xs) = map(xs, ?transform)'
  open('M',source)
  const [problem] = diagnostics('M')
  assert.equal(problem.code,'UNFILLED_HOLE')
  const pos = {position:{line:3,character:20}}
  const completions = request('completion','M',pos)
  const fill = completions.find(c=>c.label==='Text.upper')
  assert.equal(fill.textEdit.newText,'Text.upper')
  assert.deepEqual(fill.textEdit.range,problem.range)
  assert.ok(!completions.some(c=>c.label==='Console.print'))
  change('M',2,fill.textEdit.newText,fill.textEdit.range)
  assert.deepEqual(diagnostics('M'),[])
  assert.match(request('definition','M',pos).uri,/stdlib\/Text.crk$/)
  assert.ok(request('documentSymbol','M').some(s=>s.name==='M.f'))
  change('M',3,'import Text\nmain : () -> Text\nmain() = Text.')
  assert.ok(request('completion','M',{position:{line:2,character:14}}).some(c=>c.label==='upper'))
  change('M',4,'import ')
  assert.ok(request('completion','M',{position:{line:0,character:7}}).some(c=>c.label==='Dict'))
})

test('editor checks never evaluate adapter imports and format returns an edit without touching disk',t=>{
  const {dir,open,request,file,diagnostics} = fixture(t)
  writeFileSync(join(dir,'adapter.mjs'),"import {writeFileSync} from 'node:fs'; writeFileSync(new URL('./ran',import.meta.url),'ran')")
  open('Main','foreign "./adapter.mjs" do ping : () -> Int needs Js fails JsError, BadData end\nmain:()->Int\nmain()=42')
  assert.deepEqual(diagnostics('Main'),[])
  const [edit] = request('formatting','Main')
  assert.match(edit.newText,/main\(\) = 42/)
  assert.equal(existsSync(file('Main')),false)
  assert.equal(existsSync(join(dir,'ran')),false)
})

test('the stdio language server handles split UTF-8 frames, protocol errors, shutdown and exit',t=>{
  const {dir,uri} = fixture(t)
  const textDocument = {uri:uri('Main'),version:1,languageId:'crk',text:'main : () -> Text\nmain() = "🍎" <> trmi("hi")'}
  const frames = [
    {id:0,method:'initialize',params:{capabilities:{}}},
    {method:'initialized'},{method:'textDocument/didOpen',params:{textDocument}},
    {id:1,method:'textDocument/codeAction',params:{textDocument}},
    {id:2,method:'invalid'},{id:3,method:'shutdown'},{method:'exit'}
  ].map(req=>encode({jsonrpc:'2.0',...req}))
  const bytes = Buffer.concat(frames)
  const split = bytes.indexOf('🍎')+2
  const parser = new Frames()
  const rows = [...parser.push(bytes.subarray(0,split)),...parser.push(bytes.subarray(split))]
  assert.equal(rows.length,frames.length)
  assert.equal(JSON.parse(rows[2]).params.textDocument.text,textDocument.text)
  writeFileSync(join(dir,'in'),bytes)
  const input = openSync(join(dir,'in'),'r'), output = openSync(join(dir,'out'),'w')
  try {
    execFileSync(process.execPath,[fileURLToPath(new URL('../crk',import.meta.url)),'lsp','--stdio'],
      {cwd:dir,stdio:[input,output,'inherit']})
  } finally { closeSync(input); closeSync(output) }
  const replies = new Frames().push(readFileSync(join(dir,'out'))).map(s=>JSON.parse(s))
  assert.equal(replies[0].result.capabilities.positionEncoding,'utf-16')
  assert.equal(replies[1].params.diagnostics[0].code,'UNKNOWN_NAME')
  assert.equal(replies[2].result[0].edit.changes[uri('Main')][0].newText,'trim')
  assert.equal(replies[3].error.code,-32601)
  assert.deepEqual(replies[4],{jsonrpc:'2.0',id:3,result:null})
})

test('signature help preserves labels for incomplete calls and accounts for the piped argument',t=>{
  const {open,request,change} = fixture(t)
  let line = 'main() = clamp(min(2, 4), '
  open('Main','main : () -> Int\n'+line)
  const help = ()=>request('signatureHelp','Main',{position:{line:1,character:line.length}})
  const info = help()
  assert.equal(info.activeParameter,1)
  assert.equal(info.signatures[0].parameters[1].label,'low: a')
  line = 'main() = 2 |> clamp(low: 1, '
  change('Main',2,'main : () -> Int\n'+line)
  assert.equal(help().activeParameter,2)
  const next = 'main() = List.chunks([1,2], '
  change('Main',3,'import List\nmain : () -> List(List(Int))\n'+next)
  const imported = request('signatureHelp','Main',{position:{line:2,character:next.length}})
  assert.equal(imported.signatures[0].parameters[1].label,'size: Int')
})

test('record fields use instantiated types and unrelated buffers keep their checked graph',t=>{
  const {open,change,request,ws,file} = fixture(t)
  const header = 'type Packet(a) = { item: a, ok: Bool }\nread : Packet(Int) -> Int\n'
  open('Other','module Other export (n)\nn : () -> Int\nn() = 4')
  open('Main',header+'read(x) = x.')
  const original = ws.analyze(file('Other'))
  const choices = request('completion','Main',{position:{line:2,character:12}})
  assert.deepEqual(choices.map(c=>c.detail),['item : Int','ok : Bool'])
  change('Main',2,header+'read(x) = x.item')
  assert.equal(ws.analyze(file('Other')),original)
  const at = {position:{line:2,character:14}}
  assert.match(request('hover','Main',at).contents.value,/item : Int/)
  assert.deepEqual(request('definition','Main',at).range.start,{line:0,character:19})
})

test('reference examples appear on bundled operations and never on a project namesake',t=>{
  const {open,change,request} = fixture(t)
  const text = 'import Text\nmain : () -> Text\nmain() = Text.upper("a")'
  open('Main',text)
  const position = {line:2,character:16}
  const hover = ()=>request('hover','Main',{position}).contents
  assert.match(hover().value,/test "Text.upper"/)
  assert.match(hover().value,/Unicode uppercase/)
  const upper = ()=>request('completion','Main',{position}).find(c=>c.label==='upper')
  assert.match(upper().documentation.value,/STRASSE/)
  change('Main',2,'import Text\nmain : () -> List(Text)\nmain() = map(["abc"], ?f)')
  const typed = request('completion','Main',{position:{line:2,character:23}})
  assert.match(typed.find(c=>c.label==='Text.upper').documentation.value,/STRASSE/)
  change('Main',3,text)
  open('Text','module Text export (upper)\nupper : Text -> Text\nupper(s) = s')
  assert.doesNotMatch(hover().value,/STRASSE|test "Text.upper"/)
  assert.equal(upper().documentation,undefined)
})
