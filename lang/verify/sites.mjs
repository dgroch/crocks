// Source positions must not participate in identity, canonical trees or replay.
// Index by the checked declaration, never by title. The same law may be run for
// multiple providers, including providers in a different file from the service.
export function claimSites(tree,graph) {
  const sites = new WeakMap()
  function visit(d,parsed,file) {
    if (d.kind==='law' || d.kind==='test') {
      sites.set(d,parsed.body.steps.filter(s=>s.kind==='expect').map(({line,column,start,end})=>
        ({file,line,column,span:{start,end}})))
    }
    if (d.kind==='service' || d.kind==='interface')
      d.methods.forEach((method,i)=>visit(method,parsed.methods[i],file))
  }
  let i = graph.root.header ? 1 : 0
  for (const m of graph.order) for (const parsed of m.items) visit(tree[i++],parsed,m.file)
  return sites
}
