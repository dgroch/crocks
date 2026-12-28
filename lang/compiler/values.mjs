// Bundled with scheduler.mjs into one browser-compatible ES module.
// Record fields can themselves be named units, tag, args or pair.
const records = new WeakSet()
export function record(x) {
  records.add(x)
  return x
}
export const tag = (tag,...args) => ({ tag,args })
export const pair = (a,b) => ({ pair:[a,b] })
const scale = 1000000n
const decimal = units => ({ units })
const isDecimal = x => !records.has(x) && typeof x?.units === 'bigint'
const isList = x => Array.isArray(x) || x instanceof Tail
class Tail {
  constructor(xs,offset = 1) {
    this.items = xs instanceof Tail ? xs.items : xs
    this.start = (xs instanceof Tail ? xs.start : 0) + offset
    this.length = this.items.length-this.start
  }
}
const itemAt = (xs,i) => xs instanceof Tail ? xs.items[xs.start+i] : xs[i]
const headOf = xs => itemAt(xs,0)
const array = xs => xs instanceof Tail ? xs.items.slice(xs.start) : xs
export const listValues = array
export const list = (prefix,tail) => prefix.concat(array(tail))

function floorDiv(a,b) {
  const q = a/b
  return a%b && (a < 0n) !== (b < 0n) ? q-1n : q
}
function rounded(a,b) {
  if (b < 0n) return rounded(-a,-b)
  const q = floorDiv(a,b), r = 2n*(a-q*b)
  return r > b || (r === b && q%2n) ? q+1n : q
}

export function equal(a,b) {
  const stack = [[a,b]]
  while (stack.length) {
    let [x,y] = stack.pop()
    if (x === y || (Number.isNaN(x) && Number.isNaN(y))) continue
    if (!x || !y || typeof x !== 'object' || typeof y !== 'object') return false
    if (isList(x) || isList(y)) {
      if (!isList(x) || !isList(y) || x.length !== y.length) return false
      x = array(x); y = array(y)
    }
    const keys = Object.keys(x)
    if (keys.length !== Object.keys(y).length) return false
    for (const k of keys) {
      if (!Object.hasOwn(y,k)) return false
      stack.push([x[k],y[k]])
    }
  }
  return true
}
function compare(a,b) {
  if (isDecimal(a)) return compare(a.units,b.units)
  if (equal(a,b)) return 0
  if (typeof a === 'string') {
    const x = [...a], y = [...b]
    for (let i=0;i<Math.min(x.length,y.length);i++)
      if (x[i] !== y[i]) return x[i].codePointAt(0)-y[i].codePointAt(0)
    return x.length-y.length
  }
  return Number.isNaN(a) || a > b ? 1 : -1
}
export function binary(op,a,b) {
  switch (op) {
    case '==': return equal(a,b)
    case '!=': return !equal(a,b)
    case '<': return compare(a,b)<0
    case '>': return compare(a,b)>0
    case '<=': return compare(a,b)<=0
    case '>=': return compare(a,b)>=0
    case '+': return isDecimal(a) ? decimal(a.units+b.units) : a+b
    case '-': return isDecimal(a) ? decimal(a.units-b.units) : a-b
    case '*': return isDecimal(a) ? decimal(rounded(a.units*b.units,scale)) : a*b
    case '/': return a/b
    case '//': return floorDiv(a,b)
    case '%': return a-floorDiv(a,b)*b
    case '<>':
      if (isList(a)) return list(array(a),b)
      if (typeof a === 'string') return a+b
      if (a.tag === 'None') return b
      if (b.tag === 'None') return a
      return tag('Some',binary('<>',a.args[0],b.args[0]))
    default: throw new Error('unknown operator ' + op)
  }
}
export const negate = x => isDecimal(x) ? decimal(-x.units) : -x
const decimalText = (x,places) => {
  const n = rounded(x.units,10n**BigInt(6-places))
  const digits = String(n<0n ? -n : n).padStart(places+1,'0')
  return (n<0n ? '-' : '') + (places ? digits.slice(0,-places)+'.'+digits.slice(-places) : digits)
}

