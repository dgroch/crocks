import { textValue } from '../checker/source.mjs'
import { parse } from '../checker/parser.mjs'
import { traversable } from './traverse.mjs'
import { T,Int,Bool,Text,suite,fn,label,product,substitute,Unsupported } from './inputs.mjs'

const expr = f => function* (_, ...args) { return f(...args) }
const callback = fn(Int,Int)
const identity = expr(x => x)

export function plan(bundle,options,gen) {
  const {tree,checks,runtime:R,definitions:g,data} = bundle
  const defs = new Map(data.map(d => [d.id,d]))
  const jobs = []
  let report
  const run = (f,...args) => R.run(f,args,{...options,report})
  const implemented = (id,t,method) => g[id+'/'+t.name+'/'+method]
  const compare = (t,a,b,meta) => {
    const eq = implemented('Eq',t,'equal')
    if (eq) return run(eq,a,b)
    const same = implemented('Observe',t,'same')
    if (same) {
      for (let i=0;i<20;i++) {
        const seed = (meta.seed+i) >>> 0
        if (!run(same,a,b,BigInt(seed),BigInt(meta.size))) {
          meta.probe = seed
          return false
        }
      }
      return true
    }
    if (t.name === 'Fn' || defs.get(t.name)?.opaque) throw new Unsupported('cannot compare '+label(t))
    if (t.name === 'List') {
      if (a.length !== b.length) return false
      const ys = R.listValues(b)
      return R.listValues(a).every((v,i) => compare(t.args[0],v,ys[i],meta))
    }
    const shape = gen.shapes(t).find(s => s.fields || s.pair || s.id === a?.tag)
    if (shape) {
      if (shape.id && a.tag !== b.tag) return false
      const field = (v,i) => shape.fields ? v[shape.fields[i].id] : (shape.pair ? v.pair : v.args)[i]
      return shape.args.every((arg,i) => compare(arg,field(a,i),field(b,i),meta))
    }
    return R.equal(a,b)
  }
  const parsed = new Map()
  function readType(name) {
    if (!parsed.has(name)) parsed.set(name,parse('value : '+name)[0].type)
    return parsed.get(name)
  }
  // Include concrete arguments actually used in the checked file, in
  // addition to the fixed suite. Skip unresolved variables and callbacks.
  const used = new Map()
  function collect(node) {
    if (!node || typeof node !== 'object') return
    if (node.inferred && !node.inferred.includes('->') && !node.inferred.includes('?')) {
      const t = readType(node.inferred)
      const concrete = a => /^[A-Z]/.test(a.name) && a.args.every(concrete)
      if (concrete(t) && defs.has(t.name)) {
        if (!used.has(t.name)) used.set(t.name,new Map())
        used.get(t.name).set(label(t),t.args)
      }
    }
    for (const child of Object.values(node)) collect(child)
  }
  collect(tree)
  function substitutions(d) {
    const vars = d.head.args.filter(a => a.name !== '_')
    const choices = vars.map((v,i) => {
      const reqs = d.requirements.filter(r => r.type.name === v.name)
      if (!reqs.length) return [Int]
      const extras = [...(used.get(d.target)?.values() || [])].map(args => args[i+args.length-vars.length])
      const unique = new Map([...suite,...extras].filter(Boolean).map(t => [label(t),t]))
      return [...unique.values()].filter(t => reqs.every(r => ['Eq','Json','Show','Generate'].includes(r.id) ||
        (r.id === 'Ord' && ['Bool','Text','Int','Decimal','Float'].includes(t.name)) ||
        (['Semigroup','Monoid'].includes(r.id) && ['Text','List'].includes(t.name)) ||
        tree.some(x => x.kind === 'impl' && x.id === r.id && x.target === t.name)))
    })
    const rows = product(choices,4096)
    if (!rows?.length) throw new SyntaxError('no suite substitution for '+d.id+'('+d.target+')')
    return rows.map(row => T(d.target,...row))
  }
  let checkIndex = 0
  const covered = new Set()
  for (const d of tree) {
    const owner = tree.find(o => o.id === d.id && o.kind === (d.kind === 'impl' ? 'interface' : 'service'))
    const laws = ['test','law'].includes(d.kind) ? [d] :
      ['contract','impl'].includes(d.kind) ? (owner?.methods || []).filter(m => m.kind === 'law') : []
    if (d.kind === 'contract') for (const b of d.bindings) covered.add(b.provider)
    for (const law of laws) {
      const check = checks[checkIndex++]
      if (!options.validate && !!d.integration !== options.integration) continue
      for (const target of d.kind === 'impl' ? substitutions(d) : [null]) {
        const vars = new Map()
        if (target) vars.set(owner.variable,target)
        function concrete(t) {
          if (/^[a-z]/.test(t.name) && !vars.has(t.name)) vars.set(t.name,Int)
          t.args.forEach(concrete)
        }
        for (const p of law.params || []) concrete(p.type)
        const title = textValue(law.title)
        const scope = d.kind === 'impl' ? d.id+'('+label(target)+') ' : d.kind === 'contract' ?
          d.id+'['+d.bindings.map(b => b.provider).join(',')+'] ' : ''
        const types = (law.params || []).map(p => substitute(p.type,vars))
        if (options.validate && law.kind === 'law') {
          const comparisons = []
          function collectComparisons(x) {
            if (!x || typeof x !== 'object') return
            if (x.kind === 'binary' && ['==','!='].includes(x.op))
              comparisons.push(substitute(readType(x.left.inferred),vars))
            for (const child of Object.values(x)) collectComparisons(child)
          }
          collectComparisons(law.body)
          collectComparisons(law.filter)
          options.validate(d,scope+title,types,comparisons)
          continue
        }
        jobs.push({
          declaration:d,sites:bundle.sites?.get(law),source:['law','test'].includes(d.kind) ? d : null,
          name:scope+title,substitution:Object.fromEntries([...vars].map(([k,t]) => [k,label(t)])), example:d.kind === 'test',
          types,
          evidence:d.kind === 'impl' ? d.id+'/'+d.target : undefined,
          execute(row,report) {
            report.compare = (name,a,b) => compare(substitute(readType(name),vars),a,b,report)
            const params = { ...options,report,print:s => report.console.push(s),
              typeArguments:vars,dictionary:Object.fromEntries([...vars].map(([n,v]) => [n,v.name])) }
            return options.integration ? R.runReal(check.fn,row,params) : R.run(check.fn,row,params)
          }
        })
      }
    }
  }
  if (options.integration) return jobs
  for (const d of tree.filter(d => d.kind === 'provider')) {
    const service = tree.find(s => s.kind === 'service' && s.id === d.service)
    if (service.methods.some(m => m.kind === 'law') && !covered.has(d.id))
      jobs.push({name:d.id,warning:'provider has no contract'})
  }

  // Register by instantiated implementation, so a diamond of parents runs once.
  const seen = new Set()
  function schedule(id,target,builtin = false,owner) {
    const key = id+'('+label(target)+')'
    if (seen.has(key)) return
    seen.add(key)
    const add = (name,types,claim,extra = {}) => {
      if (options.validate) {
        const compare = ['Foldable','Observe'].includes(id) ? [] :
          [['Functor','Apply','Applicative','Chain','Monad','Traversable'].includes(id) ? X : target]
        options.validate(owner,key+' '+name,types,compare)
        return
      }
      jobs.push({
        name:key+' '+name,types,builtin,evidence:key,...extra,
        execute(row,meta) {
          report = meta
          report.claim = 1
          if (!claim(...row,report)) throw new R.FailedClaim(name+' returned false')
          return true
        }
      })
    }
    const op = (iface,name,...args) => run(R.select(g,{},name,[iface+'/'+target.name],[],true),...args)
    const eq = (a,b) => op('Eq','equal',a,b)
    const lte = (a,b) => op('Ord','lte',a,b)
    const cat = (a,b) => op('Semigroup','concat',a,b)
    const empty = () => op('Monoid','empty')
    const map = (x,f) => op('Functor','map',x,f)
    const ap = (f,x) => op('Apply','ap',f,x)
    const of = x => op('Applicative','of',x)
    const chain = (x,f) => op('Chain','chain',x,f)
    const F = a => T(target.name,a,...target.args)
    const X = F(Int), G = F(callback), K = fn(Int,X)
    const same = (x,y,m) => compare(X,x,y,m)
    const comp = expr(f => expr(h => expr(x => run(f,run(h,x)))))
    switch (id) {
      case 'Eq':
        add('reflexivity',[target],x => eq(x,x))
        add('symmetry',[target,target],(x,y) => eq(x,y) === eq(y,x))
        add('transitivity',[target,target,target],(x,y,z) => !eq(x,y) || !eq(y,z) || eq(x,z))
        if (implemented('Eq',target,'equal')) jobs.push({name:key+' inequality witness',witness:target.name})
        break
      case 'Json':
        add('round trip',[target],(x,m) => {
          const enc = implemented('Json',target,'encode'), dec = implemented('Json',target,'decode')
          if (enc) {
            const v = run(dec,run(enc,x))
            return v.tag === 'Some' && compare(target,x,v.args[0],m)
          }
          return compare(target,x,R.jsonDecode(R.jsonEncode(x,target,defs),target,defs),m)
        })
        break
      case 'Observe':
        add('reflexivity',[target],(x,m) => run(implemented(id,target,'same'),x,x,BigInt(m.seed),BigInt(m.size)))
        break
      case 'Ord':
        add('totality',[target,target],(a,b) => lte(a,b) || lte(b,a))
        add('transitivity',[target,target,target],(a,b,c) => !lte(a,b) || !lte(b,c) || lte(a,c))
        add('antisymmetry',[target,target],(a,b) => (lte(a,b) && lte(b,a)) === eq(a,b))
        break
      case 'Semigroup':
        add('associativity',[target,target,target],(a,b,c,m) => compare(target,cat(cat(a,b),c),cat(a,cat(b,c)),m))
        break
      case 'Monoid':
        add('left identity',[target],(x,m) => compare(target,cat(empty(),x),x,m))
        add('right identity',[target],(x,m) => compare(target,cat(x,empty()),x,m))
        break
      case 'Functor':
        add('identity',[X],(x,m) => same(map(x,identity),x,m))
        add('composition',[X,callback,callback],(x,f,h,m) =>
          same(map(map(x,f),h),map(x,expr(v => run(h,run(f,v)))),m),{redundant:true})
        break
      case 'Apply':
        add('composition',[G,G,X],(u,v,w,m) => same(ap(ap(map(u,comp),v),w),ap(u,ap(v,w)),m))
        break
      case 'Applicative':
        add('identity',[X],(x,m) => same(ap(of(identity),x),x,m))
        add('homomorphism',[callback,Int],(f,x,m) => same(ap(of(f),of(x)),of(run(f,x)),m))
        add('interchange',[G,Int],(f,x,m) => same(ap(f,of(x)),ap(of(expr(k => run(k,x))),f),m))
        add('map agreement',[X,callback],(x,f,m) => same(ap(of(f),x),map(x,f),m))
        break
      case 'Chain':
        add('associativity',[X,K,K],(x,f,h,m) => same(chain(chain(x,f),h),chain(x,expr(v => chain(run(f,v),h))),m))
        add('ap agreement',[G,X],(u,v,m) => same(ap(u,v),chain(u,expr(f => map(v,f))),m))
        break
      case 'Monad':
        add('left identity',[Int,K],(x,f,m) => same(chain(of(x),f),run(f,x),m))
        add('right identity',[X],(x,m) => same(chain(x,expr(of)),x,m))
        break
      case 'Traversable':
        traversable(add,target,g,R,options,same,map,(...args) => op('Foldable','fold',...args))
        break
      case 'Foldable': {
        const fold = (...args) => op('Foldable','fold',...args)
        const collect = x => fold(x,[],expr((acc,v) => [...acc,v]))
        add('fold agreement',[X,Int,fn(Int,Int,Int)],(x,seed,f) =>
          R.equal(fold(x,seed,f),collect(x).reduce((a,v) => run(f,a,v),seed)))
        if (defs.get(target.name)?.opaque) {
          jobs.push({name:key+' content',warning:'opaque Foldable content'})
          break
        }
        add('content',[X],x => {
          const found = collect(x).slice()
          const marker = T('$element')
          function visit(t,v) {
            if (t === marker || t.name === marker.name) {
              const index = found.findIndex(k => R.equal(v,k))
              if (index < 0) return false
              found.splice(index,1)
              return true
            }
            if (t.name === 'List') return R.listValues(v).every(y => visit(t.args[0],y))
            if (t.name === 'Fn' || defs.get(t.name)?.opaque) throw new Unsupported('hidden Foldable content')
            const s = gen.shapes(t).find(a => a.fields || a.pair || a.id === v?.tag)
            if (!s) return true
            const args = s.fields?.map(f => v[f.id]) ?? (s.pair ? v.pair : v.args)
            return s.args.every((a,i) => visit(a,args[i]))
          }
          return visit(F(marker),x) && !found.length
        })
        break
      }
    }
  }
  for (const d of tree.filter(d => d.kind === 'impl')) {
    for (const target of substitutions(d)) schedule(d.id,target,false,d)
  }
  if (options.validate) return jobs
  for (const d of data) {
    if (d.opaque) continue
    const tuples = product((d.vars || []).map(() => suite),4096)
    if (!tuples) throw new Unsupported('too many substitutions for '+d.id)
    for (const args of [...tuples,...(used.get(d.id)?.values() || [])]) {
      const t = d.kind === 'error' ? T('Errors',T(d.id)) : T(d.id,...args)
      // Function fields prevent structural Eq and Json derivation.
      function supports(a,path = new Set()) {
        if (a.name === 'Fn' || defs.get(a.name)?.opaque) return false
        if (path.has(a.name)) return true
        if (a.name === 'List') return supports(a.args[0],path)
        return gen.shapes(a).every(c => c.args.every(f => supports(f,new Set(path).add(a.name))))
      }
      if (supports(t)) for (const id of ['Eq','Json']) schedule(id,t)
    }
  }
  for (const name of ['List','Maybe','Result']) {
    const target = T(name,...(name === 'Result' ? [Text] : []))
    for (const id of ['Functor','Apply','Applicative','Chain','Monad','Foldable','Traversable']) schedule(id,target,true)
  }
  for (const t of [...suite,T('Float'),T('Decimal'),T('Unit'),T('Exit'),T('List',Int),T('Maybe',Int),T('Result',Int,Text)]) {
    for (const id of ['Eq','Json']) schedule(id,t,true)
    if (suite.includes(t) || ['Float','Decimal'].includes(t.name)) schedule('Ord',t,true)
  }
  for (const t of [Text,T('List',Int),T('Maybe',Text)]) {
    schedule('Semigroup',t,true)
    schedule('Monoid',t,true)
  }
  return jobs
}
