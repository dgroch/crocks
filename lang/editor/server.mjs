import { Workspace } from './workspace.mjs'

const capabilities = {
  positionEncoding:'utf-16',
  textDocumentSync:{openClose:true,change:2,save:{includeText:true}},
  hoverProvider:true,definitionProvider:true,referencesProvider:true,
  signatureHelpProvider:{triggerCharacters:['(',','],retriggerCharacters:[',']},
  completionProvider:{triggerCharacters:['.','?']},documentSymbolProvider:true,
  workspaceSymbolProvider:true,codeActionProvider:{codeActionKinds:['quickfix']},
  documentFormattingProvider:true
}
const updates = new Set(['textDocument/didOpen','textDocument/didChange','textDocument/didSave',
  'textDocument/didClose','workspace/didChangeWatchedFiles'])

export function encode(message) {
  const bytes = Buffer.from(JSON.stringify(message))
  return Buffer.concat([Buffer.from('Content-Length: '+bytes.length+'\r\n\r\n'),bytes])
}

export class Frames {
  buffer = Buffer.alloc(0)
  push(chunk) {
    this.buffer = Buffer.concat([this.buffer,chunk])
    const messages = []
    for (;;) {
      const split = this.buffer.indexOf('\r\n\r\n')
      if (split < 0) {
        if (this.buffer.length>16384) throw new Error('oversized LSP header')
        return messages
      }
      const header = this.buffer.toString('ascii',0,split)
      const length = Number(header.match(/^Content-Length:\s*(\d+)\s*$/im)?.[1])
      if (!Number.isSafeInteger(length) || length>32*1024*1024) throw new Error('invalid LSP Content-Length')
      if (this.buffer.length < split+4+length) return messages
      messages.push(this.buffer.toString('utf8',split+4,split+4+length))
      this.buffer = this.buffer.subarray(split+4+length)
    }
  }
}

export async function serve(input=process.stdin,output=process.stdout) {
  const send = data=>output.write(encode({jsonrpc:'2.0',...data}))
  const notify = (method,params)=>send({method,params})
  const workspace = new Workspace(notify)
  const frames = new Frames()
  const error = (id,code,message)=>send({id,error:{code,message}})
  let initialized = false, shutdown = false
  for await (const chunk of input) {
    for (const frame of frames.push(chunk)) {
      let request
      try { request = JSON.parse(frame) }
      catch { error(null,-32700,'Invalid JSON'); continue }
      if (request?.jsonrpc !== '2.0' || typeof request.method !== 'string') {
        error(request?.id ?? null,-32600,'Invalid request')
        continue
      }
      const {id,method,params={}} = request
      if (method === 'exit') return shutdown ? 0 : 1
      if (!initialized && method !== 'initialize' || shutdown) {
        if (id !== undefined) error(id,shutdown ? -32600 : -32002,shutdown ? 'Server shut down' : 'Initialize first')
        continue
      }
      try {
        if (method === 'initialize') {
          if (initialized) { error(id,-32600,'Already initialized'); continue }
          initialized = true
          workspace.versioned = !!params.capabilities?.workspace?.workspaceEdit?.documentChanges
          send({id,result:{capabilities,serverInfo:{name:'Crk'}}})
        } else if (method === 'shutdown') {
          shutdown = true
          send({id,result:null})
        } else if (updates.has(method)) workspace.update(method,params)
        else if (id !== undefined) {
          if (!method.startsWith('textDocument/') && method !== 'workspace/symbol') {
            error(id,-32601,'Unsupported method '+method)
            continue
          }
          const result = workspace.request(method,params)
          if (result === undefined) error(id,-32601,'Unsupported method '+method)
          else send({id,result})
        }
      } catch (e) {
        if (id !== undefined) error(id,-32602,e.message)
        else notify('window/logMessage',{type:1,message:e.message})
      }
    }
  }
  return shutdown || !initialized ? 0 : 1
}
