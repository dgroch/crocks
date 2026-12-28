import { revisionOf } from './diagnostics.mjs'
import { sourceTree } from './parser.mjs'

const owner = name => name.split('.')[0]
const knownType = n => ['data','interface','service','error'].includes(n?.kind)
const where = n => n.location.file+':'+n.location.line
function signature({name,type,given,needs,fails}) {
  return name+' : '+type+(given.length ? ' given '+given.join(', ') : '')+
    (needs.length ? ' needs '+needs.join(', ') : '')+(fails.length ? ' fails '+fails.join(', ') : '')
}

// Bound the actual UTF-8 payload, including section headings and the final LF.
// Never cut a signature, source fragment or code point in two.
function budget(maxBytes = 8192) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 256) throw new SyntaxError('--max-bytes must be an integer of at least 256')
  let content = '', previous, omitted = 0, bytes = 0
  const sizes = []
  function add(section,line) {
    const chunk = (section === previous || !section ? '' : '\n## '+section+'\n')+line+'\n'
    const size = Buffer.byteLength(chunk)
    if (size+bytes > maxBytes) { omitted++; return false }
    content += chunk
    sizes.push([chunk.length,size])
    bytes += size
    previous = section
    return true
  }
  function result() {
    while (omitted) {
      const note = '\n… '+omitted+' omitted. Increase --max-bytes for more.\n'
      if (bytes + Buffer.byteLength(note) <= maxBytes) {
        content += note
        bytes += Buffer.byteLength(note)
        break
      }
      const [length,size] = sizes.pop()
      content = content.slice(0,-length)
      bytes -= size
      omitted++
    }
    return {maxBytes,bytes,omitted,content}
  }
  return {add,result}
}

// Keep edit addresses in the lossless tree, never the linked semantic tree.
// Nested operation signatures belong to their interface/service/foreign node.
function selection(source,node) {
  const tree = sourceTree(source)
  const parts = new Map()
  for (const [i,child] of tree.children.entries())
    if (child.children) parts.set(child.start,{kind:child.kind,path:[i],start:child.start,end:child.end})
  const spans = node.starts.map(start=>parts.get(start) ||
    [...parts.values()].find(part=>part.start <= start && start < part.end)).filter(Boolean)
  return {file:node.location.file,revision:revisionOf(source),spans}
}

export function context(data,base,selected,{maxBytes,library},info) {
  const {target} = base
  const {modules,nodes,sources,constructors} = data
  const {add,result} = budget(maxBytes)
  const module = modules.get(target)
  if (!target || module) {
    const list = module ? [module] : [...modules.values()].filter(m=>library || m.name !== 'Prelude')
    add('','Crk · '+list.length+' module(s) · crk context Module.name for source and related checks')
    for (const m of list) {
      const header = m.name+' · '+m.exports.length+' signatures · '+m.checks.length+' checks'+
        (m.imports.length ? ' · imports '+m.imports.join(', ') : '')
      add('Modules',header)
    }
    if (module) {
      add('Source',module.file)
      for (const {name,kind,exported} of module.shapes)
        if (exported || !library) add('Types',kind+' '+name)
      for (const s of module.exports) add('Exports',signature(s))
      if (!library) for (const n of nodes.values())
        if (owner(n.name) === target && n.signature && !n.signature.exported) add('Private',signature(n.signature))
      for (const a of module.adapters) add('Foreign',a.specifier+' · '+a.methods.join(', '))
      for (const c of module.checks) add('Declared checks',c.kind+' '+c.name)
    }
    return {...base,...result()}
  }
  if (!selected.length) throw new SyntaxError('unknown name or test '+target+'. Try crk context --project DIR')
  if (selected.length > 1) {
    add('','Multiple declarations match. Use a qualified name.')
    for (const n of selected) add('Choices',(n.signature ? signature(n.signature) : n.name)+' · '+where(n))
    return {...base,ambiguous:true,...result()}
  }
  const [n] = selected
  const source = sources.get(n.location.file)
  const {file,revision,spans} = selection(source,n)
  const focus = {name:n.name,file,revision,paths:spans.slice(0,16),morePaths:Math.max(0,spans.length-16)}
  add('',n.name+' · '+where(n))
  if (n.signature) add('',signature(n.signature))
  const bytes = Buffer.from(source)
  for (const {start,end} of spans) add('Source',bytes.subarray(start,end).toString())
  for (const h of data.holes) {
    if (h.m.file !== file || !spans.some(p=>h.node.start>=p.start && h.node.start<p.end)) continue
    const {expected,locals,suggestions} = info(h,data.rows)
    const candidates = [...locals.filter(l=>l.matches).map(l=>l.id),...suggestions.map(s=>s.insert)]
    add('Holes','?'+h.node.id+' : '+expected+(candidates.length ? ' · try '+candidates.slice(0,6).join(', ') : ''))
  }
  const shapes = new Set()
  function types(s) {
    for (const id of signature(s).slice(s.name.length).match(/\b[A-Z]\w*(?:\.[A-Z]\w*)?/g) || []) {
      const key = id.includes('.') ? id : owner(s.name)+'.'+id
      const shape = nodes.get(key) || nodes.get('Prelude.'+id)
      if (knownType(shape) && shape !== n) shapes.add(shape)
    }
  }
  if (n.signature) types(n.signature)
  const dependencies = []
  for (const name of n.refs) {
    const dep = nodes.get(constructors.get(name) || name)
    if (!dep || dep === n) continue
    if (knownType(dep)) shapes.add(dep)
    else {
      dependencies.push(dep)
      if (dep.signature) types(dep.signature)
    }
  }
  for (const def of shapes) add('Types and services',def.name+'\n'+def.source)
  for (const dep of dependencies) add('Uses',dep.signature ? signature(dep.signature) : dep.name)
  for (const id of n.callers) {
    const caller = nodes.get(id)
    if (caller.integration === undefined && caller !== n)
      add('Called by',(caller.signature ? signature(caller.signature) : id)+' · '+where(caller))
  }
  for (const id of n.checks) {
    const example = nodes.get(id)
    add('Related checks (static)',where(example)+'\n'+example.source)
  }
  return {...base,focus,...result()}
}
