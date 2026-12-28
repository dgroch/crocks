import { checkLaws } from './law-check.mjs'
import { load } from './modules.mjs'
import { readFileSync } from 'node:fs'
import { textValue } from './source.mjs'
import { parse, error } from './parser.mjs'
import { type, fn, fresh, union, resolve, solve, accept, instantiate, substitute, members, show } from './types.mjs'
import { resolved } from './resolved.mjs'
import { instances } from './interfaces.mjs'
import { coverage } from './patterns.mjs'

const prelude = readFileSync(new URL('./prelude.crk', import.meta.url), 'utf8')
// These operations cross the boundary of the language (scheduler, text,
// numeric representations or opaque durations). Step 3 supplies the code.
const primitives = new Set(`concurrent concurrent_limit parse_int floor to_float decimal_div
to_decimal decimal_floor parse_decimal format_decimal text_length split trim seconds milliseconds
text_lower text_upper text_slice text_join text_starts_with text_ends_with text_index text_code text_scalar text_nfc text_nfkd text_category encode_component decode_component parse_float unfold`.split(/\s+/))
const baseArities = new Map(Object.entries({ Int:0, Decimal:0, Float:0, Bool:0, Text:0, Unit:0, Duration:0,
  Exit:0, List:1, Pair:2, Result:2, Maybe:1 }))
const preludeNames = new Set([...baseArities.keys(),'Timeout','JsError','BadData','Js','None','Some',
  'Err','Ok','Completed','Failed','Cancelled','Crashed',...parse(prelude).map(d => d.id)])
const unit = type('Unit'), bool = type('Bool'), int = type('Int')
const effects = () => ({ needs:new Set(), fails:new Set() })
function include(dst, src) {
  for (const key of ['needs','fails']) for (const n of src[key]) dst[key].add(n)
}

export function checkPrelude({ tree = false } = {}) {
  return checkFile(prelude,tree,true)
}

export function check(source, options = {}) {
  const graph = load(source,options,preludeNames)
  if (options.holes) graph.holes = []
  if (options.localTypes) graph.localTypes = new Map()
  let report
  try {
    report = checkFile(source,options.tree && (options.graph || !graph.linked),false,options.runnable,graph)
    checkGeneratedNames(graph)
  } catch (e) {
    if (e instanceof SyntaxError) {
      e.message = graph.display(e.message)
      const m = graph.context.get(e.node) || graph.root
      e.file = m.file
      e.source = m.text
      const owner = m.items.findLast(item=>item.start <= e.offset)
      if (owner?.id) e.definition = graph.origins.get(owner.id)
      if (e.node?.kind === 'sig' && m.items.includes(e.node)) {
        e.signatureEnd = m.items[m.items.indexOf(e.node)+1]?.start ?? Buffer.byteLength(m.text)
      }
    }
    throw e
  }
  if (graph.linked) for (const d of report.definitions) {
    d.name = graph.display(d.name)
    d.type = graph.display(d.type)
    d.needs = d.needs.map(graph.display)
    d.fails = d.fails.map(graph.display)
  }
  if (options.graph) report.graph = graph
  else if (options.tree && graph.linked) report.tree = resolved(graph.entry,graph)
  return report
}

function checkGeneratedNames(graph) {
  const hidden = new Set()
  const declarations = graph.items.filter(d => d.kind === 'data' || d.kind === 'error')
  for (const m of graph.order) for (const d of m.items) {
    if (d.kind === 'data' && (d.opaque || m.header && !m.header.entries.some(e => e.expose && m.key(e.id) === d.id)))
      hidden.add(d.id)
  }
  const blocked = t => t.name === 'Fn' || hidden.has(t.name) || t.args.some(blocked)
  let before
  do {
    before = hidden.size
    for (const d of declarations) {
      const fields = d.fields?.map(f=>f.value) || d.constructors?.flatMap(c=>c.args) || d.args
      if (fields.some(blocked)) hidden.add(d.id)
    }
  } while (before !== hidden.size)
  graph.hidden = hidden
  const hosts = new Map()
  for (const m of graph.order) for (const d of m.items) {
    if (d.kind !== 'foreign') continue
    const specifier = textValue(d.path)
    if (!specifier.startsWith('host:')) continue
    if (!/^host:[a-zA-Z][a-zA-Z0-9_]*$/.test(specifier))
      error(d,'expected host: followed by a group name such as host:printer')
    for (const f of d.methods) {
      const key = specifier+'.'+graph.origins.get(f.id).split('.')[1]
      if (hosts.has(key)) error(f,'duplicate host binding '+key+' declared in '+hosts.get(key))
      hosts.set(key,m.name)
    }
  }
  const supported = t => !blocked(t) && !/^[a-z]/.test(t.name) && t.args.every(supported)
  for (const m of graph.order) {
    function reserve(name,reason) {
      if (m.exports.has('value:'+name)) error(m.header,'rename '+name+' because of generated '+reason)
    }
    for (const {d,id} of m.exports.values()) {
      if (d.kind === 'sig' && d.needs.length && d.type.args.every(supported) && !d.fails.some(f=>hidden.has(f))) {
        reserve('start','application scope')
        reserve('stop','application scope')
        reserve('withHost','application scope')
      }
      if (['data','error'].includes(d.kind) && !hidden.has(d.id) && !d.vars?.length) {
        reserve('encode'+id,'JSON codec for '+id)
        reserve('decode'+id,'JSON codec for '+id)
      }
    }
  }
}

