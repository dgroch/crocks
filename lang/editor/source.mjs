import { pathToFileURL } from 'node:url'
import { tokenize } from '../checker/source.mjs'
import { revisionOf } from '../checker/diagnostics.mjs'

// The lexer records half-open UTF-8 byte spans. LSP positions count UTF-16
// code units within a line, independent of the line terminator.
export class Source {
  constructor(file,text,version = null,uri = pathToFileURL(file).href) {
    this.file = file
    this.uri = uri
    this.text = text
    this.bytes = Buffer.from(text)
    this.version = version
    this.revision = revisionOf(text)
    this.lines = text.split('\n')
    this.starts = [0]
    for (const line of this.lines) this.starts.push(this.starts.at(-1)+Buffer.byteLength(line)+1)
    this.tokens = tokenize(text).filter(t=>t.kind === 'token')
    this.byStart = new Map(this.tokens.map((t,i)=>[t.start,i]))
    this.byLine = new Map(this.tokens.map(t=>[t.line+':'+t.column,t]))
  }
  position(byte) {
    const offset = Math.min(this.bytes.length,Math.max(0,byte))
    let lo = 0, hi = this.lines.length
    while (lo+1 < hi) {
      const mid = (lo+hi)>>>1
      if (this.starts[mid] <= offset) lo = mid
      else hi = mid
    }
    const character = this.bytes.toString('utf8',this.starts[lo],offset).replace(/\r$/,'').length
    return {line:lo,character}
  }
  offset({line,character}) {
    if (line >= this.lines.length) return this.bytes.length
    const text = this.lines[Math.max(0,line)].replace(/\r$/,'')
    return this.starts[Math.max(0,line)]+Buffer.byteLength(text.slice(0,Math.max(0,character)))
  }
  range(start = 0,end = start) {
    return {start:this.position(start),end:this.position(end)}
  }
  location(span) {
    return {uri:this.uri,range:this.range(span.start,span.end)}
  }
  span(node) {
    if (node.start !== undefined) return node
    return this.byLine.get(node.line+':'+node.column) || {start:0,end:0}
  }
  // A qualified reference points at its first token in the checked AST.
  // Select the complete spelling without extending into a record accessor.
  reference(node,name) {
    const index = this.byStart.get(node.start)
    if (index === undefined) return node
    const last = name.split('.').at(-1)
    let i = index
    while (this.tokens[i].text !== last && this.tokens[i+1]?.text === '.' && this.tokens[i+2]) i+=2
    return {start:node.start,end:this.tokens[i].end}
  }
  change(changes,version) {
    let next = this
    for (const {range,text} of changes) {
      const updated = !range ? text : next.bytes.toString('utf8',0,next.offset(range.start))+
        text+next.bytes.toString('utf8',next.offset(range.end))
      next = new Source(this.file,updated,version,this.uri)
    }
    return next
  }
}
