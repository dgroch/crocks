import { exampleFor, signature } from '../checker/reference.mjs'
import { catalog } from '../checker/catalog.mjs'
import { holeInfo } from '../checker/queries.mjs'
import { show,resolve } from '../checker/types.mjs'

const kinds = {module:2,field:8,interface:11,service:11,function:12,variable:13,data:23,
  constructor:9,error:5,provider:19,test:24,law:24,contract:24}

const fence = source=>'```crk\n'+source.trimEnd()+'\n```'

export function documentation(f,detail) {
  const entry = f && exampleFor(f.name,f.location.file)
  if (entry) return {kind:'markdown',value:(detail ? fence(detail)+'\n\n' : '')+entry.summary+'\n\n'+fence(entry.source)}
}

function after(source,node,match) {
  const index = source.byStart.get(node.start)
  if (index === undefined) return node
  for (let i=index;i<Math.min(index+12,source.tokens.length);i++)
    if (match(source.tokens[i].text)) return source.tokens[i]
  return node
}

function walk(root,visit) {
  const seen = new WeakSet()
  function next(x) {
    if (!x || typeof x !== 'object' || seen.has(x)) return
    seen.add(x)
    visit(x)
    for (const [key,v] of Object.entries(x))
      if (!['effects','inferred','proofs','binders','link'].includes(key)) next(v)
  }
  next(root)
}

export function indexGraph(graph,get) {
  const data = catalog([graph])
  const declarations = new Map(), locals = new Map(), occurrences = [], holes = []
  function mention(source,span,symbol,definition=false,detail=symbol.detail) {
    const item = {source,start:span.start,end:span.end,symbol,definition,detail}
    occurrences.push(item)
    return item
  }
  function declare(source,node,name,kind,detail) {
    const last = name.split('.').at(-1)
    const token = ['law','contract','test'].includes(kind) ? node : after(source,node,s=>s===last)
    const symbol = {key:source.uri+'#'+token.start,name,kind:kinds[kind] || 13,detail,
      location:source.location(token)}
    declarations.set(name,symbol)
    mention(source,token,symbol,true)
    return symbol
  }
  for (const node of data.nodes.values()) {
    const source = get(node.location.file)
    const detail = node.signature ? signature(node.signature) : node.source.split('\n')[0]
    const symbol = declare(source,source.span(node.location),node.name,node.kind,detail)
    if (node.signature) symbol.signature = node.signature
  }
  for (const m of graph.order) {
    const source = get(m.file)
    if (m.header) declare(source,m.header,m.name,'module','module '+m.name)
    for (const d of m.items) if (d.kind === 'data') for (const f of d.fields || []) {
      const name = graph.origins.get(d.id)+'.'+f.id
      declare(source,f,name,'field',name+' : '+graph.display(show(f.value)))
    }
    for (const d of m.items) for (const ctor of d.constructors || []) {
      const name = graph.origins.get(ctor.id)
      if (name && !declarations.has(name)) declare(source,ctor,name,'constructor',graph.display(ctor.id+' · '+d.id))
    }
    walk(m.items,x=>{
      for (const {id,slot} of x.binders || []) {
        const decl = after(source,x,s=>s===id)
        const type = graph.localTypes?.get(slot)
        const symbol = {key:source.uri+'#'+decl.start+':'+id,name:id,kind:kinds.variable,
          detail:id+(type ? ' : '+graph.display(show(type)) : ''),location:source.location(decl)}
        locals.set(slot,symbol)
        mention(source,decl,symbol,true)
      }
    })
  }
  for (const m of graph.order) {
    const source = get(m.file)
    for (const {d,dep} of m.imports.values()) {
      const symbol = declarations.get(dep.name)
      if (symbol) mention(source,after(source,d,s=>s===dep.name),symbol)
    }
    walk(m.items,x=>{
      if (x.start === undefined) return
      let symbol
      if (x.kind === 'select' && x.value.inferred) {
        const owner = graph.origins.get(resolve(x.value.inferred).name)
        const field = declarations.get(owner+'.'+x.field)
        if (field) mention(source,after(source,x,s=>s===x.field),field,false,
          field.name+' : '+graph.display(show(x.inferred)))
      }
      if (x.kind === 'ref') symbol = x.slot !== undefined ? locals.get(x.slot) : declarations.get(x.ref)
      else if (x.kind === 'eq' && !x.service) symbol = declarations.get(graph.origins.get(x.id))
      else if (x.kind === 'token' && x.name && x.args && /^[A-Z]/.test(x.name))
        symbol = declarations.get(graph.origins.get(x.name)) || declarations.get('Prelude.'+x.name)
      if (symbol) {
        const span = source.reference(x,symbol.name)
        const type = x.inferred && graph.display(show(x.inferred)).replace(/^\((\w+)\) ->/,'$1 ->')
        const detail = type && symbol.detail.startsWith(symbol.name+' : ') &&
          !symbol.detail.startsWith(symbol.name+' : '+type) ? symbol.detail+'\nHere · '+type : symbol.detail
        mention(source,span,symbol,false,detail)
      }
    })
  }
  for (const h of data.holes) {
    const source = get(h.m.file)
    const span = {start:h.node.start,end:after(source,h.node,s=>s===h.node.id).end}
    const info = holeInfo(h,data.rows)
    const detail = '?'+h.node.id+' : '+info.expected
    holes.push({source,...span,detail,info})
  }
  const root = graph.root
  return {root,graph,data,declarations,occurrences,holes}
}

export function at(index,source,position) {
  if (!index) return
  const byte = source.offset(position)
  const matches = [...index.holes,...index.occurrences].filter(x=>x.source.file === source.file &&
    x.start <= byte && byte <= x.end)
  return matches.sort((a,b)=>Number(a.end===byte)-Number(b.end===byte) || (a.end-a.start)-(b.end-b.start))[0]
}

export function holeCompletions(hole) {
  const {info,source,start,end} = hole
  const result = new Map()
  function offer(label,detail,rank,f) {
    if (!result.has(label)) result.set(label,{label,kind:rank ? 3 : 6,detail,documentation:documentation(f),sortText:rank+label,
      textEdit:{range:source.range(start,end),newText:label}})
  }
  for (const x of info.locals) if (x.matches) offer(x.id,x.type,0)
  for (const s of info.suggestions) offer(s.insert,signature(s),1,s)
  return [...result.values()]
}