function checkFile(source,tree,library,runnable = false,graph) {
  const globals = new Map(), errors = new Map(), services = new Set()
  const data = new Map()
  const visible = (pos,id) => graph?.context.get(pos)?.records.has(id) ?? true
  const patterns = (types,pos) => coverage(types,{ errors,data,visible },pos)
  const items = graph?.items || parse(source)
  const moduleName = items[0].kind === 'module' ? items[0].id : 'Main'
  const localNames = new Set(items.flatMap(d => [d.id,...(d.constructors || []).map(c => c.id)]))
  const dependencies = new Map()
  let owner
  let nextSlot = 0
  const arities = new Map(baseArities)
  for (const d of items.filter(d => d.kind === 'data')) {
    if (arities.has(d.id) || ['Errors','Fn'].includes(d.id)) error(d,'duplicate type ' + d.id)
    if ((!d.constructors.length && !d.fields) || new Set(d.vars).size !== d.vars.length) error(d,'invalid data declaration')
    arities.set(d.id,d.vars.length)
    data.set(d.id,d)
  }
  const builtins = library ? [] : parse(prelude).filter(d => d.kind !== 'eq' && d.id !== 'quotient_bits')
  // A source declaration takes priority over its implicit prelude import.
  const shadows = new Set(items.filter(d => d.kind === 'sig').map(d => d.id))
  for (const d of builtins) d.builtin = true
  const algebra = instances([...builtins,...items],arities,data)
  const definitions = new Map()
  const pending = []
  const tests = []
  const providers = new Map()
  services.add('Js')
  const serviceDefs = new Map()
  function define(id, t, sig = {}) {
    if (globals.has(id)) error(sig, 'duplicate declaration ' + id)
    globals.set(id, { type:t, needs:[], fails:[], ...sig })
  }
  const a = type('a'), e = type('e')
  define('Ok', fn([a],type('Result',a,e)))
  define('Err', fn([e],type('Result',a,e)))
  define('Some', fn([a],type('Maybe',a)))
  define('None', type('Maybe',a))
  for (const id of ['Failed','Completed','Cancelled','Crashed']) define(id,type('Exit'))
  for (const d of [...parse('error Timeout\nerror JsError(Text)\nerror BadData(Text)'), ...builtins, ...items]) {
    if (d.kind === 'error') {
      errors.set(d.id,d.args)
      const out = union([d.id])
      define(d.id,d.args.length ? fn(d.args,out) : out,{line:d.line,column:d.column})
    }
    if (d.kind === 'service') {
      if (services.has(d.id)) error(d,'duplicate service')
      services.add(d.id)
      serviceDefs.set(d.id,d)
    }
  }
  function validate(t, variables = true) {
    if (t.name === 'Errors') {
      if (!t.args.length) error(t,'empty error union')
      for (const arg of t.args)
        if (!errors.has(arg.name) || arg.args.length) error(arg,'expected a concrete error')
      t.args = union(members(t)).args
      return
    }
    if (t.name === 'Fn') {
      if (!t.params) error(t,'use arrow syntax for functions')
      if (!variables) error(t,'function in error payload')
    } else if (arities.has(t.name)) {
      if (arities.get(t.name) !== t.args.length) error(t,'wrong arity for ' + t.name)
    } else if (!variables || !/^[a-z]/.test(t.name) || t.args.length > 1) error(t,'unknown type ' + t.name)
    t.args.forEach(x => validate(x,variables))
  }
  // Check structural equality transitively, stopping at a recursive back edge.
  // Check actual parameters before following a declaration's fields.
  function comparable(t, seen = new Set(), field = false) {
    t = resolve(t)
    if (t.name === 'Fn' || t.name === '?') return false
    if (/^[a-z]/.test(t.name)) return field
    if (t.name === 'Errors') return true
    if (!t.args.every(a => comparable(a,seen,field))) return false
    const decl = data.get(t.name)
    if (!decl || seen.has(t.name)) return true
    const path = new Set(seen).add(t.name)
    if (decl.fields) return decl.fields.every(f => comparable(f.value,path,true))
    return decl.constructors.every(c => c.args.every(a => comparable(a,path,true)))
  }
  function signature(d, service) {
    if (d.kind !== 'sig') error(d,'expected method signature')
    validate(d.type)
    algebra.validate(d)
    for (const id of d.needs) if (!services.has(id)) error(d,'unknown service ' + id)
    for (const id of d.fails) if (!errors.has(id)) error(d,'unknown error ' + id)
    if (service && (d.type.name !== 'Fn' || d.type.params.some(p => p.block) || d.needs.length))
      error(d,'service methods require ordinary parameters and implicit needs')
    define(service ? service + '.' + d.id : d.id,d.type,service ? { ...d, needs:[service] } : d)
  }
  function transferable(t,seen = new Set(),field = false) {
    if (t.name === 'Fn' || !field && /^[a-z]/.test(t.name)) return false
    if (!t.args.every(a=>transferable(a,seen,field))) return false
    const d = data.get(t.name)
    if (!d || seen.has(t.name)) return true
    if (d.opaque) return false
    const parts = d.fields?.map(f=>f.value) || d.constructors.flatMap(c=>c.args)
    return parts.every(a=>transferable(a,new Set(seen).add(t.name),true))
  }
  for (const op of algebra.operations) if (!shadows.has(op.id)) signature(op)
  let current
  for (const d of [...builtins,...items]) {
    if (d.kind === 'eq') {
      if (!current || current.id !== d.id) error(d,'expected preceding signature for ' + d.id)
      definitions.get(current).push(d)
      continue
    }
    current = null
    if (d.kind === 'data') {
      const out = type(d.id,...d.vars.map(n => type(n)))
      if (d.fields) {
        if (new Set(d.fields.map(f => f.id)).size !== d.fields.length) error(d,'duplicate field')
        d.fields.forEach(f => validate(f.value))
      }
      for (const c of d.constructors) {
        const field = t => {
          if (/^[a-z]/.test(t.name) && !d.vars.includes(t.name)) error(t,'unbound type variable')
          t.args.forEach(field)
        }
        c.args.forEach(t => { validate(t); field(t) })
        define(c.id,c.args.length ? fn(c.args,out) : out,{line:c.line,column:c.column})
      }
    }
    if (d.kind === 'error') d.args.forEach(x => {
      validate(x,false)
      if (!comparable(x)) error(x,'error payload requires transparent data with Eq')
    })
    if (d.kind === 'service') d.methods.filter(m => m.kind === 'sig').forEach(m => signature(m,d.id))
    if (d.kind === 'foreign') for (const m of d.methods) {
      if (m.needs.join() !== 'Js' || m.fails.join() !== 'JsError,BadData' || m.type.params?.some(p => p.block))
        error(m,'foreign function requires needs Js fails JsError, BadData')
      if (m.type.name !== 'Fn' || m.requirements.length || !m.type.args.every(a=>transferable(a)))
        error(m,'foreign signature requires concrete transparent data')
      signature(m)
    }
    if (d.kind === 'sig') {
      if (builtins.includes(d) && shadows.has(d.id)) continue
      signature(d)
      if (items.includes(d)) { current = d; definitions.set(d,[]) }
    }
  }

  for (const d of items.filter(d => d.kind === 'provider')) {
    const service = serviceDefs.get(d.service)
    if (!service || providers.has(d.id) || globals.has(d.id)) error(d,'invalid provider ' + d.id)
    for (const n of d.needs) if (!services.has(n) || n === d.service) error(d,'invalid dependency ' + n)
    providers.set(d.id,d)
    for (const method of d.methods) {
      if (method.kind !== 'eq' || !service.methods.some(m => m.id === method.id))
        error(method,'unexpected provider method')
    }
    for (const m of service.methods.filter(m => m.kind === 'sig')) {
      definitions.set({ ...m, needs:d.needs, provider:d },d.methods.filter(eq => eq.id === m.id))
    }
  }
  for (const [sig,eqs] of algebra.methods) definitions.set(sig,eqs)
  function bind(ctx,id,t,pos,block = false) {
    if (id === '_') return
    if (ctx.locals.has(id) || ownNames.has(id) || graph?.context.get(pos)?.scope.has('value:'+id)) error(pos,'shadowing ' + id)
    const slot = nextSlot++
    pos.binders ??= []
    pos.binders.push({ id,slot })
    graph?.localTypes?.set(slot,t)
    ctx.locals.set(id,{ type:t, block,slot })
  }
  const ownNames = new Set(items.filter(d => d.kind === 'sig' || d.kind === 'provider').map(d => d.id))
  const child = ctx => ({ ...ctx, locals:new Map(ctx.locals) })
  function supplied(x,ctx,expected) {
    const supplies = new Map(ctx.supplies)
    const local = new Map()
    for (const b of x.bindings) {
      const p = providers.get(b.provider)
      if (!p || p.service !== b.service) error(b,'incorrect provider for ' + b.service)
      if (supplies.has(b.service)) error(b,'duplicate or shadowing supply ' + b.service)
      supplies.set(b.service,p)
      local.set(b.service,p)
    }
    const visiting = new Set(), done = new Set()
    function expand(service) {
      if (!local.has(service)) {
        ctx.effects.needs.add(service)
        return
      }
      if (visiting.has(service)) error(x,'cyclic supply ' + service)
      if (done.has(service)) return
      visiting.add(service)
      for (const n of local.get(service).needs) expand(n)
      visiting.delete(service)
      done.add(service)
    }
    // Every binding must be well supplied, even if no method is called.
    for (const n of local.keys()) expand(n)
    const actual = effects()
    const t = infer(x.body,{ ...ctx, effects:actual, supplies },expected)
    for (const n of actual.needs) expand(n)
    for (const n of actual.fails) ctx.effects.fails.add(n)
    return t
  }
  function lookup(node,ctx,direct = false) {
    const local = !node.prelude && ctx.locals.get(node.id)
    if (local) {
      node.slot = local.slot
      node.inferred = local.type
      if (local.block && (!direct || ctx.forbid)) error(node,'block cannot escape or be used in cleanup')
      return local
    }
    const g = globals.get(node.id)
    const root = node.id.split('.')[0]
    const origin = graph?.origins.get(root)
    node.ref = origin ? origin+node.id.slice(root.length) :
      (localNames.has(root) ? moduleName : 'Prelude') + '.' + node.id
    if (owner) dependencies.get(owner).add(node.id)
    if (!g) {
      const m = graph?.context.get(node)
      const names = new Set([...ctx.locals.keys(),...[...globals.keys()].filter(id=>!graph?.origins.has(id.split('.')[0]))])
      if (m) {
        for (const [key,item] of m.scope) if (key.startsWith('value:')) names.add(item.id)
        for (const {dep} of m.imports.values())
          for (const [key,item] of dep.exports) if (key.startsWith('value:')) names.add(dep.name+'.'+item.id)
      }
      error(node,'unknown name ' + node.id,{code:'UNKNOWN_NAME',actual:node.id,names:[...names]})
    }
    if (ctx.providerService && node.id.startsWith(ctx.providerService+'.'))
      error(node,'provider method cannot call its own service')
    if (!direct && (g.needs.length || g.fails.length)) error(node,'effectful function requires a block position')
    const vars = new Map()
    const instantiated = instantiate(g.type,vars)
    for (const r of g.requirements || []) {
      const arg = instantiate(r.type,vars)
      arg.args = arg.args.filter(a => a.name !== '_')
      algebra.request(node,ctx,r.id,arg,node.id)
    }
    node.inferred = instantiated
    return { ...g, type:instantiated, params:g.type.params }
  }
  function lambda(x,ctx,expected,block) {
    const t = resolve(expected || fresh())
    const args = x.params.map(() => fresh()), out = fresh()
    accept(fn(args,out),t,x,true)
    const inner = { ...child(ctx), state:block && ctx.state, forbid:ctx.forbid || !block, effects:effects(), test:false }
    x.params.forEach((id,i) => bind(inner,id,args[i],x))
    infer(x.body,inner,out)
    x.inferred = t
    x.effects = inner.effects
    if (block) include(ctx.effects,inner.effects)
    else if (inner.effects.needs.size || inner.effects.fails.size) error(x,'ordinary callback must be pure')
    return t
  }
  function call(x,ctx,expected) {
    if (x.callee.kind === 'ref' && x.callee.id === 'snapshot' && ctx.test &&
        x.args.length === 1 && x.args[0].kind === 'ref') {
      const id = x.args[0].id
      if (id === 'Console') return type('List',type('Text'))
      const state = ctx.supplies?.get(id)?.state
      if (!state) error(x,'snapshot requires a supplied stateful provider')
      return state.type
    }
    if (x.callee.kind === 'ref' && x.callee.id === 'pending_children' && ctx.test && !x.args.length) return int
    if (x.callee.kind === 'ref' && ['state.get','state.put'].includes(x.callee.id)) {
      if (!ctx.state) error(x,'state outside provider or captured by ordinary lambda')
      const put = x.callee.id === 'state.put'
      if (x.args.length !== Number(put)) error(x,'wrong state arity')
      if (put) infer(x.args[0],ctx,ctx.state.type)
      return put ? unit : ctx.state.type
    }
    const target = x.callee.kind === 'ref' ? lookup(x.callee,ctx,true) : { type:infer(x.callee,ctx) }
    if (target.needs) include(ctx.effects,target)
    x.callee.inferred = target.type
    const t = resolve(target.type)
    if (t.name !== 'Fn' || t.args.length !== x.args.length + 1) error(x,'expected callable with ' + x.args.length + ' arguments')
    const result = t.args.at(-1)
    accept(result,expected,x)
    // Infer invariant inputs before contextual literals, without changing execution order.
    const order = x.args.map((arg,i) => ({ arg,i, late:['lambda','list','if','match','pair'].includes(arg.kind) ||
      (arg.kind === 'call' && ['Ok','Err','Some'].includes(arg.callee.id)) }))
    for (const {arg,i} of order.sort((l,r) => Number(l.late)-Number(r.late))) {
      const p = target.params?.[i]
      if ((arg.label || null) !== (p?.label || null)) error(arg,'wrong argument label',{
        code:'ARGUMENT_LABEL',expected:p?.label || null,actual:arg.label || null,
        position:i+1,callee:graph?.display(x.callee.id || 'call'),argument:arg.argument
      })
      if (!p?.block) {
        try { infer(arg,ctx,t.args[i]) }
        catch (e) {
          if (e instanceof SyntaxError && /effectful function requires|ordinary callback must be pure/.test(e.message)) {
            const param = p?.label || '#'+(i+1)
            e.message += ' (parameter '+param+' of '+(x.callee.id || 'call')+
              ' must be pure. Use each for traversal or match the result of a direct call.)'
          }
          throw e
        }
      }
      else if (arg.kind === 'lambda') lambda(arg,ctx,t.args[i],true)
      else if (arg.kind === 'hole' && graph?.holes) {
        arg.inferred = t.args[i]
        graph.holes.push({node:arg,locals:new Map(ctx.locals),block:true})
      }
      else if (arg.kind === 'ref') {
        const work = lookup(arg,ctx,true)
        arg.inferred = work.type
        if (work.needs) include(ctx.effects,work)
        accept(work.type,t.args[i],arg,true)
      } else error(arg,'expected a block argument')
    }
    // A direct result can share the enclosing call's still-growing bounds.
    if (!expected || resolve(result).name !== '?') solve(t,x,false)
    pending.push([t,x])
    return result
  }
  function infer(x,ctx,expected) {
    const local = effects()
    const t = expression(x,{ ...ctx,effects:local },expected)
    x.effects = local
    include(ctx.effects,local)
    accept(t,expected,x)
    x.inferred = t
    return resolve(t)
  }
  function recordFields(t,pos) {
    t = resolve(t)
    const d = data.get(t.name)
    if (d?.fields && !visible(pos,t.name)) error(pos,'hidden record '+t.name)
    if (!d?.fields) error(pos,'expected record, found ' + show(t))
    const vars = new Map(d.vars.map((n,i) => [n,t.args[i]]))
    return new Map(d.fields.map(f => [f.id,substitute(f.value,vars)]))
  }
  function expression(x,ctx,expected) {
    const checkAt = (v,t) => infer(v,ctx,t)
    switch (x.kind) {
      case 'hole':
        if (!graph?.holes) error(x,'unfilled hole ?'+x.id+' — use crk hole '+x.id+' FILE')
        graph.holes.push({node:x,locals:new Map(ctx.locals)})
        return expected || fresh()
      case 'literal':
        if (x.type === 'Decimal' && /\.\d{7}/.test(x.text)) error(x,'Decimal exceeds six fractional digits')
        return type(x.type)
      case 'unary': {
        const t = x.op === 'not' ? bool : checkAt(x.value)
        if (x.op === 'not') checkAt(x.value,t)
        else if (!['Int','Decimal','Float'].includes(t.name)) error(x,'expected number')
        return t
      }
      case 'select': {
        const fields = recordFields(checkAt(x.value),x)
        const field = fields.get(x.field)
        if (!field) error(x,'unknown field ' + x.field,{code:'UNKNOWN_FIELD',actual:x.field,names:[...fields.keys()],
          fields:Object.fromEntries([...fields].map(([id,t])=>[id,graph?.display(show(t)) || show(t)]))})
        return field
      }
      case 'record': {
        let t = x.base ? lookup({ ...x,id:x.base },ctx).type : expected && resolve(expected)
        const names = new Set(x.fields.map(f => f.id))
        if (names.size !== x.fields.length) error(x,'duplicate record field')
        if (!t || t.name === '?' || t.name === '@') {
          const choices = [...data.values()].filter(d => visible(x,d.id) && d.fields?.length === names.size && d.fields.every(f => names.has(f.id)))
          if (choices.length !== 1) error(x,'expected unique record type')
          t = type(choices[0].id,...choices[0].vars.map(fresh))
        }
        const fs = recordFields(t,x)
        if (!x.base && fs.size !== names.size) error(x,'missing record fields')
        for (const f of x.fields) {
          if (!fs.has(f.id)) error(f,'unknown field ' + f.id,{code:'UNKNOWN_FIELD',actual:f.id,names:[...fs.keys()]})
          checkAt(f.value,fs.get(f.id))
        }
        return t
      }
      case 'ref': return lookup(x,ctx).type
      case 'call': {
        try { return call(x,ctx,expected) }
        catch (e) {
          const callee = x.callee
          const name = graph?.origins.get(callee.id)?.split('.')[1] || callee.id
          if (e instanceof SyntaxError && callee.kind === 'ref' && !callee.prelude &&
              (ctx.locals.has(name) || graph?.context.get(callee)?.scope.has('value:'+name)) &&
              builtins.some(d => d.kind === 'sig' && d.id === name))
            e.message += ' (this name hides Prelude.'+name+')'
          throw e
        }
      }
      case 'lambda': return lambda(x,ctx,expected,false)
      case 'pair': {
        const t = type('Pair',fresh(),fresh())
        accept(t,expected,x)
        x.items.forEach((v,i) => checkAt(v,t.args[i]))
        return t
      }
      case 'list': {
        const elem = fresh(), t = type('List',elem)
        accept(t,expected,x)
        x.items.forEach(v => checkAt(v,elem))
        if (x.tail) checkAt(x.tail,t)
        solve(elem,x,false)
        return t
      }
      case 'binary': {
        if (['==','!='].includes(x.op)) {
          const left = checkAt(x.left)
          checkAt(x.right,left)
          if (!ctx.law) algebra.request(x,ctx,'Eq',left,'equal')
          return bool
        }
        const t = checkAt(x.left,['and','or'].includes(x.op) ? bool : undefined)
        checkAt(x.right,t)
        if (['//','%'].includes(x.op)) {
          const divisor = x.right.kind === 'unary' ? x.right.value : x.right
          if (t.name !== 'Int' || divisor.kind !== 'literal' || divisor.type !== 'Int' || BigInt(divisor.text) === 0n)
            error(x,'expected nonzero Int literal divisor')
        }
        if (x.op === '/' && t.name !== 'Float') error(x,'division requires Float')
        if (x.op === '<>') algebra.request(x,ctx,'Semigroup',t,'concat')
        else if (['<','>','<=','>='].includes(x.op)) algebra.request(x,ctx,'Ord',t,'lte')
        else if (!['and','or'].includes(x.op) && !['Int','Decimal','Float'].includes(t.name)) error(x,'expected number')
        return ['<','>','<=','>='].includes(x.op) ? bool : t
      }
      case 'body': {
        const inner = child(ctx)
        let out
        for (const [i,step] of x.steps.entries()) {
          if (step.kind === 'bind') {
            if (step.annotation) validate(step.annotation)
            const value = infer(step.value,inner,step.annotation)
            const t = solve(step.annotation || value,step)
            if (step.pat) {
              const matrix = patterns([t],step)
              matrix.add([step.pat],(p,t) => bind(inner,p.name,t,p))
              matrix.finish()
            } else bind(inner,step.id,t,step)
          } else out = infer(step,inner,i === x.steps.length-1 ? expected : unit)
        }
        return out
      }
      case 'fail': {
        const t = solve(checkAt(x.value),x)
        if (t.name !== 'Errors') error(x,'fail expects an error union')
        members(t).forEach(n => ctx.effects.fails.add(n))
        return expected || fresh()
      }
      case 'with': return supplied(x,ctx,expected)
      case 'timeout':
        checkAt(x.duration,type('Duration'))
        ctx.effects.needs.add('Clock')
        ctx.effects.fails.add('Timeout')
        return checkAt(x.body,expected)
      case 'attempt': {
        const local = effects()
        const out = fresh()
        const t = type('Result',out,fresh())
        accept(t,expected,x)
        infer(x.body,{ ...ctx,effects:local },out)
        if (!local.fails.size) error(x,'attempt has no locally catchable failures')
        local.needs.forEach(n => ctx.effects.needs.add(n))
        accept(union(local.fails),t.args[1],x,true)
        return t
      }
      case 'ensure': {
        const acquired = child(ctx)
        if (x.acquire) bind(acquired,x.acquire.id,checkAt(x.acquire.value),x)
        const t = infer(x.main,acquired,expected)
        const cleanup = { ...child(acquired), forbid:true, effects:effects() }
        bind(cleanup,x.status,type('Exit'),x)
        infer(x.cleanup,cleanup,unit)
        if (cleanup.effects.fails.size) error(x,'unhandled cleanup failure')
        include(ctx.effects,cleanup.effects)
        return t
      }
      case 'retry':
        if (x.delay) { checkAt(x.delay,type('Duration')); ctx.effects.needs.add('Clock') }
        return checkAt(x.body,expected)
      case 'if': case 'race': case 'parallel': case 'match': {
        const slot = fresh()
        const t = x.kind === 'parallel' ? type('List',slot) : slot
        accept(t,expected,x)
        if (x.test) checkAt(x.test,bool)
        if (x.kind === 'match') {
          const subject = solve(checkAt(x.value),x)
          const matrix = patterns([subject],x)
          for (const arm of x.arms) {
            const inner = child(ctx)
            matrix.add([arm.pat],(p,t) => bind(inner,p.name,t,p))
            infer(arm.value,inner,slot)
          }
          matrix.finish()
        } else x.branches.forEach(v => checkAt(v,slot))
        pending.push([t,x])
        return expected && resolve(t).name === '?' ? t : solve(t,x,false)
      }
      case 'expect': {
        if (!ctx.test) error(x,'expect outside test')
        const local = effects()
        infer(x.value,{ ...ctx,effects:local },x.failure || x.succeeds ? undefined : bool)
        if (x.failure) patterns([union(local.fails)],x).add([x.failure],() => {})
        local.needs.forEach(n => ctx.effects.needs.add(n))
        if (!ctx.claimsHandle) local.fails.forEach(n => ctx.effects.fails.add(n))
        return unit
      }
      default: error(x,'unsupported expression ' + x.kind)
    }
  }

  for (const provider of providers.values()) {
    if (!provider.state) continue
    const { type:t, value } = provider.state
    validate(t)
    const actual = effects()
    infer(value,{ locals:new Map(), effects:actual },t)
    if (actual.needs.size || actual.fails.size) error(value,'state initializer must be pure')
  }
  const checked = []
  for (const [sig,eqs] of definitions) {
    owner = sig.provider || sig.implementation ? null : sig.id
    if (owner) dependencies.set(owner,new Set())
    if (library && !eqs.length && primitives.has(sig.id)) continue
    if (!eqs.length) error(sig,'missing equation ' + sig.id)
    const constant = eqs[0].params === null
    const t = sig.type
    if (!constant && t.name !== 'Fn') error(sig,'expected function signature')
    if (constant && (sig.implementation || sig.provider || sig.fails.length || sig.needs.length || t.params?.some(p => p.block)))
      error(sig,'constant must be pure')
    const params = constant ? [] : t.args.slice(0,-1)
    const matrix = patterns(params,sig)
    const actual = effects()
    for (const eq of eqs) {
      nextSlot = 0
      const ctx = { locals:new Map(), effects:actual, state:sig.provider?.state, providerService:sig.provider?.service, given:sig.requirements }
      if (constant !== (eq.params === null)) error(eq,'inconsistent equations')
      const row = eq.params || []
      matrix.add(row,(p,t) => bind(ctx,p.name,t,p,!!sig.type.params?.[row.indexOf(p)]?.block))
      infer(eq.body,ctx,constant ? t : t.args.at(-1))
    }
    matrix.finish()
    for (const key of ['needs','fails']) for (const n of actual[key])
      if (!sig[key].includes(n)) {
        const m = graph?.context.get(sig)
        const short = graph?.origins.get(n)?.split('.')[1]
        const local = short && m?.scope.get((key === 'fails' ? 'type:' : 'service:')+short)?.key === n
        error(sig,`${sig.id} omits ${key} ${n}`,{code:'MISSING_EFFECT',effect:key,
          actual:local ? short : (graph?.display(n) || n)})
      }
    const name = sig.provider ? sig.provider.id + '.' + sig.id : sig.id
    const blocks = (t.params || []).flatMap((p,i) => p.block ? [i+1] : [])
    checked.push({ name, type:show(t), blocks, needs:[...actual.needs], fails:[...actual.fails] })
  }
  owner = null
  for (const [sig,eqs] of definitions) {
    if (!eqs.length || eqs[0].params !== null) continue
    const visited = new Set()
    function walk(name) {
      if (visited.has(name)) return
      visited.add(name)
      for (const target of dependencies.get(name) || []) {
        if (target === sig.id) error(sig,'constant initialization cycle through ' + name)
        walk(target)
      }
    }
    walk(sig.id)
  }
  function requireClaim(d) {
    if (!d.body.steps.some(step => step.kind === 'expect')) error(d,'expected a top-level expect')
  }
  function law(d,service,iface) {
    requireClaim(d)
    nextSlot = 0
    const given = iface ? [{id:iface.id,type:type(iface.variable)}] : []
    const ctx = { locals:new Map(), effects:effects(), test:true, given, law:true }
    for (const p of d.params) {
      validate(p.type)
      bind(ctx,p.id,p.type,d)
    }
    if (d.filter) {
      const filter = effects()
      infer(d.filter,{...ctx,effects:filter,test:false},bool)
      if (filter.needs.size || filter.fails.size) error(d.filter,'expected pure filter')
    }
    infer(d.body,ctx,unit)
    if (service) {
      for (const n of ctx.effects.needs) if (n !== service) error(d,'law uses unrelated service')
    } else if (ctx.effects.needs.size || ctx.effects.fails.size) error(d,'law must be pure')
  }
  for (const d of items) {
    if (d.kind === 'law') law(d)
    if (d.kind === 'service' || d.kind === 'interface')
      for (const m of d.methods.filter(m => m.kind === 'law'))
        law(m,d.kind === 'service' ? d.id : null,d.kind === 'interface' ? d : null)
    if (d.kind === 'contract') {
      if (!serviceDefs.has(d.id) || !d.bindings.some(b => b.service === d.id)) error(d,'missing contract supply')
      const service = serviceDefs.get(d.id)
      const method = service.methods.find(m => m.kind === 'sig')
      const seen = new Set()
      for (const b of d.bindings) {
        if (providers.get(b.provider)?.service !== b.service || seen.has(b.service)) error(b,'invalid contract supply')
        seen.add(b.service)
      }
      if (method) {
        const required = new Map(d.bindings.map(b => [b.service,providers.get(b.provider)]))
        const verify = (id,path) => {
          if (path.has(id)) error(d,'cyclic contract supply')
          const provider = required.get(id)
          if (!provider) {
            if (!['Clock','Console'].includes(id) && !(d.integration && id === 'Js')) error(d,'missing contract supply ' + id)
            return
          }
          for (const n of provider.needs) verify(n,new Set(path).add(id))
        }
        for (const id of required.keys()) verify(id,new Set())
      }
    }
  }
  for (const d of items.filter(d => d.kind === 'test')) {
    requireClaim(d)
    const actual = effects()
    nextSlot = 0
    supplied(d,{ locals:new Map(), effects:actual, test:true, claimsHandle:true },unit)
    for (const n of actual.needs) if (!['Console','Clock'].includes(n) && !(d.integration && n === 'Js')) error(d,'missing test supply ' + n)
    tests.push(d.title)
  }
  // No constraint may disappear when its result is discarded or returned.
  for (const [t,pos] of pending) solve(t,pos)
  if (runnable) {
    const main = items.find(d => d.kind === 'sig' && d.id === graph.root.key('main'))
    if (main?.type.name === 'Fn' && main.type.args.length === 1)
      algebra.request(main,{},'Show',main.type.args[0],'show')
  }
  algebra.finish()
  const report = { definitions:checked, tests, evidence:algebra.evidence }
  if (tree) report.tree = resolved(items)
  if (!library && items.some(d=>['impl','contract','law'].includes(d.kind)))
    checkLaws(report.tree || resolved(items),items)
  return report
}
