import { plan } from '../verify/laws.mjs'
import { inputs,label } from '../verify/inputs.mjs'
import { error } from './source.mjs'

// Use the runner's exact substitutions, generated binders and comparison
// sites. This pass inspects types only. It never instantiates a provider,
// executes a callback, or draws from a user generator.
export function checkLaws(tree,positions) {
  const data = tree.filter(d=>d.kind === 'data' || d.kind === 'error')
  const types = new Map(data.map(d=>[d.id,d]))
  const implementations = new Set(tree.filter(d=>d.kind === 'impl').map(d=>d.id+'/'+d.target))
  const bundle = {tree,data,definitions:Object.create(null),checks:[]}
  const gen = inputs(bundle,{})
  function validate(owner,name,binders,comparisons) {
    function visit(t,compare,seen = new Set()) {
      const has = id => implementations.has(id+'/'+t.name)
      if (compare ? has('Eq') || has('Observe') : has('Generate')) return
      if (types.get(t.name)?.opaque || compare && t.name === 'Fn')
        error(positions[tree.indexOf(owner)],name+' requires '+(compare ? 'Eq or Observe' : 'Generate')+' for '+label(t))
      if (types.has(t.name) && seen.has(t.name)) return
      const path = new Set(seen).add(t.name)
      const shapes = gen.shapes(t)
      const parts = shapes.length ? shapes.flatMap(s=>s.args) : t.args
      for (const part of parts) visit(part,compare,path)
    }
    for (const t of binders) visit(t,false)
    for (const t of comparisons) visit(t,true)
  }
  plan(bundle,{validate},gen)
}
