import assert from 'node:assert/strict'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const rpc = (method,id,params)=>({jsonrpc:'2.0',method,id,params})
function frame(message) {
  const body = JSON.stringify(message)
  return 'Content-Length: '+Buffer.byteLength(body)+'\r\n\r\n'+body
}
function frames(text) {
  const messages = []
  let rest = Buffer.from(text)
  while (rest.length) {
    const header = rest.indexOf('\r\n\r\n')
    assert.ok(header>0,'missing LSP header')
    const size = Number(rest.subarray(0,header).toString().match(/Content-Length: (\d+)/i)[1])
    const end = header+4+size
    messages.push(JSON.parse(rest.subarray(header+4,end)))
    rest = rest.subarray(end)
  }
  return messages
}

export async function agents({cwd,read,write,command,crk,cli,exercise}) {
  const q = (...args)=>crk(cwd,args)
  q('init','.','--agent')
  const file = 'src/Main.crk', main = join(cwd,file), initial = read(main)
  const draft = initial.replace('twice(21)','lenght(["🎁"])')
  await exercise('Learn an effect and run a sample from the installed guide',()=>{
    assert.match(q('learn','effects').content,/attempt/)
    assert.ok(q('examples','checkout').examples.some(s=>s.id===3))
    write(join(cwd,'Sample.crk'),q('learn','0').examples[0].source)
    assert.equal(q('run','Sample.crk').result,'42')
  })
  await exercise('Find a callable library function by signature and inspect its examples',()=>{
    assert.ok(q('library').modules.some(m=>m.name==='Text'))
    const hit = q('search','Text -> List(Text)','--library').matches.find(f=>f.name==='Text.words')
    assert.ok(q('show',hit.name,'--library').definitions[0].examples.length)
    const [match] = q('find','split by whitespace').matches
    assert.equal(match.name,hit.name)
    write(join(cwd,'Example.crk'),match.source)
    assert.ok(q('verify','Example.crk','--fresh','--cases','3').checks.some(c=>c.name===hit.name && c.status==='Passed'))
  })
  await exercise('Trace a test back to the definition it checks',()=>{
    const map = q('explore')
    const [title] = map.modules.find(m=>m.name==='Main').checks
    assert.ok(q('why',title.name).checks[0].dependencies.includes('Main.twice'))
    assert.ok(q('show','Main.twice').definitions[0].callers.includes('Main.main'))
  })
  await exercise('Get focused source and safe edit addresses within a byte budget',()=>{
    const ctx = q('context','Main.twice','--max-bytes','1024')
    assert.equal(ctx.bytes,Buffer.byteLength(ctx.content))
    assert.ok(ctx.bytes<=1024 && ctx.content.includes('twice(n)') && ctx.content.includes('Main.main'))
    assert.deepEqual(ctx.focus.paths.map(part=>part.kind),['sig','eq'])
  })
  await exercise('Fill a higher-order hole from a checked in-scope candidate',()=>{
    try {
      const source = initial.replace('twice(21)','sum(map([21], ?convert))')
      write(main,source)
      const [hole] = q('hole','convert').holes
      const candidate = hole.suggestions.find(s=>s.name==='Main.twice')
      assert.equal(hole.expected,'(Int) -> Int')
      write(main,source.replace('?convert',candidate.insert))
      assert.equal(q('run').result,'42')
    } finally { write(main,initial) }
  })
  await exercise('Check an unsaved draft with a spelling error and leave disk unchanged',()=>{
    const r = crk(cwd,['check','--suggest','--stdin',file],{input:draft,status:1})
    assert.equal(r.diagnostics[0].edit.text,'length')
    assert.equal(r.diagnostics[0].revision,r.revision)
    assert.equal(read(main),initial)
  })
  await exercise('Preview and apply one repair and reject a stale replay',()=>{
    write(main,draft)
    try {
      const issue = crk(cwd,['check','--suggest',file],{status:1})
      const input = JSON.stringify(issue)
      assert.equal(crk(cwd,['edit',file],{input}).written,false)
      assert.equal(read(main),draft)
      assert.equal(crk(cwd,['edit',file,'--write'],{input}).written,true)
      assert.equal(q('run').result,'1')
      const stale = crk(cwd,['edit',file,'--write'],{input,status:1})
      assert.equal(stale.diagnostics[0].code,'STALE_REVISION')
    } finally { write(main,initial) }
  })
  await exercise('Reject a structural edit that breaks a separate caller',()=>{
    const lib = join(cwd,'src/Cost.crk')
    const source = 'module Cost export (price)\nprice : () -> Int\nprice() = 3'
    write(lib,source)
    write(main,'module Main export (main)\nimport Cost\nmain : () -> Int\nmain() = Cost.price()')
    try {
      const {revision,paths} = q('context','Cost.price').focus
      const input = JSON.stringify({revision,edits:[
        {...paths[0],text:'price : () -> Text'}, {...paths[1],text:'price() = "free"'}
      ]})
      const r = crk(cwd,['edit',lib,'--write'],{input,status:1})
      assert.equal(r.diagnostics[0].file,main)
      assert.equal(read(lib),source)
    } finally { write(main,initial); rmSync(lib) }
  })
  await exercise('Get an editor quick fix on an unsaved Unicode buffer via LSP',()=>{
    const uri = pathToFileURL(main).href
    const textDocument = {uri,languageId:'crk',version:1,text:draft}
    const input = [
      rpc('initialize',1,{capabilities:{}}),rpc('initialized'),
      rpc('textDocument/didOpen',undefined,{textDocument}),rpc('textDocument/codeAction',2,{textDocument}),
      rpc('shutdown',3),rpc('exit')
    ].map(frame).join('')
    const messages = frames(command(cwd,[cli,'lsp','--stdio'],{input}))
    assert.equal(messages.find(m=>m.method==='textDocument/publishDiagnostics').params.diagnostics[0].code,'UNKNOWN_NAME')
    assert.equal(messages.find(m=>m.id===2).result[0].edit.changes[uri][0].newText,'length')
    assert.equal(read(main),initial)
  })
  await exercise('Ask an MCP server to infer a hole and validate a correction without a write',()=>{
    const draft = initial.replace('twice(21)','?amount')
    const calls = [
      rpc('initialize',1,{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'trial',version:'1'}}),
      rpc('notifications/initialized'),rpc('tools/list',2),
      rpc('tools/call',3,{name:'crk_hole',arguments:{file,source:draft,name:'amount'}}),
      rpc('tools/call',4,{name:'crk_check',arguments:{file,source:draft.replace('?amount','43')}})
    ]
    const input = calls.map(s=>JSON.stringify(s)+'\n').join('')
    const results = command(cwd,[cli,'mcp','.'],{input}).trim().split('\n').map(s=>JSON.parse(s).result)
    assert.ok(results[1].tools.length>=10 && results[1].tools.every(t=>t.annotations.readOnlyHint))
    assert.equal(results[2].structuredContent.holes[0].expected,'Int')
    assert.equal(results[3].structuredContent.ok,true)
    assert.equal(read(main),initial)
  })
}

export async function library({cwd,read,write,crk,exercise}) {
  const source = read(new URL('./Workflows.crk',import.meta.url))
  write(join(cwd,'Workflows.crk'),source)
  const result = crk(cwd,['verify','Workflows.crk','--all','--fresh','--cases','20'],{status:[0,1]})
  assert.ok(result.checks,'The library example did not type-check')
  const tasks = Array.from(source.matchAll(/^test "([^"]+)"/gm),m=>m[1])
  for (const name of tasks) {
    await exercise(name,()=>{
      const checks = result.checks.filter(c=>c.name===name)
      assert.equal(checks.length,1)
      assert.equal(checks[0].status,'Passed')
    })
  }
  const failed = result.checks.filter(c=>c.status==='Failed' && !tasks.includes(c.name))
  if (failed.length) throw new Error('Failed dependencies: '+failed.map(c=>c.name).join(', '))
  assert.ok(result.ok,'Fresh verification reported a failure')
}
