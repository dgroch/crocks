export const T = (name,...args) => ({name,args})
export const Int = T('Int'), Bool = T('Bool'), Text = T('Text')
export const suite = [Bool,Int,Text]
export const fn = (...args) => T('Fn',...args)
export const label = t => t.name + (t.args.length ? '('+t.args.map(label).join(', ')+')' : '')
export function substitute(t,vars) {
  const args = t.args.map(a => substitute(a,vars))
  const fixed = vars.get(t.name)
  return fixed ? T(fixed.name,...args,...fixed.args) : T(t.name,...args)
}

export class Unsupported extends Error {}
export function random(seed) {
  let state = seed >>> 0
  return n => {
    state = (Math.imul(1664525,state)+1013904223) >>> 0
    return Math.floor((state / 4294967296)*n)
  }
}

export function product(columns,limit = 256) {
  let rows = [[]]
  for (const xs of columns) {
    if (!xs || rows.length*xs.length > limit) return null
    rows = rows.flatMap(row => xs.map(x => [...row,x]))
  }
  return rows
}

export function inputs({runtime:R,definitions:g,data},options) {
  const defs = new Map(data.map(d => [d.id,d]))
  function shapes(t) {
    if (t.name === 'Pair') return [{args:t.args,pair:true}]
    if (t.name === 'Maybe') return [{id:'None',args:[]},{id:'Some',args:t.args}]
    if (t.name === 'Result') return [{id:'Ok',args:[t.args[0]]},{id:'Err',args:[t.args[1]]}]
    if (t.name === 'Exit') return ['Failed','Crashed','Cancelled','Completed'].map(id => ({id,args:[]}))
    if (t.name === 'Errors') return t.args.map(a => defs.get(a.name) || {id:a.name,args:a.name==='Timeout'?[]:[Text]})
    const d = defs.get(t.name)
    if (!d || d.opaque) return []
    const vars = new Map((d.vars || []).map((v,i) => [v,t.args[i]]))
    const rows = d.fields ? [{fields:d.fields,args:d.fields.map(f => f.value)}] : d.constructors || [d]
    return rows.map(s => ({...s,args:s.args.map(a => substitute(a,vars))}))
  }
  function make(s,args) {
    if (s.pair) return R.pair(...args)
    if (s.fields) return R.record(Object.fromEntries(s.fields.map((f,i) => [f.id,args[i]])))
    return R.tag(s.id,...args)
  }
  function enumerate(t,path = new Set()) {
    if (t.name === 'Bool') return [false,true]
    if (t.name === 'Unit') return [null]
    if (path.has(t.name)) return null
    const shapesForType = shapes(t)
    if (!shapesForType.length) return null
    const values = []
    for (const shape of shapesForType) {
      const rows = product(shape.args.map(a => enumerate(a,new Set(path).add(t.name))))
      if (!rows || values.length + rows.length > 256) return null
      for (const row of rows) values.push(make(shape,row))
    }
    return values
  }
  const run = (f,args) => R.run(f,args,options)
  // Generate calls made inside a user-supplied generator or observation
  // draw from the same primitive suite as law binders.
  for (const name of ['Bool','Unit','Text','Int','Float','Decimal','Duration']) {
    g['Generate/'+name+'/generate'] = function* (_,seed,size) {
      return generate(T(name),random(Number(seed)),Math.min(32,Math.max(0,Number(size))))
    }
  }
  function generate(t,rng,size,depth = 0) {
    if (depth > 48) throw new Unsupported('no terminating generator for '+label(t))
    const pick = xs => xs[rng(xs.length)]
    const next = (a,n = Math.max(0,size-1)) => generate(a,rng,n,depth+1)
    switch (t.name) {
      case 'Unit': return null
      case 'Bool': return !!rng(2)
      case 'Int': return rng(4) ? BigInt(rng(2*size+1)-size) :
        pick([0n,-1n,1n,9007199254740993n,-9007199254740993n])
      case 'Duration': return BigInt(rng(size+1))
      case 'Decimal': return {units:next(Int)}
      case 'Float': return pick([0,-0,1,-1,NaN,Infinity,-Infinity,rng(1000)/3])
      case 'Text': return pick(['',' ','A','é','🌱','\n','0','a'.repeat(size),'t'+rng(10000)])
      case 'List': {
        const length = rng(Math.min(size,6)+1)
        return Array.from({length},() => next(t.args[0],Math.floor(size/length)))
      }
      case 'Fn': {
        const args = t.args.slice(0,-1), result = t.args.at(-1)
        const table = Array.from({length:3},() => [args.map(a => next(a)),next(result)])
        const fallback = next(result)
        const probes = args.map(a => a.name === 'Fn' ?
          Array.from({length:3},() => a.args.slice(0,-1).map(x => next(x))) : null)
        const keys = values => values.map((v,i) => probes[i]?.map(p => run(v,p)) ?? v)
        const entries = table.map(([row,v]) => [keys(row),v])
        const f = function* (_, ...values) {
          const key = keys(values)
          for (const [k,v] of entries) if (R.equal(key,k)) return v
          return fallback
        }
        f.description = {table:entries,fallback,probes}
        return f
      }
      default: {
        const custom = g['Generate/'+t.name+'/generate']
        if (custom) return run(custom,[BigInt(rng(2147483647)),BigInt(size)])
        const choices = shapes(t)
        if (!choices.length) throw new Unsupported('missing Generate('+label(t)+')')
        // At size zero try alternatives in declaration order, pruning back edges.
        const viable = size ? choices : choices.filter(s => !s.args.some(a => a.name === t.name))
        if (!viable.length) throw new Unsupported('no finite inhabitant for '+label(t))
        const s = pick(viable)
        return make(s,s.args.map(a => next(a,Math.max(0,Math.floor((size-1)/s.args.length)))))
      }
    }
  }
  function* shrink(t,x) {
    if (typeof x === 'bigint' && x !== 0n) {
      yield 0n
      for (let n = x/2n;n;n/=2n) yield n
      yield x+(x<0n ? 1n : -1n)
    } else if (typeof x === 'number' && !Object.is(x,0)) yield 0
    else if (typeof x === 'string' && x) { yield ''; yield [...x].slice(1).join('') }
    else if (x === true) yield false
    else if (Array.isArray(x) && x.length) {
      yield []
      for (let i=0;i<x.length;i++) {
        yield x.slice(0,i).concat(x.slice(i+1))
        for (const v of shrink(t.args[0],x[i])) yield x.with(i,v)
      }
    } else if (x && typeof x === 'object') {
      const shape = shapes(t).find(s => s.fields || s.pair || s.id === x.tag)
      if (!shape) return
      const args = shape.fields?.map(f => x[f.id]) ?? (shape.pair ? x.pair : x.args)
      for (const [i,a] of shape.args.entries()) {
        if (label(a) === label(t)) yield args[i]
        for (const v of shrink(a,args[i])) yield make(shape,args.with(i,v))
      }
    }
  }
  function* candidates(types,row) {
    for (const [i,x] of row.entries()) for (const v of shrink(types[i],x)) yield row.with(i,v)
  }
  return { enumerate,generate,candidates,shapes }
}
