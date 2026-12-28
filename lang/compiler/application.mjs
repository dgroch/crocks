// Only tokens issued by this runtime identify providers. Installers and cells
// remain private even when a host retains or copies the supply object.
const providersByToken = new WeakMap()
export function provider(service,needs,install,load,hostKeys = []) {
  const token = Object.freeze({})
  providersByToken.set(token,{service,needs,install,load,hostKeys})
  return token
}
export const real_clock = provider('Clock',[])
export const real_console = provider('Console',[])
export const real_js = provider('Js',[])

export class CrkStopped extends Error { name = 'CrkStopped' }
export class CrkCancelled extends Error { name = 'CrkCancelled' }
export class CrkDefect extends Error { name = 'CrkDefect' }

function supplies(supply,required) {
  if (!supply || typeof supply !== 'object') throw new TypeError('expected service supply')
  const entries = new Map(), errors = new Set(), path = []
  const keys = new Set(Reflect.ownKeys(supply))
  function visit(service) {
    const cycle = path.indexOf(service)
    if (cycle >= 0) {
      errors.add('cycle '+path.slice(cycle).concat(service).join(' -> '))
      return
    }
    if (entries.has(service)) return
    const name = service.split('.').at(-1)
    const key = keys.has(service) ? service : name
    const binding = providersByToken.get(Object.getOwnPropertyDescriptor(supply,key)?.value)
    if (!keys.delete(key)) { errors.add('missing '+service); return }
    if (binding?.service !== service) { errors.add('invalid provider for '+service); return }
    entries.set(service,binding)
    path.push(service)
    binding.needs.forEach(visit)
    path.pop()
  }
  required.forEach(visit)
  for (const key of keys) errors.add('not needed '+String(key))
  if (errors.size) throw new TypeError([...errors].join(', '))
  return [...entries.values()]
}

export function application(functions,methods,declarations,limit,load,hostKeys = []) {
  const defs = new Map(declarations.map(d => [d.id,d]))
  return async function start(supply,options = {}) {
    const maxFrames = options.maxFrames ?? limit
    if (!Number.isSafeInteger(maxFrames) || maxFrames < 1) throw new TypeError('invalid maxFrames')
    const bindings = supplies(supply,methods.flatMap(m => m.needs))
    if (bindings.some(b=>b.service === 'Js')) {
      await load?.()
      for (const binding of bindings) await binding.load?.()
    }
    const allowed = new Map()
    for (const [group,name] of [...hostKeys,...bindings.flatMap(b=>b.hostKeys)]) {
      if (!allowed.has(group)) allowed.set(group,new Set())
      allowed.get(group).add(name)
    }
    const defaults = snapshotHost(options.host,allowed)
    const providers = new Map(), active = new Map()
    const settings = {providers,maxFrames,print:options.print,host:defaults}
    try {
      run(function* (env) {
        for (const b of bindings) if (b.install) yield* b.install(env)
      },[],settings)
    } catch (cause) { throw new CrkDefect(cause.message,{cause}) }
    let stopping
    const app = Object.create(null)
    app.stop = () => {
      if (!stopping) {
        stopping = Promise.allSettled([...active.keys()]).then(() => {
          providers.clear()
          defaults.clear()
        })
        for (const controller of active.values()) controller.abort()
      }
      return stopping
    }
    function expose(target,host) {
      for (const m of methods) target[m.name] = (...args) => invoke(m,args,host)
      return Object.freeze(target)
    }
    app.withHost = groups => {
      if (stopping) throw new CrkStopped('application stopped')
      return expose(Object.create(null),snapshotHost(groups,allowed,defaults))
    }
    async function invoke(m,args,host) {
      if (stopping) throw new CrkStopped('application stopped')
      if (args.length !== m.params.length) throw new TypeError('wrong number of arguments')
      const inputs = args.map((v,i) => transfer(v,m.params[i],defs,true,false,'argument '+(i+1)))
      const controller = new AbortController()
      const call = runReal(functions[m.name],inputs,{...settings,host,signal:controller.signal})
      active.set(call,controller)
      try {
        return tag('Ok',transfer(await call,m.result,defs,false))
      } catch (cause) {
        if (cause instanceof Cancelled) throw new CrkCancelled('call cancelled')
        if (cause instanceof Failure && m.fails.includes(cause.value.tag)) {
          const errors = {name:'Errors',args:m.fails.map(name => ({name,args:[]}))}
          const value = transfer(cause.value,errors,defs,false)
          if (hostCauses.has(cause.value)) hostCauses.set(value,hostCauses.get(cause.value))
          return tag('Err',value)
        }
        throw new CrkDefect(cause.message,{cause})
      } finally { active.delete(call) }
    }
    return expose(app,defaults)
  }
}

