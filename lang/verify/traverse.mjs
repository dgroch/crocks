import { T,Int,fn } from './inputs.mjs'

// Auxiliary applicatives are private to verification. Custom traversals get
// the same of/map/ap operations as the built-in traversal.
export function traversable(add,target,g,R,options,same,map,fold) {
  const X = T(target.name,Int,...target.args)
  const maybe = {
    of:x => R.tag('Some',x),
    map:(m,f) => m.tag === 'None' ? m : R.tag('Some',f(m.args[0])),
    ap:(f,x) => f.tag === 'None' ? f : maybe.map(x,f.args[0])
  }
  const list = {
    of:x => [x],
    map:(xs,f) => xs.map(x => f(x)),
    ap:(fs,xs) => fs.flatMap(f => list.map(xs,f))
  }
  const identity = {of:x => x,map:(x,f) => f(x),ap:(f,x) => f(x)}
  const writer = {
    of:value => ({value,log:[]}),
    map:({value,log},f) => ({value:f(value),log}),
    ap:(f,x) => ({value:f.value(x.value),log:f.log.concat(x.log)})
  }
  const composed = {
    of:x => list.of(maybe.of(x)),
    map:(xs,f) => list.map(xs,m => maybe.map(m,f)),
    ap:(fs,xs) => fs.flatMap(f => xs.map(x => maybe.ap(f,x)))
  }
  const run = (f,...args) => R.run(f,args,options)
  const pure = f => function* (_,x) { return f(x) }
  function traverse(app,xs,f) {
    const traverse = R.select(g,{},'traverse',['Traversable/'+target.name,'Applicative/VerifyEffect'],[],true)
    return R.run(traverse,[xs,pure(f)],{...options,applicative:app,dictionary:{g:'VerifyEffect'}})
  }
  const toList = fn(Int,T('List',Int))
  const toMaybe = fn(Int,T('Maybe',Int))
  const first = xs => xs.length ? maybe.of(xs[0]) : R.tag('None')
  add('identity',[X,fn(Int,Int)],(xs,f,m) => same(traverse(identity,xs,x => run(f,x)),map(xs,f),m))
  add('naturality',[X,toList],(xs,f) =>
    R.equal(first(traverse(list,xs,x => run(f,x))),traverse(maybe,xs,x => first(run(f,x)))))
  add('composition',[X,toList,toMaybe],(xs,f,h) => {
    const left = traverse(composed,xs,x => run(f,x).map(v => run(h,v)))
    const right = traverse(list,xs,x => run(f,x)).map(ys => traverse(maybe,ys,y => run(h,y)))
    return R.equal(left,right)
  })
  add('order',[X],(xs,m) => {
    const result = traverse(writer,xs,x => ({value:x,log:[x]}))
    const log = fold(xs,[],function* (_,acc,x) {return [...acc,x]})
    return same(result.value,xs,m) && R.equal(result.log,log)
  })
}
