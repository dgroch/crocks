import { readFileSync } from 'node:fs'
import { context } from './context.mjs'
import { check } from './check.mjs'
import { standardDirectory } from './modules.mjs'
import { parse } from './parser.mjs'
import { show, accept, instantiate, substitute } from './types.mjs'
import { catalog, describe, location, overview } from './catalog.mjs'
import { fileSettings, findManifest, plan, project } from '../project/project.mjs'
import { fingerprint } from '../verify/identity.mjs'

function matches(actual,wanted) {
  try { accept(instantiate(substitute(actual,new Map())),instantiate(substitute(wanted,new Map())),{},true); return true }
  catch (e) { if (e instanceof SyntaxError) return false; throw e }
}

// The parser sees source spellings, while signatures carry linker keys. Resolve
// the user's type in entry scope before unification, including nested types.
function search(target,{aliases,rows},scope) {
  const declarations = parse('candidate : '+target)
  if (declarations.length !== 1) throw new SyntaxError('expected one type signature')
  const [wanted] = declarations
  function resolve(id,space) {
    if (id.startsWith('Prelude.')) return id.slice(8)
    if (id.includes('.')) return aliases.get(id) ?? id
    const local = scope?.get(space+':'+id)
    if (local) return local.key
    const choices = [...aliases].filter(([key])=>key.endsWith('.'+id) && !key.startsWith('Prelude.'))
    if (choices.length > 1) throw new SyntaxError('ambiguous '+id+'. Use '+choices.map(([key])=>key).join(' or '))
    return choices[0]?.[1] ?? id
  }
  function walk(t) {
    if (/^[A-Z]/.test(t.name)) t.name = resolve(t.name,'type')
    t.args.forEach(walk)
    if (t.name === 'Errors') t.args = [...new Map(t.args.map(a=>[a.name,a])).values()].sort((a,b)=>a.name < b.name ? -1 : 1)
  }
  walk(wanted.type)
  for (const r of wanted.requirements) {
    r.id = resolve(r.id,'interface')
    walk(r.type)
  }
  const needs = wanted.needs.map(id=>resolve(id,'service'))
  const fails = wanted.fails.map(id=>resolve(id,'type'))
  return rows.filter(({d,parent})=>{
    if (!matches(d.type,wanted.type)) return false
    if (wanted.type.params?.some((p,i)=>p.label && d.type.params[i]?.label !== p.label || p.block && !d.type.params[i]?.block)) return false
    if (!needs.every(id=>d.needs.includes(id) || parent?.kind === 'service' && parent.id === id)) return false
    if (!fails.every(id=>d.fails.includes(id))) return false
    return wanted.requirements.every(r=>parent?.kind === 'interface' && parent.id === r.id ||
      d.requirements.some(actual=>actual.id === r.id && matches(actual.type,r.type)))
  }).map(r=>r.signature)
}

export function holeInfo({m,node,block,locals,display},rows) {
  const suggestions = []
  for (const {d,signature,parent} of rows) {
    if ((!block && (signature.needs.length || signature.fails.length)) ||
        d.type.params?.some(p=>p.block) || !matches(d.type,node.inferred)) continue
    const [owner,id] = signature.name.split('.')
    let insert
    if (owner === 'Prelude') {
      insert = parent?.kind === 'service' ? signature.name.slice(8) :
        (m.scope.has('value:'+id) || locals.has(id) ? signature.name : id)
    } else if (parent?.kind === 'service') {
      if (m.scope.get('service:'+id)?.key === parent.id) insert = signature.name.slice(owner.length+1)
      else if (m.imports.get(owner)?.dep.exports.has('service:'+id)) insert = signature.name
    } else if (m.scope.get('value:'+id)?.key === d.id) insert = id
    else if (m.imports.get(owner)?.dep.exports.has('value:'+id)) insert = signature.name
    if (insert) suggestions.push({...signature,insert})
  }
  return {location:location(m,node),expected:display(show(node.inferred)),block:!!block,suggestions,
    locals:[...locals].filter(([,v])=>!v.block || block)
      .map(([id,v])=>({id,type:display(show(v.type)),matches:matches(v.type,node.inferred)}))}
}

export function query(command,target,file,paths = [],options = {}) {
  let graphs = [], revision, entries = [], scope
  const holes = command === 'hole' || command === 'context'
  const library = command === 'library' || options.library ||
    (!file && ['search','show'].includes(command) && !findManifest())
  if (library) file = standardDirectory
  if (file?.endsWith('.crk')) {
    const source = (options.readSource || (p=>readFileSync(p,'utf8')))(file)
    const {graph} = check(source,{filename:file,paths:fileSettings(file,paths).paths,graph:true,holes,readSource:options.readSource,hasSource:options.hasSource})
    graphs = [graph]
    scope = graph.root.scope
    entries = [file]
    revision = fingerprint(graph.order.map(m=>[m.name,m.text]))
  } else {
    const data = options.planned || plan(project(file,{paths}),{holes,readSource:options.readSource})
    graphs = data.checked.map(c=>c.graph)
    revision = data.revision
    entries = data.roots
  }
  const data = catalog(graphs)
  if (library) data.rows = data.rows.filter(r=>r.signature.exported)
  const {modules,nodes,rows} = data
  const base = {command,target,file,revision}
  if (command === 'library') {
    const list = [...modules.values()].filter(m=>!target || target.toLowerCase() === m.name.toLowerCase())
    if (!list.length) throw new SyntaxError('unknown module '+target+'. Run crk library to list modules')
    const items = list.map(m=>({name:m.name,file:m.file,exports:m.exports,
      types:m.shapes.filter(s=>s.exported),services:m.services,checks:m.checks}))
    return {...base,modules:items,counts:{modules:items.length,exports:items.reduce((n,m)=>n+m.exports.length,0)}}
  }
  if (command === 'explore') return {...base,...overview(data,entries)}
  if (command === 'search') return {...base,matches:search(target,data,scope)}
  if (command === 'hole') {
    const found = data.holes.filter(h=>h.node.id === target.replace(/^\?/, ''))
    if (!found.length) throw new SyntaxError('unknown hole '+target)
    return {...base,holes:found.map(h=>holeInfo(h,rows))}
  }
  const selected = [...nodes.values()].filter(n=>
    (!library || n.signature?.exported !== false && n.exported !== false) &&
    (n.name === target || n.name.slice(n.name.indexOf('.')+1) === target))
  if (command === 'context') return context(data,base,selected,{...options,library},holeInfo)
  if (!selected.length) throw new SyntaxError('unknown name or test '+target)
  const descriptions = selected.map(n=>describe(data,n))
  if (command === 'why') {
    const excluded = [...modules.values()].some(m=>m.adapters.length || m.shapes.some(d=>d.opaque)) ||
      selected.some(n=>n.integration)
    return {...base,checks:descriptions,cache:excluded ? 'fresh only' :
      'Eligible positives require a fresh audit. Signatures, providers, instances and verification settings are shared inputs.'}
  }
  return {...base,definitions:descriptions}
}
