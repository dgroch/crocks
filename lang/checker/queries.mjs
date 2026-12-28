import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { check } from './check.mjs'
import { parse } from './parser.mjs'
import { show, accept, instantiate, substitute } from './types.mjs'

const location = (m,x) => ({file:m.file,line:x.line,column:x.column})
function matches(actual,wanted) {
  try { accept(instantiate(actual),instantiate(substitute(wanted,new Map())),{},true); return true }
  catch (e) { if (e instanceof SyntaxError) return false; throw e }
}

// Queries inspect the same resolved definitions as the checker. They never
// evaluate an adapter or compile an incomplete expression.
export function query(command,target,file,paths = []) {
  const source = readFileSync(file,'utf8')
  const {graph} = check(source,{filename:file,paths,graph:true,holes:command === 'hole'})
  const revision = createHash('sha256').update(JSON.stringify(graph.order.map(m=>m.text))).digest('hex')
  const rows = [], nodes = new Map()
  const display = graph.display
  function collect(x,refs) {
    if (!x || typeof x !== 'object') return
    if (x.kind === 'ref' && x.ref) refs.add(x.ref)
    if (x.provider) refs.add(graph.origins.get(x.provider) || x.provider)
    if (x.base && graph.origins.has(x.base)) refs.add(graph.origins.get(x.base))
    for (const [key,child] of Object.entries(x))
      if (!['effects','inferred','proofs'].includes(key)) collect(child,refs)
  }
  for (const m of graph.order) for (const d of m.items) {
    const name = graph.origins.get(d.id) || (d.title ? m.name+'.'+JSON.parse(d.title) : null)
    if (!name || !['eq','test','law','provider','sig'].includes(d.kind)) continue
    if (!nodes.has(name)) nodes.set(name,{name,kind:d.kind,location:location(m,d),refs:new Set()})
    const node = nodes.get(name)
    if (d.kind === 'sig') {
      const signature = {name,location:location(m,d),type:display(show(d.type)),
        needs:d.needs.map(display),fails:d.fails.map(display),given:d.requirements.map(r=>display(r.id+'('+show(r.type)+')'))}
      rows.push({signature,d,m})
      node.signature = signature
    } else collect(d,node.refs)
  }
  function reachable(node,seen = new Set()) {
    for (const name of node.refs) if (!seen.has(name)) {
      seen.add(name)
      if (nodes.has(name)) reachable(nodes.get(name),seen)
    }
    return seen
  }
  const find = (node) => node.name === target || node.name.slice(node.name.indexOf('.')+1) === target
  const base = {command,target,file,revision}
  if (command === 'search') {
    const wanted = parse('candidate : '+target)[0].type
    return {...base,matches:rows.filter(({d})=>matches(d.type,wanted)).map(r=>r.signature)}
  }
  if (command === 'hole') {
    const holes = graph.holes.filter(h=>h.node.id === target.replace(/^\?/, ''))
    if (!holes.length) throw new SyntaxError('unknown hole '+target)
    return {...base,holes:holes.map(({node,locals})=>{
      const m = graph.context.get(node)
      const suggestions = []
      for (const {d,signature} of rows) {
        if (d.needs.length || d.fails.length || d.type.params?.some(p=>p.block) || !matches(d.type,node.inferred)) continue
        const [owner,id] = signature.name.split('.')
        if (m.scope.get('value:'+id)?.key === d.id) suggestions.push({...signature,insert:id})
        else if (m.imports.get(owner)?.dep.exports.has('value:'+id)) suggestions.push({...signature,insert:signature.name})
      }
      return {location:location(m,node),expected:display(show(node.inferred)),suggestions,
        locals:[...locals].filter(([,v])=>!v.block).map(([id,v])=>({id,type:display(show(v.type))}))}
    })}
  }
  const selected = [...nodes.values()].filter(find)
  if (!selected.length) throw new SyntaxError('unknown name or test '+target)
  const descriptions = selected.map(node=>{
    const callers = [], checks = []
    for (const other of nodes.values()) {
      if (other.refs.has(node.name)) callers.push(other.name)
      if (['test','law'].includes(other.kind) && reachable(other).has(node.name)) checks.push(other.name)
    }
    return {name:node.name,location:node.location,signature:node.signature,callers,checks,
      dependencies:[...reachable(node)].sort()}
  })
  if (command === 'why') {
    const excluded = graph.items.some(d=>d.kind === 'foreign' || d.opaque || d.integration && d.title && find({name:'test.'+JSON.parse(d.title)}))
    return {...base,checks:descriptions,cache:excluded ? 'fresh only' :
      'Eligible positives require a fresh audit. Signatures, providers, instances and verification settings are shared inputs.'}
  }
  return {...base,definitions:descriptions}
}
