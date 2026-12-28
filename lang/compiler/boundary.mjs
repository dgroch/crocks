// The stack owns all copies. No getter is evaluated and a shared subtree
// may occur twice provided it is not on its own path of ancestors.
class InvalidData extends TypeError {}
function invalid(name) { throw new InvalidData('expected '+name) }
function own(obj,k) {
  const d = Object.getOwnPropertyDescriptor(obj,k)
  if (!d || !('value' in d)) invalid('own data property '+k)
  return d.value
}
function shape(value,n,array = false) {
  if (!value || typeof value !== 'object') invalid(array ? 'array' : 'object')
  const proto = Object.getPrototypeOf(value)
  if (array ? !Array.isArray(value) || proto !== Array.prototype || own(value,'length') !== n :
    proto !== null && proto !== Object.prototype) invalid('plain data')
  if (Reflect.ownKeys(value).length !== n+Number(array)) invalid('exact data shape')
}
function specializeType(t,params) {
  return params.get(t.name) || { name:t.name,args:t.args.map(a => specializeType(a,params)) }
}
// The declared union determines which tags need qualification, including
// after a value has been widened or narrowed since its construction.
export function errorTags(args,defs) {
  const rows = args.map(({name}) => {
    const origin = defs.get(name)?.origin || 'Prelude.'+name
    return {name,origin,short:origin.split('.')[1]}
  })
  return rows.map(({name,origin,short}) => [name,rows.some(r => r.name !== name && r.short === short) ? origin : short])
}
function transfer(value,type,defs,input,json = false,root = '$') {
  const cursor = {}
  try { return copyData(value,type,defs,input,json,cursor) }
  catch (e) {
    if (!(e instanceof InvalidData)) throw e
    const path = []
    for (let via=cursor.via;via;via=via.parent) path.push(via.part)
    throw new TypeError(root+path.reverse().join('')+': '+e.message)
  }
}
function copyData(value,type,defs,input,json,cursor) {
  const output = [], active = new Set()
  const work = [{value,type,parent:output,key:0}]
  const text = {name:'Text',args:[]}
  while (work.length) {
    const job = work.pop()
    if (job.exit) { active.delete(job.exit); continue }
    cursor.via = job.via
    const { value:v, type:t, parent, key } = job
    const { name, args } = t
    if (v && typeof v === 'object') {
      if (active.has(v)) invalid('acyclic data')
      active.add(v)
      work.push({ exit:v })
    }
    let out
    const add = (value,type,parent,key,prefix='') => work.push({value,type,parent,key,
      via:{parent:job.via,part:prefix+(typeof key === 'number' ? '['+key+']' : '.'+key)}})
    switch (name) {
      case 'Unit': if (v !== null) invalid(name); out = null; break
      case 'Bool': if (typeof v !== 'boolean') invalid(name); out = v; break
      case 'Text': if (typeof v !== 'string' || !v.isWellFormed()) invalid(name); out = v; break
      case 'Float':
        if (json && ['NaN','+Infinity','-Infinity','-0'].includes(v)) out = Number(v)
        else if (typeof v === 'number' && (!json || Number.isFinite(v) && !Object.is(v,-0))) out = v
        else invalid(name)
        break
      case 'Int': case 'Duration':
        if (json ? typeof v !== 'string' || !/^(0|-?[1-9]\d*)$/.test(v) :
          typeof v !== 'bigint' && !(input && Number.isSafeInteger(v))) invalid(name)
        out = BigInt(v)
        if (name === 'Duration' && out < 0n) invalid('nonnegative Duration')
        break
      case 'Decimal':
        shape(v,1)
        if (json) {
          out = decimal(0n)
          add(own(v,'units'),{name:'Int',args:[]},out,'units')
          break
        }
        if (typeof own(v,'units') !== 'bigint') invalid(name)
        out = decimal(own(v,'units'))
        break
      case 'Pair': case 'List': {
        const xs = input ? v : name === 'Pair' ? v.pair : array(v)
        if (!Array.isArray(xs)) invalid(name)
        const n = name === 'Pair' ? 2 : own(xs,'length')
        shape(xs,n,true)
        const copy = new Array(n)
        out = input && name === 'Pair' ? { pair:copy } : copy
        for (let i=n-1;i>=0;i--) add(own(xs,i),args[name === 'Pair' ? i : 0],copy,i)
        break
      }
      default: {
        const d = defs.get(name)
        const params = new Map((d?.vars || []).map((n,i) => [n,args[i]]))
        if (d?.fields) {
          shape(v,d.fields.length)
          out = input ? record({}) : {}
          for (const f of d.fields) {
            Object.defineProperty(out,f.id,{value:null,enumerable:true,writable:true})
            add(own(v,f.id),specializeType(f.value,params),out,f.id)
          }
          break
        }
        shape(v,2)
        const id = own(v,'tag'), fields = own(v,'args')
        let types
        if (name === 'Maybe') types = id === 'Some' ? args : id === 'None' ? [] : null
        else if (name === 'Result') types = id === 'Ok' ? [args[0]] : id === 'Err' ? [args[1]] : null
        else if (name === 'Exit' && ['Completed','Failed','Cancelled','Crashed'].includes(id)) types = []
        let resultTag = id
        if (name === 'Errors') {
          const pair = errorTags(args,defs).find(p => p[input ? 1 : 0] === id)
          if (!pair) invalid(name)
          resultTag = pair[input ? 0 : 1]
          types = defs.get(pair[0])?.args ?? (pair[0] === 'Timeout' ? [] : [text])
        } else if (d?.constructors) {
          const ctor = d.constructors.find(c => (input ? c.short || c.id : c.id) === id)
          if (!ctor) invalid(name)
          resultTag = input ? ctor.id : ctor.short || ctor.id
          types = ctor.args.map(a => specializeType(a,params))
        }
        if (!types) invalid(name)
        shape(fields,types.length,true)
        out = tag(resultTag)
        types.forEach((ty,i) => add(own(fields,i),ty,out.args,i,'.args'))
      }
    }
    parent[key] = out
  }
  return output[0]
}

export function wrapper(program,name,params,result,fails,declarations) {
  const defs = new Map(declarations.map(d => [d.id,d]))
  return (...args) => {
    if (args.length !== params.length) throw new TypeError('wrong number of arguments')
    const inputs = args.map((a,i) => transfer(a,params[i],defs,true,false,'argument '+(i+1)))
    try {
      const value = transfer(program.run(name,inputs),result,defs,false)
      return fails.length ? tag('Ok',value) : value
    } catch (e) {
      if (!fails.length || !(e instanceof Failure)) throw e
      const errors = { name:'Errors',args:fails.map(name => ({name,args:[]})) }
      return tag('Err',transfer(e.value,errors,defs,false))
    }
  }
}

export function jsonEncode(value,type,defs) {
  return JSON.stringify(transfer(value,type,defs,false),(_,v) => {
    if (typeof v === 'bigint') return String(v)
    if (typeof v === 'number' && !Number.isFinite(v)) return v === Infinity ? '+Infinity' : String(v)
    return Object.is(v,-0) ? '-0' : v
  })
}
export function jsonDecode(text,type,defs) {
  return transfer(JSON.parse(text),type,defs,true,true)
}
