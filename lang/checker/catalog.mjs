import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { exampleFor } from './reference.mjs'
import { parse } from './parser.mjs'
import { textValue } from './source.mjs'
import { ty } from './print.mjs'

export const location = (m,x) => ({file:m.file,line:x.line,column:x.column})
const builtins = fileURLToPath(new URL('./prelude.crk',import.meta.url))
const text = readFileSync(builtins,'utf8')
const prelude = {name:'Prelude',file:builtins,text,items:parse(text),imports:new Map()}

function references(x,refs,graph) {
  if (!x || typeof x !== 'object') return
  if (x.kind === 'ref' && x.ref) refs.add(x.ref)
  if (x.provider) refs.add(graph.origins.get(x.provider) || x.provider)
  if (x.base && graph.origins.has(x.base)) refs.add(graph.origins.get(x.base))
  for (const [key,child] of Object.entries(x))
    if (!['effects','inferred','proofs'].includes(key)) references(child,refs,graph)
}

function signature(name,d,m,display,parent) {
  const needs = parent?.kind === 'service' ? [display(parent.id)] : d.needs.map(display)
  const fails = d.fails.map(display)
  const given = d.requirements.map(r=>display(r.id+'('+ty(r.type)+')'))
  if (parent?.kind === 'interface') given.unshift(display(parent.id)+'('+parent.variable+')')
  const parameters = d.type.params?.map(p=>({label:p.label,block:!!p.block,type:display(ty(p.type))}))
  return {name,location:location(m,d),type:display(ty(d.type)),parameters,needs,fails,given}
}

// A catalog describes static source relationships, never runtime coverage.
// Different entries may share a dependency. Index its declarations only once.
export function catalog(graphs) {
  const sources = new Map(), constructors = new Map()
  const modules = new Map(), nodes = new Map(), rows = [], aliases = new Map(), holes = []
  function add(m,graph) {
    if (modules.has(m.name)) return
    sources.set(m.file,m.text)
    const standard = m === prelude
    const display = graph.display
    const key = id => graph.origins.get(id) || m.name+'.'+id
    const shapes = [], services = [], adapters = [], checks = [], exports = [], pending = []
    const bytes = Buffer.from(m.text)
    function symbol(name,d,kind,source) {
      const node = {name,kind,location:location(m,d),starts:[d.start],source,refs:new Set(),callers:[],checks:[]}
      nodes.set(name,node)
      return node
    }
    function register(d,parent,source) {
      if (standard && d.id === 'quotient_bits') return
      const name = parent?.kind === 'service' ? key(parent.id)+'.'+d.id : key(d.id)
      const node = symbol(name,d,'function',source)
      node.signature = signature(name,d,m,display,parent)
      const exported = standard || (!m.header && d.id === 'main') ||
        [...m.exports.values()].some(item=>item.d === d || parent && item.d === parent)
      node.signature.exported = exported
      if (exported) exports.push(node.signature)
      rows.push({signature:node.signature,d,m,parent})
    }
    for (const [i,d] of m.items.entries()) {
      const source = bytes.subarray(d.start,m.items[i+1]?.start ?? bytes.length).toString().trimEnd()
      if (d.kind === 'sig') register(d,null,source)
      if (d.kind === 'eq') {
        const node = nodes.get(key(d.id))
        if (node) {
          references(d,node.refs,graph)
          node.starts.push(d.start)
          node.source += '\n'+source
        }
      }
      if (['data','error','interface','service'].includes(d.kind)) {
        const name = key(d.id)
        aliases.set(name,d.id)
        for (const c of d.constructors || []) constructors.set(key(c.id),name)
        const node = symbol(name,d,d.kind,source)
        node.exported = standard || [...m.exports.values()].some(item=>item.d === d)
        if (d.kind === 'service') services.push(name)
        else shapes.push({name,kind:d.kind,location:node.location,opaque:!!d.opaque,exported:node.exported})
      }
      if (d.kind === 'provider') {
        const node = symbol(key(d.id),d,d.kind,source)
        references(d,node.refs,graph)
      }
      if (d.kind === 'foreign')
        adapters.push({specifier:textValue(d.path),methods:d.methods.map(op=>key(op.id)),location:location(m,d)})
      if (['interface','foreign','service'].includes(d.kind))
        for (const op of d.methods) if (op.kind === 'sig') register(op,d,source)
      if (['test','law','contract'].includes(d.kind)) {
        const title = d.title ? textValue(d.title) : 'contract '+display(d.id)+' at '+d.line
        pending.push({name:m.name+'.'+title,title,d,source})
      }
    }
    // Test titles are arbitrary text. A test called "price" must not replace
    // the function price in the catalog, regardless of declaration order.
    const titles = new Set(pending.map(p=>p.name))
    const fields = new Set(m.items.flatMap(d=>(d.fields || []).map(f=>key(d.id)+'.'+f.id)))
    for (const {name,title,d,source} of pending) {
      let id = name
      if (nodes.has(id) || constructors.has(id) || fields.has(id)) {
        id = m.name+'.'+d.kind+' '+JSON.stringify(title)
        while (titles.has(id) || nodes.has(id)) id += ' @'+d.line
      }
      const node = symbol(id,d,d.kind,source)
      references(d,node.refs,graph)
      node.integration = !!d.integration
      checks.push({name:node.name,kind:d.kind,integration:node.integration,location:node.location})
    }
    modules.set(m.name,{name:m.name,file:m.file,imports:[...m.imports.keys()],exports,shapes,services,adapters,checks})
  }
  for (const graph of graphs) {
    for (const m of graph.order) add(m,graph)
    for (const hole of graph.holes || []) {
      const m = graph.context.get(hole.node)
      if (!holes.some(h=>h.m.file === m.file && h.node.start === hole.node.start))
        holes.push({m,...hole,display:graph.display})
    }
  }
  add(prelude,{origins:new Map(),display:s=>s})
  function reachable(node,seen = new Set()) {
    for (const name of node.refs) if (!seen.has(name)) {
      seen.add(name)
      if (nodes.has(name)) reachable(nodes.get(name),seen)
    }
    return seen
  }
  for (const node of nodes.values()) {
    for (const name of node.refs) nodes.get(name)?.callers.push(node.name)
    if (node.integration !== undefined)
      for (const name of reachable(node)) nodes.get(name)?.checks.push(node.name)
  }
  return {modules,nodes,rows,aliases,holes,reachable,sources,constructors}
}

export function describe(data,node) {
  const {name,kind,location,signature,callers,checks,source} = node
  return {name,kind,location,signature,callers,checks,source,
    usage:signature ? exampleFor(name,location.file) : undefined,
    examples:checks.slice(0,3).map(id=>({name:id,location:data.nodes.get(id).location})),
    dependencies:[...data.reachable(node)].sort()}
}

export function overview({modules,nodes},entries) {
  const items = [...modules.values()].filter(m=>m.name !== 'Prelude')
  for (const item of items) {
    item.importedBy = items.filter(other=>other.imports.includes(item.name)).map(o=>o.name)
    item.functions = item.exports.map(({name})=>{
      const node = nodes.get(name)
      return {name,callers:node.callers,checks:node.checks}
    })
  }
  return {entries,modules:items,counts:{modules:items.length,exports:items.reduce((n,m)=>n+m.exports.length,0),
    checks:items.reduce((n,m)=>n+m.checks.length,0),foreign:items.reduce((n,m)=>n+m.adapters.length,0)}}
}
