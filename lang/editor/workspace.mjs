import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { check } from '../checker/check.mjs'
import { catalog } from '../checker/catalog.mjs'
import { diagnostic } from '../checker/diagnostics.mjs'
import { checkedFormat } from '../checker/format.mjs'
import { findImport,standardDirectory } from '../checker/modules.mjs'
import { findManifest,project } from '../project/project.mjs'
import { Source } from './source.mjs'
import { signature } from '../checker/reference.mjs'
import { indexGraph, at, documentation, holeCompletions } from './index.mjs'

const prelude = catalog([]).modules.get('Prelude')
const local = uri=>resolve(fileURLToPath(uri))
const before = (a,b)=>a.line<b.line || a.line===b.line && a.character<=b.character
const intersects = (a,b)=>!b || before(a.start,b.end) && before(b.start,a.end)
const filename = s=>basename(s,'.crk')

export class Workspace {
  constructor(notify) {
    this.notify = notify
    this.open = new Map()
    this.invalidate()
  }
  invalidate() {
    this.sources = new Map(this.open)
    this.analyses = new Map()
    this.projects = new Map()
  }
  get(file) {
    file = resolve(file)
    if (!this.sources.has(file)) this.sources.set(file,new Source(file,readFileSync(file,'utf8')))
    return this.sources.get(file)
  }
  exists(file) { return this.open.has(resolve(file)) || existsSync(file) }
  projectFor(file) {
    const config = findManifest(dirname(file))
    if (!config) return {files:[file],paths:[dirname(file)]}
    if (!this.projects.has(config)) this.projects.set(config,project(config))
    return this.projects.get(config)
  }
  analyze(file) {
    if (this.analyses.has(file)) return this.analyses.get(file)
    const source = this.get(file)
    const state = {source,problems:[]}
    this.analyses.set(file,state)
    try {
      const {paths} = this.projectFor(file)
      const report = check(source.text,{filename:file,paths,graph:true,holes:true,localTypes:true,
        readSource:f=>this.get(f).text,hasSource:f=>this.exists(f)})
      const index = state.index = indexGraph(report.graph,f=>this.get(f))
      for (const hole of index.holes) if (hole.source.file === file)
        state.problems.push({hole,range:source.range(hole.start,hole.end),code:'UNFILLED_HOLE',
          message:'Expected '+hole.info.expected+(hole.info.block ? ' in a block position' : '')})
    } catch (e) {
      const origin = e.file ? resolve(e.file) : file
      const target = this.get(origin)
      e.source ??= target.text
      const issue = diagnostic(e.message,origin,'check',1,e)
      const span = issue.span || target.span(issue)
      const problem = {code:issue.code,message:issue.message,
        range:target.range(span.start,span.end),suggestion:issue.suggestion}
      if (file !== origin) {
        const dep = source.tokens.find((t,i)=>t.text === filename(origin) && source.tokens[i-1]?.text === 'import')
        problem.relatedInformation = [{location:target.location(span),message:issue.message}]
        problem.message = basename(origin)+' · '+issue.message
        problem.range = source.range(dep?.start,dep?.end)
      } else if (issue.edit && issue.revision === source.revision) problem.edit = issue.edit
      state.problems.push(problem)
    }
    return state
  }
  publish(changed) {
    if (!changed) this.invalidate()
    else {
      this.sources.set(changed,this.open.get(changed))
      for (const [file,state] of this.analyses) {
        // Invalid sources may have stopped before recording an import. Retry
        // them too. Opening, closing and filesystem changes redo discovery.
        if (!state.index || state.index.graph.order.some(m=>m.file === changed)) this.analyses.delete(file)
      }
    }
    for (const [file,source] of this.open) {
      if (this.analyses.has(file)) continue
      const {problems} = this.analyze(file)
      const diagnostics = problems.map(({code,message,suggestion,range,relatedInformation})=>({
        range,code,source:'crk',severity:1,message:message+(suggestion ? '\n'+suggestion : ''),
        data:{revision:source.revision},relatedInformation}))
      this.notify('textDocument/publishDiagnostics',{uri:source.uri,version:source.version,diagnostics})
    }
  }
  update(method,params) {
    if (method === 'workspace/didChangeWatchedFiles') return this.publish()
    const doc = params.textDocument, file = local(doc.uri), current = this.open.get(file)
    if (method === 'textDocument/didClose') {
      this.open.delete(file)
      this.notify('textDocument/publishDiagnostics',{uri:doc.uri,diagnostics:[]})
    } else if (method === 'textDocument/didOpen') {
      this.open.set(file,new Source(file,doc.text,doc.version,doc.uri))
    } else if (method === 'textDocument/didChange') {
      if (!current || doc.version <= current.version) return
      this.open.set(file,current.change(params.contentChanges,doc.version))
    } else if (method === 'textDocument/didSave' && current && params.text !== undefined)
      this.open.set(file,new Source(file,params.text,current.version,doc.uri))
    this.publish(method==='textDocument/didChange' ? file : undefined)
  }
  projectIndexes(file) {
    const targets = new Set(file ? [file] : this.open.keys())
    for (const f of [...targets]) {
      try { for (const src of this.projectFor(f).files) targets.add(src) } catch { /* use the open files */ }
    }
    for (const path of this.open.keys()) targets.add(path)
    return [...targets].map(path=>this.analyze(path).index).filter(Boolean)
  }
  symbols(file,query='') {
    const items = new Map()
    const indices = file ? [this.analyze(file).index].filter(Boolean) : this.projectIndexes()
    for (const index of indices) for (const s of index.declarations.values()) {
      if (file ? local(s.location.uri)!==file : s.name.startsWith('Prelude.')) continue
      if (s.name.toLowerCase().includes(query.toLowerCase()))
        items.set(s.key,{name:s.name,kind:s.kind,location:s.location})
    }
    return [...items.values()]
  }
  references(item,include) {
    if (!item?.symbol) return []
    const refs = new Map()
    for (const i of this.projectIndexes(item.source.file)) for (const ref of i.occurrences) {
      if (ref.symbol.key !== item.symbol.key || !include && ref.definition) continue
      refs.set(ref.source.uri+'#'+ref.start,ref.source.location(ref))
    }
    return [...refs.values()]
  }
  completions(state,position,item) {
    if (item?.info) return holeCompletions(item)
    const {source,index} = state
    const prefix = (source.lines[position.line] || '').slice(0,position.character)
    const output = new Map()
    let paths = []
    try { paths = this.projectFor(source.file).paths } catch { /* invalid manifest */ }
    const offer = (label,detail,kind=3,f)=>output.set(label,{label,detail,kind,documentation:documentation(f)})
    if (/^\s*import\s+\w*$/.test(prefix)) {
      for (const dir of [standardDirectory,...paths,dirname(source.file)]) {
        try {
          for (const name of readdirSync(dir)) if (/^[A-Z]\w*\.crk$/.test(name))
            offer(filename(name),resolve(dir,name),9)
        } catch { /* a search path may be absent */ }
      }
      for (const file of this.open.keys()) offer(filename(file),file,9)
      output.delete(filename(source.file))
      return [...output.values()]
    }
    const qualifier = prefix.match(/(?:^|[^\w.])([A-Z]\w*)(?:\.([A-Z]\w*))?\.\w*$/)
    // Ask the checker for the visible, instantiated fields at an unfinished
    // selection. This respects private records and nested generic fields.
    const access = prefix.match(/\b[a-z]\w*(\.\w*)$/)
    if (!qualifier && access) {
      const offset = source.offset(position)
      const dot = offset-Buffer.byteLength(access[1])
      const tail = source.bytes.toString('utf8',offset).replace(/^\w*/,'')
      const probe = source.bytes.toString('utf8',0,dot)+'.crkEditorMissingField'+tail
      try {
        check(probe,{filename:source.file,paths,holes:true,readSource:f=>this.get(f).text,hasSource:f=>this.exists(f)})
      } catch (e) {
        if (e.offset === dot && e.details?.code === 'UNKNOWN_FIELD')
          for (const [name,type] of Object.entries(e.details.fields || {})) offer(name,name+' : '+type,5)
      }
      return [...output.values()]
    }
    if (qualifier) {
      const [,name,service] = qualifier
      if (['Prelude','Clock','Console'].includes(name)) {
        const qualified = name==='Prelude' ? 'Prelude.' : 'Prelude.'+name+'.'
        for (const f of prelude.exports) if (f.name.startsWith(qualified))
          offer(f.name.slice(qualified.length),signature(f),3,f)
      } else {
        const imported = [...source.text.matchAll(/^\s*import\s+([A-Z]\w*)/gm)].some(m=>m[1]===name)
        const file = imported && findImport(source.file,name,paths,f=>this.exists(f))
        const graph = file && this.analyze(file).index
        const dep = graph?.data?.modules.get(name)
        if (dep) {
          const start = name+'.'+(service ? service+'.' : '')
          for (const f of dep.exports) if (f.name.startsWith(start)) offer(f.name.slice(start.length),signature(f),3,f)
          if (!service) for (const binding of graph.root.exports.values()) {
            if (!output.has(binding.id)) offer(binding.id,name+'.'+binding.id,7)
          }
        } else if (index) {
          for (const s of index.declarations.values()) if (s.name.startsWith(index.root.name+'.'+name+'.'))
            offer(s.name.split('.').at(-1),s.detail)
        }
      }
    } else {
      for (const f of prelude.exports) offer(f.name.slice(8),signature(f),3,f)
      for (const label of ['Some','None','Ok','Err','Bool','Text','Int','Unit','Decimal','List','Float','Maybe','Result'])
        offer(label,'Prelude',7)
      for (const m of source.text.matchAll(/^\s*import\s+([A-Z]\w*)/gm)) offer(m[1],'Imported module',9)
      if (index) for (const b of index.root.scope.values()) {
        const symbol = index.declarations.get(b.owner.name+'.'+b.id)
        offer(b.id,symbol?.detail || b.owner.name+'.'+b.id,b.d.kind==='sig' ? 3 : 7,symbol?.signature)
      }
    }
    return [...output.values()]
  }
  signatureHelp({source,index},position) {
    const byte = source.offset(position)
    const tokens = source.tokens.filter(t=>t.start<byte)
    const stack = []
    for (const [i,t] of tokens.entries()) {
      if (['(','[','{'].includes(t.text)) stack.push({i,active:0})
      else if ([')',']','}'].includes(t.text)) stack.pop()
      else if (t.text===',' && stack.length) stack.at(-1).active++
    }
    for (const {i,active} of stack.reverse()) {
      if (tokens[i].text!=='(' || !/^[a-z]/.test(tokens[i-1]?.text || '')) continue
      let start = i-1
      while (tokens[start-1]?.text==='.' && start>=2) start-=2
      const name = tokens.slice(start,i).map(t=>t.text).join('')
      const call = at(index,source,source.position(tokens[i-1].start))
      let f = index?.data.nodes.get(call?.symbol?.name)?.signature
      if (!f) {
        const [owner,member] = name.split('.')
        if (member && !['Prelude','Clock','Console'].includes(owner)) {
          const paths = this.projectFor(source.file).paths
          const imported = [...source.text.matchAll(/^\s*import\s+([A-Z]\w*)/gm)].some(m=>m[1]===owner)
          const dep = imported && findImport(source.file,owner,paths,p=>this.exists(p))
          if (dep) f = this.analyze(dep).index?.data.modules.get(owner).exports.find(s=>s.name===name)
        } else {
          const full = name.startsWith('Prelude.') ? name : 'Prelude.'+name
          f = prelude.exports.find(s=>s.name===full)
        }
      }
      if (!f?.parameters) continue
      const parameters = f.parameters.map(p=>({label:(p.label ? p.label+': ' : '')+(p.block ? 'do ' : '')+p.type}))
      const offset = tokens[start-1]?.text==='|>' ? 1 : 0
      return {signatures:[{label:signature(f),parameters}],activeSignature:0,
        activeParameter:Math.min(Math.max(parameters.length-1,0),active+offset)}
    }
    return null
  }
  actions(state,params) {
    const {source,problems} = state
    const supplied = params.context?.diagnostics || []
    if (params.context?.only && !params.context.only.includes('quickfix')) return []
    if (supplied.some(d=>d.source==='crk' && d.data?.revision && d.data.revision !== source.revision)) return []
    const result = []
    const offer = (title,edit,isPreferred=false)=>{
      const change = {textDocument:{uri:source.uri,version:source.version},edits:[edit]}
      const workspace = this.versioned === false ? {changes:{[source.uri]:[edit]}} : {documentChanges:[change]}
      result.push({title,kind:'quickfix',isPreferred,edit:workspace})
    }
    for (const problem of problems) {
      if (!intersects(problem.range,params.range)) continue
      if (problem.edit) {
        const {start,end,text} = problem.edit
        offer(problem.suggestion || 'Apply Crk suggestion',{range:source.range(start,end),newText:text},problem.code!=='MISSING_EFFECT')
      }
      if (problem.hole) for (const c of holeCompletions(problem.hole).slice(0,12))
        offer('Fill with '+c.label,c.textEdit)
    }
    return result
  }
  request(method,params) {
    if (method === 'workspace/symbol') return this.symbols(undefined,params.query)
    const file = local(params.textDocument.uri)
    const state = this.analyze(file)
    const {source,index} = state
    const item = params.position && at(index,source,params.position)
    switch (method) {
      case 'textDocument/hover':
        return item ? {contents:documentation(item.symbol?.signature,item.detail) || {language:'crk',value:item.detail},
          range:source.range(item.start,item.end)} : null
      case 'textDocument/definition': return item?.symbol?.location ?? null
      case 'textDocument/references': return this.references(item,params.context?.includeDeclaration)
      case 'textDocument/documentSymbol': return this.symbols(file)
      case 'textDocument/completion': return this.completions(state,params.position,item)
      case 'textDocument/signatureHelp': return this.signatureHelp(state,params.position)
      case 'textDocument/codeAction': return this.actions(state,params)
      case 'textDocument/formatting': {
        let text
        try { text = checkedFormat(source.text) } catch { return [] }
        return text === source.text ? [] : [{range:source.range(0,source.bytes.length),newText:text}]
      }
    }
  }
}