export function codecs(type,declarations,label) {
  const defs = new Map(declarations.map(d => [d.id,d]))
  const error = type.name === 'Errors'
  const d = defs.get(error ? type.args[0].name : type.name)
  label ??= d.id
  // Use a full round trip. Nested pairs, integers and linked constructor
  // names have different internal and external representations.
  const from = value => transfer(transfer(value,type,defs,true,false,label),type,defs,false)
  const tools = Object.create(null)
  tools.from = from
  tools.tryFrom = value => {
    try { return ok(from(value)) }
    catch (e) {
      if (e instanceof TypeError) return err(e.message)
      throw e
    }
  }
  if (error) tools.create = (...args) => from(tag(d.short || d.id,...args))
  if (d.constructors?.length) {
    const names = d.constructors.map(c => c.short || c.id)
    for (const name of names) tools[name] = (...args) => from(tag(name,...args))
    tools.match = (value,cases) => {
      const checked = from(value)
      let selected
      for (const name of names) {
        const fn = cases && Object.getOwnPropertyDescriptor(cases,name)?.value
        if (typeof fn !== 'function') throw new TypeError('expected a handler for '+name)
        if (name === checked.tag) selected = fn
      }
      return selected(...checked.args)
    }
  }
  return [
    value => jsonEncode(transfer(value,type,defs,true),type,defs),
    text => transfer(jsonDecode(text,type,defs),type,defs,false),
    Object.freeze(tools)
  ]
}

// Use the same tag representation as the emitted signatures, including nullary
// constructors. Preserve falsy values when bridging optional host data.
export const fromNullable = x => x === null || x === undefined ? none : some(x)
export const toNullable = x => x.tag === 'None' ? null : x.args[0]
export const ok = x => tag('Ok',x)
export const err = e => tag('Err',e)

export class CrkFailure extends Error {
  constructor(value) {
    super(typeof value?.args?.[0] === 'string' ? value.args[0] : value?.tag || 'Crk failure')
    this.name = 'CrkFailure'
    this.value = value
  }
}
export function unwrap(result) {
  if (result.tag === 'Ok') return result.args[0]
  if (result.tag !== 'Err') throw new TypeError('expected Crk Result')
  const error = result.args[0]
  if (hostCauses.has(error)) throw hostCauses.get(error)
  throw new CrkFailure(error)
}
export async function withApp(application,work) {
  const app = await application
  try { return await work(app) }
  finally { await app.stop() }
}

export function toSafeNumber(n) {
  if (typeof n !== 'bigint' || !Number.isSafeInteger(Number(n))) throw new RangeError('expected a safe Int')
  return Number(n)
}
export function decimalFromString(s) {
  if (typeof s !== 'string') throw new TypeError('expected Decimal text')
  const value = parseDecimal(s)
  if (value.tag === 'None') throw new TypeError('expected Decimal text')
  return value.args[0]
}
export function decimalToString(value) {
  shape(value,1)
  if (typeof own(value,'units') !== 'bigint') throw new TypeError('expected Decimal')
  return decimalText(value,6)
}
