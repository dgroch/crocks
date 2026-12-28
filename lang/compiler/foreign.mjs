function detail(error) {
  try { return (error instanceof Error ? String(error.message) : String(error)).toWellFormed() }
  catch { return 'unprintable JavaScript error' }
}

// Preserve the host exception only while its exact JsError is being propagated.
// A caught or reconstructed JsError carries ordinary Crk data, never a handle.
const hostCauses = new WeakMap()
function foreignFailure(cause) {
  const value = tag('JsError',detail(cause))
  hostCauses.set(value,cause)
  return new Failure(value)
}

function foreignMethod({name,params,result},defs,resolve) {
  return function* (env,...args) {
    const fn = resolve(env)
    const inputs = args.map((a,i)=>transfer(a,params[i],defs,false))
    const value = yield {op:'foreign',fn,inputs}
    try { return transfer(value,result,defs,true,false,name+' result') }
    catch (e) { throw new Failure(tag('BadData',detail(e))) }
  }
}

export function adapterLoader(globals,descriptor,declarations,load) {
  const defs = new Map(declarations.map(d=>[d.id,d]))
  const {specifier,methods} = descriptor
  return async () => {
    let module
    try { module = await load() }
    catch (e) { throw new Error('foreign '+specifier+' ('+methods.map(m=>m.name).join(', ')+'): '+detail(e)) }
    for (const row of methods) {
      const {name,id} = row
      if (!Object.hasOwn(module,name) || typeof module[name] !== 'function')
        throw new TypeError('foreign '+specifier+' missing callable named export '+name)
      globals[id] = foreignMethod(row,defs,()=>module[name])
    }
  }
}

// Install a stateless resolver, never a host function in the module globals.
// Children, block parameters and providers receive the same per-call snapshot.
export function hostBindings(globals,descriptor,declarations) {
  const defs = new Map(declarations.map(d=>[d.id,d]))
  for (const row of descriptor.methods) {
    const key = descriptor.host+'.'+row.name
    globals[row.id] = foreignMethod(row,defs,env=>{
      const fn = env.host?.get(key)
      if (!fn) throw new TypeError('missing host callback '+key)
      return fn
    })
  }
}

function snapshotHost(groups,allowed,base) {
  const host = new Map(base)
  if (groups === undefined && !base) return host
  if (!groups || typeof groups !== 'object') throw new TypeError('expected host callback groups')
  for (const group of Reflect.ownKeys(groups)) {
    if (typeof group !== 'string' || !allowed.has(group)) throw new TypeError('unknown host group '+String(group))
    const entries = own(groups,group)
    if (!entries || typeof entries !== 'object') throw new TypeError('expected callbacks for '+group)
    for (const name of Reflect.ownKeys(entries)) {
      const key = group+'.'+String(name)
      if (!allowed.get(group).has(name)) throw new TypeError('unknown host callback '+key)
      const fn = own(entries,name)
      if (typeof fn !== 'function') throw new TypeError('expected callable host callback '+key)
      host.set(key,fn)
    }
  }
  if (!base) for (const [group,names] of allowed) for (const name of names) {
    if (!host.has(group+'.'+name)) throw new TypeError('missing host callback '+group+'.'+name)
  }
  return host
}