export const tagNames = new Map()
export function show(value) {
  const stack = [{ value }], out = []
  while (stack.length) {
    const node = stack.pop()
    if (typeof node === 'string') { out.push(node); continue }
    const x = node.value
    if (x === null) out.push('()')
    else if (typeof x === 'string') out.push(JSON.stringify(x).replaceAll('#{','\\#{'))
    else if (typeof x === 'number' && Number.isInteger(x)) out.push((Object.is(x,-0) ? '-0' : String(x))+'.0')
    else if (typeof x !== 'object') out.push(String(x))
    else if (isDecimal(x)) out.push(decimalText(x,6).replace(/\.?0+$/,'')+'d')
    else {
      let xs,keys
      if (isList(x)) { out.push('['); stack.push(']'); xs = array(x) }
      else if (!records.has(x) && Array.isArray(x.pair)) { out.push('('); stack.push(')'); xs = x.pair }
      else if (!records.has(x) && typeof x.tag === 'string' && Array.isArray(x.args)) {
        out.push(tagNames.get(x.tag) || x.tag)
        if (!x.args.length) continue
        out.push('('); stack.push(')'); xs = x.args
      } else {
        out.push('{ '); stack.push(' }'); keys = Object.keys(x); xs = Object.values(x)
      }
      for (let i=xs.length-1;i>=0;i--) {
        if (i+1 < xs.length) stack.push(', ')
        stack.push({ value:xs[i] })
        if (keys) stack.push(keys[i]+': ')
      }
    }
  }
  return out.join('')
}

// Compiled patterns use null for a wildcard, a slot number for a binding,
// or a tuple of constructor name and nested patterns.
export function match(patterns,values) {
  const stack = patterns.map((p,i) => [p,values[i]]), bindings = []
  while (stack.length) {
    const [p,x] = stack.pop()
    if (p === null) continue
    if (typeof p === 'number') { bindings[p] = x; continue }
    const [name,args] = p
    let parts
    switch (name) {
      case '=': if (!equal(x,args)) return null; continue
      case '[]': if (x.length) return null; continue
      case '::':
        if (!x.length) return null
        parts = [headOf(x),new Tail(x)]
        break
      case 'pair': parts = x.pair; break
      case '{}': parts = p[2].map(k => x[k]); break
      default:
        if (x.tag !== name) return null
        parts = x.args
    }
    for (let i=0;i<args.length;i++) stack.push([args[i],parts[i]])
  }
  return bindings
}

