// This worker handles one explicit action, then the page terminates it.
// Imported Crk modules come from files.mjs. No adapter or file loader is linked.
import { check } from '../checker/check.mjs'
import { parse } from '../checker/parser.mjs'
import { checkedFormat } from '../checker/format.mjs'
import { explain } from '../checker/explain.mjs'
import { emitDefinitions } from '../compiler/emit.mjs'
import { inputs } from '../verify/inputs.mjs'
import { plan } from '../verify/laws.mjs'
import { runCheck } from '../verify/cases.mjs'
import { claimSites } from '../verify/sites.mjs'
import * as R from 'crk-runtime'

const config = {seed:1,cases:20,draws:2000,shrinks:100,integration:false,maxFrames:20000}
function clip(value) {
  return value.length>4096 ? value.slice(0,4096)+'…' : value
}

async function compile(tree,graph) {
  const data = tree.filter(d=>d.kind==='data' || d.kind==='error')
  for (const d of data) {
    if (d.kind==='error') d.origin = graph.origins.get(d.id)
    for (const c of d.constructors || (d.kind==='error' ? [d] : []))
      c.short = graph.origins.get(c.id).split('.')[1]
  }
  const definitions = R.library(R), checks = []
  definitions.$types = new Map(data.map(d=>[d.id,d]))
  // Only the checker-resolved tree is passed to the standard JavaScript emitter.
  const generated = emitDefinitions(tree,false,true,tree)
  const code = 'export function install(R,$g,$providers,checks){\n'+generated+'\n}'
  const url = URL.createObjectURL(new Blob([code],{type:'text/javascript'}))
  try {
    const {install} = await import(url)
    install(R,definitions,Object.create(null),checks)
  } finally { URL.revokeObjectURL(url) }
  return {definitions,checks,tree,data,runtime:R,sites:claimSites(tree,graph)}
}

async function run(source,action) {
  if (typeof source!=='string' || !source.trim()) throw new Error('Enter a program or choose an example.')
  if (source.length>100000) throw new Error('Use the CLI for programs over 100,000 characters.')
  if (action==='format') return {ok:true,formatted:checkedFormat(source)}
  const parsed = parse(source)
  const name = parsed[0]?.kind==='module' ? parsed[0].id : 'Main'
  const filename = '/project/'+name+'.crk'
  const {tree,graph} = check(source,{filename,graph:true,tree:true,runnable:action==='run'})
  if (tree.some(d=>d.kind==='foreign' || d.integration))
    throw new Error('Foreign adapters and integration tests require the local CLI.')
  if (action==='check') return {ok:true,checked:true}
  if (action!=='run') throw new Error('Expected run, check or format.')
  const root = graph.root
  const own = new Set(tree.slice(tree.length-root.items.length))
  const id = root.key('main')
  const main = tree.find(d=>d.kind==='sig' && d.id===id)
  const result = {ok:true,console:[],checks:[]}
  const bundle = await compile(tree,graph)
  if (main && (!root.header || root.header.entries.some(e=>e.id==='main'))) {
    if (main.type.name!=='Fn' || main.type.args.length!==1)
      throw new Error('Give main a signature such as main : () -> Int.')
    const missing = main.needs.filter(n=>!['Clock','Console'].includes(n))
    if (missing.length) throw new Error('Supply these services in Crk before calling main: '+missing.map(graph.display).join(', '))
    const print = line=>{
      if (result.console.length>=100) throw new Error('Console output exceeded 100 lines.')
      result.console.push(clip(line))
    }
    result.value = clip(R.show(R.run(bundle.definitions[id],[],{...config,print})))
  }
  const gen = inputs(bundle,config)
  const jobs = plan(bundle,config,gen).filter(job=>own.has(job.declaration))
  const context = {R,gen,config,preview:!bundle.data.some(d=>d.opaque),witnesses:new Set(),progress(){}}
  for (const [i,job] of jobs.entries()) {
    const {name,status,accepted,rejected,reason,claim,smallest,location,comparison} = await runCheck(job,i,context)
    result.checks.push({name:graph.display(name),status,accepted,rejected,reason,claim,location,comparison,
      counterexample:smallest?.length ? clip(JSON.stringify(smallest)) : undefined})
    if (!['Passed','Exhaustive','Sampled'].includes(status)) result.ok = false
  }
  if (!jobs.length && result.value===undefined)
    result.note = 'Type-check passed. Add a test or export a zero-argument main to run code.'
  return result
}

self.onmessage = async ({data:{source,action}})=>{
  try { self.postMessage(await run(source,action)) }
  catch (e) {
    if (e instanceof R.Failure) { self.postMessage({ok:false,error:'Failure · '+clip(R.show(e.value))}); return }
    const issue = explain(e.message,e.file || '/project/Main.crk','check',1,e,()=>source)
    self.postMessage({ok:false,error:clip(issue.message),line:issue.line,column:issue.column,
      hint:issue.suggestion,edit:e.source===source ? issue.edit : undefined,
      span:e.source===source ? issue.span : undefined})
  }
}
