import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse, error } from './parser.mjs'
import { tokenize } from './source.mjs'

// Load once per physical file. Resolve imports relative to the importer, even
// when that importer was itself found via a search directory.
export const standardDirectory = fileURLToPath(new URL('../stdlib/',import.meta.url))
export function findImport(file,id,paths,hasSource = existsSync) {
  return [dirname(file || '.'),...paths,standardDirectory].map(dir => resolve(dir,id+'.crk')).find(hasSource)
}

// Linking runs before the type checker's diagnostic handler. Keep the
// innermost module and its exact draft even when several entries import it.
function inModule(file,text,fn) {
  try { return fn() }
  catch (e) {
    if (e instanceof SyntaxError && e.source===undefined) {
      e.file = file
      e.source = text
    }
    throw e
  }
}

export function load(source, {filename, paths = [], tree, graph, projectSeparator, hasSource, readSource = f => readFileSync(f,'utf8')} = {}, preludeNames = new Set()) {
  const files = new Map(), names = new Map(), order = []
  function visit(file,text,expected,stack) {
    return inModule(file,text,()=>readModule(file,text,expected,stack))
  }
  function readModule(file,text,expected,stack) {
    const path = file && existsSync(file) ? realpathSync(file) : file
    if (files.has(path)) {
      const m = files.get(path)
      if (m.name !== expected) throw new SyntaxError('expected module '+expected)
      if (!m.done) throw new SyntaxError('import cycle '+[...stack,m.name].join(' -> '))
      return m
    }
    const items = parse(text)
    const header = items[0]?.kind === 'module' ? items.shift() : null
    const name = header?.id || 'Main'
    if (expected && header?.id !== expected) throw new SyntaxError('expected module '+expected+' in '+file)
    if (header && file && basename(file) !== name+'.crk') error(header,'module name must match file stem '+basename(file,'.crk'))
    if (name === 'Prelude' || names.has(name)) error(header || items[0],'duplicate module '+name)
    const m = {name,file,text,items,header,imports:new Map(),scope:new Map(),exports:new Map(),records:new Set()}
    files.set(path,m)
    names.set(name,m)
    while (items[0]?.kind === 'import') {
      const d = items.shift()
      if (m.imports.has(d.id)) error(d,'duplicate import '+d.id)
      const target = findImport(file,d.id,paths,hasSource)
      if (!target) error(d,'cannot find module '+d.id)
      m.imports.set(d.id,{d,dep:visit(target,readSource(target),d.id,[...stack,name])})
    }
    for (const d of items) if (['module','import'].includes(d.kind)) error(d,'expected module header then imports before declarations')
    order.push(m)
    m.done = true
    return m
  }
  const root = visit(filename,source,null,[])
  // Keep source spelling separate from linker keys. A user name can never
  // spell a generated key, even when it contains double underscores.
  const linked = !!projectSeparator || order.length > 1 || /\bPrelude\./.test(source) ||
    root.items.some(d => (d.kind === 'provider' || /^[A-Z]/.test(d.id) && d.kind !== 'impl') && preludeNames.has(d.id) ||
      d.constructors?.some(c => preludeNames.has(c.id)))
  const spelling = new WeakMap()
  const entry = [...(root.header ? [root.header] : []),...[...root.imports.values()].map(i => i.d),...root.items]
  function remember(x) {
    if (!x || typeof x !== 'object' || spelling.has(x)) return
    const fields = {}
    spelling.set(x,fields)
    for (const [k,v] of Object.entries(x)) {
      if (['name','id','service','provider','base','target','needs','fails'].includes(k)) fields[k] = v
      remember(v)
    }
    if (x.name === 'Errors') fields.args = x.args
  }
  if (tree && !graph && linked) remember(entry)
  // Project builds choose one unspellable separator for the entire snapshot.
  let sep = projectSeparator || '__'
  while (!projectSeparator && order.some(m => m.text.includes(sep))) sep += '_'
  const origins = new Map(), context = new WeakMap()
  for (const m of order) inModule(m.file,m.text,()=>declare(m))
  function declare(m) {
    if (m.header) context.set(m.header,m)
    m.key = id => linked ? id+sep+m.name : id
    function add(space,id,d,parent) {
      const key = space+':'+id
      if (m.scope.has(key)) error(d,'duplicate declaration '+id)
      const entry = {id,key:m.key(id),owner:m,d,parent}
      m.scope.set(key,entry)
      origins.set(entry.key,m.name+'.'+id)
    }
    for (const d of m.items) {
      if (['data','error'].includes(d.kind)) add('type',d.id,d)
      if (d.kind === 'data') {
        m.records.add(m.key(d.id))
        for (const c of d.constructors) add('value',c.id,c,d)
      }
      if (['sig','provider','error'].includes(d.kind)) add('value',d.id,d)
      if (['interface','service'].includes(d.kind)) add(d.kind,d.id,d)
      if (['interface','foreign'].includes(d.kind))
        for (const op of d.methods) if (op.kind === 'sig') add('value',op.id,op,d)
    }
    function listing(pos,entries,from,to) {
      for (const {id,expose} of entries || []) {
        const type = from.get('type:'+id)
        if (expose && (type?.d.kind !== 'data' || type.d.opaque || from !== m.scope && !type.exposed))
          error(pos,'hidden or unavailable representation '+id)
        let found = false
        for (const [key,item] of from) {
          const member = item.parent
          if (member) {
            if (member.id !== id) continue
            if (member.kind !== 'interface' && !(expose && member.kind === 'data')) continue
          } else if (item.id !== id) continue
          if (to.has(key)) error(pos,'name collision '+item.id)
          to.set(key,{...item,exposed:expose})
          found = true
        }
        if (!found) error(pos,'unknown or private name '+id)
      }
    }
    if (m.header) listing(m.header,m.header.entries,m.scope,m.exports)
    for (const {d,dep} of m.imports.values()) {
      listing(d,d.entries,dep.exports,m.scope)
      for (const item of dep.exports.values()) if (item.exposed) m.records.add(item.key)
    }
    for (const id of [m.name,'Prelude',...m.imports.keys()])
      if (m.scope.has('service:'+id)) error(m.header || m.items[0],'module and service collide '+id)
  }

  for (const m of order) inModule(m.file,m.text,()=>link(m))
  function link(m) {
    function find(space,id,pos) {
      const [prefix,name] = id.split('.')
      if (!name) return m.scope.get(space+':'+id)
      if (prefix === 'Prelude') return
      const dep = m.imports.get(prefix)?.dep
      const key = space+':'+name
      const entry = dep?.exports.get(key)
      if (!entry) {
        const message = 'unknown or private '+space+' '+id
        if (space==='value' && dep && pos.kind==='ref' && pos.text===prefix) {
          // Preserve the qualifier and any intervening trivia. A real private
          // declaration is an access problem, never a spelling correction.
          const [dot,member] = tokenize(m.text).slice(pos.index+1).filter(t=>t.kind==='token')
          if (dot?.text==='.' && member?.text===name) {
            const names = [...dep.exports].filter(([k])=>k.startsWith('value:')).map(([,item])=>item.id)
            error(member,message,dep.scope.has(key) ? undefined : {actual:name,names})
          }
        }
        error(pos,message)
      }
      return entry
    }
    function use(space,id,pos,pub = false) {
      const item = find(space,id,pos)
      if (pub && item?.owner === m && !m.exports.has(space+':'+item.id))
        error(pos,'public signature mentions private '+space+' '+id)
      return item?.key || id.replace(/^Prelude\./,'')
    }
    function value(id,pos) {
      const parts = id.split('.')
      if (parts.length === 3 || parts.length === 2 && !m.imports.has(parts[0]) && parts[0] !== 'Prelude') {
        const method = parts.pop()
        return use('service',parts.join('.'),pos)+'.'+method
      }
      return use('value',id,pos)
    }
    const visited = new WeakSet()
    function walk(x,pub = false,pattern = false) {
      if (!x || typeof x !== 'object' || visited.has(x)) return
      visited.add(x)
      context.set(x,m)
      if (x.name && x.args && /^[A-Z]/.test(x.name) && x.text !== '(')
        x.name = pattern ? value(x.name,x) : use('type',x.name,x,pub)
      if (x.kind === 'ref') {
        if (x.id.startsWith('Prelude.')) x.prelude = true
        if (x.id.includes('.') || /^[A-Z]/.test(x.id)) x.id = value(x.id,x)
        else if (m.scope.has('value:'+x.id)) x.id = use('value',x.id,x)
      }
      if (x.kind === 'record' && x.base) x.base = use('value',x.base,x)
      if (x.kind === 'call' && x.callee.id === 'snapshot' && x.args[0]?.kind === 'ref') {
        const arg = x.args[0]
        arg.id = use('service',arg.id,arg)
        visited.add(arg)
      }
      if (x.service) x.service = use('service',x.service,x,pub)
      if (x.provider) x.provider = use('value',x.provider,x)
      if (x.needs) x.needs = x.needs.map(id => use('service',id,x,pub))
      if (x.fails) x.fails = x.fails.map(id => use('type',id,x,pub))
      for (const r of x.requirements || x.parents || []) r.id = use('interface',r.id,r,pub)
      for (const [key,v] of Object.entries(x)) {
        const pat = pattern || key === 'pat' || key === 'failure' || key === 'params' && x.kind === 'eq'
        walk(v,pub && key !== 'body' && key !== 'filter' && key !== 'state',pat)
      }
    }
    for (const d of m.items) {
      const id = d.id
      const pub = [...m.exports.values()].some(e => e.d === d && (d.kind !== 'data' || e.exposed))
      if (d.kind === 'impl') {
        const iface = find('interface',id,d)
        const target = find('type',d.target,d)
        if (iface?.owner !== m && target?.owner !== m && linked) error(d,'implementation must own interface or outer constructor')
        d.id = use('interface',id,d)
        if (iface) for (const method of d.methods) method.id = iface.owner.key(method.id)
      } else if (d.kind === 'contract') d.id = use('service',id,d)
      else if (id) d.id = m.key(id)
      if (d.kind === 'interface' || d.kind === 'foreign')
        for (const op of d.methods) if (op.kind === 'sig') op.id = m.key(op.id)
      for (const c of d.constructors || []) c.id = m.key(c.id)
      walk(d,pub)
      if (d.kind === 'impl') d.target = d.head.name
    }
  }
  const display = text => linked ? text.replace(/[A-Za-z]\w*/g,id => origins.get(id) || id) : text
  return {root,order,context,origins,linked,display,spelling,entry,items:[...(root.header ? [root.header] : []),...order.flatMap(m => m.items)]}
}
