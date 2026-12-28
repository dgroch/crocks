// Run the same stdio command as the VS Code launcher using Microsoft's client.
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { resolve, join } = require('node:path')
const { pathToFileURL } = require('node:url')
const extension = process.env.CRK_EXTENSION || __dirname
const { serverFor } = require(join(extension,'server.cjs'))
const protocol = require(require.resolve('vscode-languageserver-protocol/node',{paths:[extension]}))

async function smoke() {
  const cwd = resolve(__dirname,'../../..')
  const spec = serverFor(cwd,'',process.execPath)
  assert.deepEqual(spec.args,[join(cwd,'lang','crk'),'lsp','--stdio'])
  const temp = mkdtempSync(join(tmpdir(),'crk-protocol-'))
  const child = spawn(spec.command,spec.args,{...spec.options,stdio:['pipe','pipe','inherit']})
  const exited = once(child,'exit')
  const conn = protocol.createProtocolConnection(new protocol.StreamMessageReader(child.stdout),
    new protocol.StreamMessageWriter(child.stdin),console)
  const deadline = setTimeout(()=>{console.error('Protocol client timed out'); child.kill(); process.exitCode = 1},12000)
  try {
    if (process.env.CRK_TRACE) {
      child.stdout.on('data',chunk=>console.error('response',chunk.length,chunk.toString().slice(0,115)))
      child.on('exit',(code,signal)=>console.error('exit',code,signal))
    }
    conn.listen()
    const send = (type,params)=>conn.sendRequest(type,params)
    const init = await send(protocol.InitializeRequest.type,{processId:process.pid,rootUri:null,
      capabilities:{workspace:{workspaceEdit:{documentChanges:true}}}})
    assert.equal(init.capabilities.positionEncoding,'utf-16')
    await conn.sendNotification(protocol.InitializedNotification.type,{})
    const uri = pathToFileURL(join(temp,'Main.crk')).href
    const next = new Promise(resolve=>{
      conn.onNotification(protocol.PublishDiagnosticsNotification.type,resolve)
    })
    const text = 'import Text\nmain : () -> Text\nmain() = Text.upper(?name)'
    await conn.sendNotification(protocol.DidOpenTextDocumentNotification.type,{
      textDocument:{uri,languageId:'crk',version:1,text}
    })
    const diagnostics = await next
    assert.equal(diagnostics.diagnostics[0].code,'UNFILLED_HOLE')
    const pos = {textDocument:{uri},position:{line:2,character:16}}
    const hover = await send(protocol.HoverRequest.type,pos)
    assert.match(hover.contents.value,/Text.upper/)
    const def = await send(protocol.DefinitionRequest.type,pos)
    assert.match(def.uri,/stdlib\/Text.crk$/)
    await send(protocol.ShutdownRequest.type)
    await conn.sendNotification(protocol.ExitNotification.type)
    assert.equal((await exited)[0],0)
    console.log('Crk launcher, typed diagnostics, hover, definition and clean shutdown passed')
  } finally {
    clearTimeout(deadline)
    conn.dispose()
    if (child.exitCode === null) child.kill()
    rmSync(temp,{recursive:true,force:true})
  }
}
smoke().catch(e=>{console.error(e); process.exitCode=1})
