function detail(error) {
  try { return error instanceof Error ? String(error.message) : String(error) }
  catch { return 'unprintable JavaScript error' }
}

export function adapterLoader(globals,descriptor,declarations,load) {
  const defs = new Map(declarations.map(d=>[d.id,d]))
  const {specifier,methods} = descriptor
  return async () => {
    let module
    try { module = await load() }
    catch (e) { throw new Error('foreign '+specifier+' ('+methods.map(m=>m.name).join(', ')+'): '+detail(e)) }
    for (const {id,name,params,result} of methods) {
      if (!Object.hasOwn(module,name) || typeof module[name] !== 'function')
        throw new TypeError('foreign '+specifier+' missing callable named export '+name)
      globals[id] = function* (_, ...args) {
        const inputs = args.map((a,i)=>transfer(a,params[i],defs,false))
        const value = yield {op:'foreign',fn:module[name],inputs}
        try { return transfer(value,result,defs,true) }
        catch (e) { throw new Failure(tag('BadData',detail(e))) }
      }
    }
  }
}
