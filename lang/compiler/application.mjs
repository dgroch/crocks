// Only tokens issued by this runtime identify providers. Installers and cells
// remain private even when a host retains or copies the supply object.
const providersByToken = new WeakMap()
export function provider(service,needs,install,load) {
  const token = Object.freeze({})
  providersByToken.set(token,{service,needs,install,load})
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

export function application(functions,methods,declarations,limit,load) {
  const defs = new Map(declarations.map(d => [d.id,d]))
  return async function start(supply,options = {}) {
    const maxFrames = options.maxFrames ?? limit
    if (!Number.isSafeInteger(maxFrames) || maxFrames < 1) throw new TypeError('invalid maxFrames')
    const bindings = supplies(supply,methods.flatMap(m => m.needs))
    if (bindings.some(b=>b.service === 'Js')) {
      await load?.()
      for (const binding of bindings) await binding.load?.()
    }
    const providers = new Map(), active = new Map()
    const settings = {providers,maxFrames,print:options.print}
    try {
      run(function* (env) {
        for (const b of bindings) if (b.install) yield* b.install(env)
      },[],settings)
    } catch (cause) { throw new CrkDefect(cause.message,{cause}) }
    let stopping
    const app = Object.create(null)
    app.stop = () => {
      if (!stopping) {
        stopping = Promise.allSettled([...active.keys()]).then(() => providers.clear())
        for (const controller of active.values()) controller.abort()
      }
      return stopping
    }
    for (const m of methods) app[m.name] = async (...args) => {
      if (stopping) throw new CrkStopped('application stopped')
      if (args.length !== m.params.length) throw new TypeError('wrong number of arguments')
      const inputs = args.map((v,i) => transfer(v,m.params[i],defs,true))
      const controller = new AbortController()
      const call = runReal(functions[m.name],inputs,{...settings,signal:controller.signal})
      active.set(call,controller)
      try {
        return tag('Ok',transfer(await call,m.result,defs,false))
      } catch (cause) {
        if (cause instanceof Cancelled) throw new CrkCancelled('call cancelled')
        if (cause instanceof Failure && m.fails.includes(cause.value.tag)) {
          const errors = {name:'Errors',args:m.fails.map(name => ({name,args:[]}))}
          return tag('Err',transfer(cause.value,errors,defs,false))
        }
        throw new CrkDefect(cause.message,{cause})
      } finally { active.delete(call) }
    }
    return Object.freeze(app)
  }
}

export function codecs(type,declarations) {
  const defs = new Map(declarations.map(d => [d.id,d]))
  return [
    value => jsonEncode(transfer(value,type,defs,true),type,defs),
    text => transfer(jsonDecode(text,type,defs),type,defs,false)
  ]
}