export const some = x => tag('Some',x)
export const none = Object.freeze({tag:'None',args:Object.freeze([])})
const builtin = f => function* (_, ...args) { return f(...args) }
const elements = x => isList(x) ? array(x) : ['Some','Ok'].includes(x.tag) ? x.args : []
function parseDecimal(s) {
  const parts = /^(-?)(\d+)(?:\.(\d{1,6}))?$/.exec(s)
  if (!parts) return none
  return some(decimal(BigInt(parts[1]+parts[2]+(parts[3] || '').padEnd(6,'0'))))
}
export function primitives() {
  const p = Object.create(null)
  for (const id of ['Failed','Completed','Cancelled','Crashed','None','Timeout']) p[id] = tag(id)
  for (const id of ['Ok','Err','Some','JsError','BadData']) p[id] = builtin(x => tag(id,x))
  const pure = {
    equal, show, lte:(x,y) => compare(x,y)<=0, concat:(x,y) => binary('<>',x,y),
    parse_int:s => /^-?\d+$/.test(s) ? some(BigInt(s)) : none,
    floor:x => Number.isFinite(x) ? some(BigInt(Math.floor(x))) : none,
    to_float:Number, to_decimal:x => decimal(x*scale),
    decimal_floor:x => floorDiv(x.units,scale),
    decimal_div:(a,b) => b.units ? some(decimal(rounded(a.units*scale,b.units))) : none,
    parse_decimal:parseDecimal,
    format_decimal:(x,n) => decimalText(x,Math.max(0,Math.min(6,Number(n)))),
    text_length:s => BigInt([...s].length),
    text_lower:s => s.toLowerCase(), text_upper:s => s.toUpperCase(),
    text_slice:(s,i,j) => [...s].slice(Number(i),Number(j)).join(''),
    text_join:(xs,sep) => array(xs).join(sep),
    text_starts_with:(s,start) => s.startsWith(start),
    text_ends_with:(s,end) => s.endsWith(end),
    text_index:(s,needle) => {
      const offset = s.indexOf(needle)
      return offset < 0 ? none : some(BigInt([...s.slice(0,offset)].length))
    },
    text_code:s => [...s].length === 1 ? some(BigInt(s.codePointAt(0))) : none,
    text_scalar:n => n < 0n || n > 0x10ffffn || (n >= 0xd800n && n <= 0xdfffn) ?
      none : some(String.fromCodePoint(Number(n))),
    text_nfc:s => s.normalize('NFC'), text_nfkd:s => s.normalize('NFKD'),
    text_category:s => {
      if ([...s].length !== 1) return 'other'
      if (/^\p{Lu}$/u.test(s)) return 'upper'
      if (/^\p{Ll}$/u.test(s)) return 'lower'
      if (/^\p{L}$/u.test(s)) return 'letter'
      if (/^\p{N}$/u.test(s)) return 'number'
      if (/^\p{M}$/u.test(s)) return 'mark'
      if (/^\s$/u.test(s)) return 'space'
      return 'other'
    },
    encode_component:s => encodeURIComponent(s).replace(/[!'()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase()),
    decode_component:s => {
      try { return some(decodeURIComponent(s)) }
      catch (e) { if (e instanceof URIError) return none; throw e }
    },
    parse_float:s => /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(s) && Number.isFinite(Number(s)) ?
      some(Number(s)) : none,
    reverse:xs => array(xs).slice().reverse(),
    take:(xs,n) => {
      const count = Math.max(0,Number(n))
      return xs instanceof Tail ? xs.items.slice(xs.start,xs.start+count) : xs.slice(0,count)
    },
    drop:(xs,n) => n <= 0n ? xs : n >= xs.length ? [] : new Tail(xs,Number(n)),
    at:(xs,n) => n >= 0n && n < xs.length ? some(itemAt(xs,Number(n))) : none,
    last:xs => xs.length ? some(itemAt(xs,xs.length-1)) : none,
    flatten:rows => array(rows).flatMap(xs=>array(xs)),
    zip:(xs,ys) => {
      const left = array(xs), right = array(ys)
      return Array.from({length:Math.min(left.length,right.length)},(_,i)=>pair(left[i],right[i]))
    },
    split:(s,sep) => sep ? s.split(sep) : [...s],
    trim:s => s.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g,''),
    seconds:n => n < 0n ? 0n : n*1000n, milliseconds:n => n < 0n ? 0n : n
  }
  for (const [id,f] of Object.entries(pure)) p[id] = builtin(f)
  p['Console.print'] = function* (env,s) { env.print(s); return null }
  p['Clock.now'] = function* (env) { return env.now() }
  p['Clock.wait'] = function* (_,ms) { yield sleep(ms); return null }
  p['Clock.hold'] = function* (_,ms) { yield sleep(ms,true); return null }
  p.unfold = function* (env,state,next) {
    const result = []
    while (true) {
      const step = yield call(next,[state],env)
      if (step.tag === 'None') return result
      const [item,rest] = step.args[0].pair
      result.push(item)
      state = rest
    }
  }
  for (const name of ['filter','reject']) p[name] = function* (env,xs,f) {
    const result = []
    for (const x of array(xs))
      if ((yield call(f,[x],env)) === (name === 'filter')) result.push(x)
    return result
  }
  // Stable bottom-up merge sort. Evaluate the key once in source order.
  // Use the caller's Ord dictionary even for user-defined comparison.
  p.sort_by = function* (env,xs,key) {
    let rows = [], next = new Array(xs.length)
    for (const x of array(xs)) rows.push({x,key:yield call(key,[x],env)})
    for (let width=1;width<rows.length;width*=2) {
      for (let start=0;start<rows.length;start+=2*width) {
        const mid = Math.min(rows.length,start+width), end = Math.min(rows.length,mid+width)
        let a = start, b = mid
        for (let i=start;i<end;i++) {
          const first = b === end || a < mid &&
            (yield* operator(p,env,'Ord/k','lte','<=',rows[a].key,rows[b].key))
          next[i] = first ? rows[a++] : rows[b++]
        }
      }
      ;[rows,next] = [next,rows]
    }
    return rows.map(row=>row.x)
  }
  p.fold = function* (env,xs,acc,f) {
    for (const x of elements(xs)) acc = yield call(f,[acc,x],env)
    return acc
  }
  p.map = function* (env,xs,f) {
    const out = []
    for (const x of elements(xs)) out.push(yield call(f,[x],env))
    return isList(xs) ? out : out.length ? tag(xs.tag,out[0]) : xs
  }
  p.chain = function* (env,xs,f) {
    const out = []
    for (const x of elements(xs)) {
      const result = yield call(f,[x],env)
      if (!isList(xs)) return result
      for (const y of array(result)) out.push(y)
    }
    return isList(xs) ? out : xs
  }
  p.ap = function* (env,fs,xs) {
    const out = []
    for (const f of elements(fs)) {
      const result = yield call(p.map,[xs,f],env)
      if (!isList(fs)) return result
      for (const y of result) out.push(y)
    }
    return isList(fs) ? out : fs
  }
  p.each = function* (env,xs,f) {
    const result = []
    for (const x of array(xs)) result.push(yield call(f,[x],env))
    return result
  }
  p.concurrent_limit = function* (env,xs,n,f) {
    const jobs = array(xs).map(x => function* () { return yield call(f,[x],env,true) })
    return yield fork('parallel',jobs,env,Math.max(1,Number(n)))
  }
  p.concurrent = function* (env,xs,f) { return yield* p.concurrent_limit(env,xs,xs.length,f) }
  for (const name of ['all','any','find']) p[name] = function* (env,xs,f) {
    for (const x of elements(xs)) {
      const yes = yield call(f,[x],env)
      if (name === 'find' && yes) return some(x)
      if (name === 'all' && !yes) return false
      if (name === 'any' && yes) return true
    }
    return name === 'find' ? none : name === 'all'
  }
  return p
}

// Capture the shared installation map, including bindings added later in the
// same supply. A nested caller may have a different set of providers.
export function provided(providers,method) {
  return (env,...args) => method({...env,providers},...args)
}
export function cell(value) {
  return { get:function* () { return value }, put:function* (_,v) { value = v; return null } }
}
export function constant(initializer) {
  let initialized = false, value
  return function* (env) {
    if (!initialized) {
      value = yield* initializer(env)
      initialized = true
    }
    return value
  }
}

export function program(definitions,names,maxFrames) {
  function get(name) {
    if (!names.includes(name)) throw new TypeError('unknown function ' + name)
    return definitions[name]
  }
  return Object.freeze({
    run:(name,args,options) => run(get(name),args,{ maxFrames,...options }),
    runReal:(name,args,options) => runReal(get(name),args,{ maxFrames,...options }),
    show
  })
}

// Given constraints use declaration-local variable names. Resolve them in
// the caller before introducing the callee's dictionary for this activation.
function resolveKey(key,env) {
  const [iface,name] = key.split('/')
  return iface+'/'+(env.dictionary?.[name] || name)
}
export function select(defs,env,name,keys,variables,operation,types = []) {
  const concrete = i => types[i] && (env.typeArguments ? substitute(types[i],env.typeArguments) : types[i])
  const resolved = keys.map(k => resolveKey(k,env))
  if (!operation) {
    const fn = defs[name]
    const dictionary = Object.fromEntries(variables.map((v,i) => [v,resolved[i].split('/')[1]]))
    const typeArguments = new Map(variables.map((v,i)=>[v,concrete(i)]))
    return function* (caller,...args) { return yield* fn({...caller,dictionary,typeArguments},...args) }
  }
  // Prelude bodies resolve user implementations in the current program.
  // Keep function lookup in the prelude so shadowing cannot replace helpers.
  const checked = (defs.$instances || defs)[resolved[0]+'/'+name]
  if (checked) return checked
  const target = resolved[0].split('/')[1]
  if (name === 'encode') return builtin(x=>jsonEncode(x,concrete(0),defs.$types))
  if (name === 'decode') return builtin(text=>{
    try { return some(jsonDecode(text,concrete(0),defs.$types)) }
    catch (e) {
      if (e instanceof TypeError || e instanceof SyntaxError) return none
      throw e
    }
  })
  if (name === 'generate') {
    const gen = inputs({runtime:{pair,record,tag,run,equal},definitions:defs,data:[...defs.$types.values()]},{})
    return builtin((seed,size)=>gen.generate(concrete(0),random(Number(seed)),Math.max(0,Math.min(32,Number(size)))))
  }
  if (target === 'VerifyEffect' && env.applicative) {
    const app = env.applicative
    const invoke = f => x => run(f,[x],{applicative:app,dictionary:env.dictionary})
    if (name === 'of') return builtin(app.of)
    if (name === 'map') return builtin((v,f) => app.map(v,invoke(f)))
    if (name === 'ap') return builtin((fs,x) => app.ap(app.map(fs,invoke),x))
  }
  if (name === 'of') return builtin(x => target === 'List' ? [x] : target === 'Maybe' ? some(x) : tag('Ok',x))
  if (name === 'empty') return builtin(() => target === 'List' ? [] : target === 'Text' ? '' : none)
  if (name === 'traverse') {
    const effect = resolved[1].split('/')[1]
    return function* (caller,xs,f) {
      if (effect === 'VerifyEffect' && caller.applicative) {
        const app = caller.applicative
        let result = app.of([])
        for (const x of elements(xs)) {
          const value = yield call(f,[x],caller)
          result = app.ap(app.map(result,row => y => [...row,y]),value)
        }
        return app.map(result,row => isList(xs) ? row : row.length ? tag(xs.tag,row[0]) : xs)
      }
      if (effect === 'Maybe' || effect === 'Result') {
        const row = []
        for (const x of elements(xs)) {
          const ys = yield call(f,[x],caller)
          if (!elements(ys).length) return ys
          row.push(ys.args[0])
        }
        const value = isList(xs) ? row : row.length ? tag(xs.tag,row[0]) : xs
        return effect === 'Maybe' ? some(value) : tag('Ok',value)
      }
      let rows = [[]]
      for (const x of elements(xs)) {
        const ys = yield call(f,[x],caller)
        if (!isList(ys) && !elements(ys).length) return ys
        rows = rows.flatMap(row => elements(ys).map(y => [...row,y]))
      }
      const values = rows.map(row => isList(xs) ? row : row.length ? tag(xs.tag,row[0]) : xs)
      return effect === 'List' ? values : effect === 'Maybe' ? some(values[0]) : tag('Ok',values[0])
    }
  }
  if (!defs[name]) throw new Error('missing runtime operation '+name+' for '+target)
  return defs[name]
}

export function* operator(defs,env,key,name,op,a,b) {
  const fn = (defs.$instances || defs)[resolveKey(key,env)+'/'+name]
  if (!fn) return binary(op,a,b)
  const reverse = op === '>=' || op === '<'
  const result = yield call(fn,reverse ? [b,a] : [a,b],env)
  return ['!=','<','>'].includes(op) ? !result : result
}
