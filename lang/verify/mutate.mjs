import { readFileSync,writeFileSync,mkdtempSync,rmSync } from 'node:fs'
import { basename,dirname,join } from 'node:path'
import { tmpdir } from 'node:os'
import { check } from '../checker/check.mjs'
import { sourceTree } from '../checker/parser.mjs'
import { isolated } from './watch.mjs'

const swaps = new Map([['+','-'],['-','+'],['*','+'],['//','%'],['%','//'],['==','!='],['!=','=='],
  ['<','<='],['<=','<'],['>','>='],['>=','>'],['and','or'],['or','and']])

export function mutants(source,options) {
  const bytes = Buffer.from(source)
  const {items,children} = sourceTree(source)
  const sites = children.filter(c => c.kind === 'eq')
  const seen = new Set(), candidates = []
  function edit(eq,start,end,value,change) {
    const text = Buffer.concat([bytes.subarray(0,start),Buffer.from(value),bytes.subarray(end)]).toString()
    if (seen.has(text) || text === source) return
    seen.add(text)
    try { check(text,options) } catch (e) { if (e instanceof SyntaxError) return; throw e }
    candidates.push({definition:eq.id,line:eq.line,change,text})
  }
  for (const eq of items.filter(d => d.kind === 'eq')) {
    const site = sites.find(c => c.start === eq.start)
    const sig = items.find(d => d.kind === 'sig' && d.id === eq.id)
    const result = eq.params ? sig.type.args.at(-1) : sig.type
    const constants = {Bool:['true','false'],Int:['0','1'],Text:['""'],List:['[]'],Maybe:['None']}
    const body = site.children.at(-1)
    for (const v of constants[result.name] || [])
      edit(eq,body.start,body.end,v,'return '+v)
    function walk(x) {
      if (!x || typeof x !== 'object') return
      if (x.kind === 'binary' && swaps.has(x.op))
        edit(eq,x.start,x.end,swaps.get(x.op),x.op+' to '+swaps.get(x.op))
      if (x.kind === 'call') {
        const args = x.args
        for (let i=0;i<args.length;i++) for (let j=i+1;j<args.length;j++) {
          const a = args[i], b = args[j]
          if (a.kind !== 'ref' || b.kind !== 'ref' || a.start >= b.start) continue
          const middle = bytes.subarray(a.end,b.start).toString()
          edit(eq,a.start,b.end,b.id+middle+a.id,'swap arguments '+(i+1)+' and '+(j+1))
        }
      }
      for (const v of Object.values(x)) walk(v)
    }
    walk(eq.body)
    const params = eq.params || []
    for (let i=0;i<params.length;i++) for (let j=i+1;j<params.length;j++) {
      const a = params[i], b = params[j]
      if (![a,b].every(p => /^[a-z]/.test(p.name))) continue
      edit(eq,a.start,b.end,b.name+bytes.subarray(a.end,b.start).toString()+a.name,'swap parameters '+(i+1)+' and '+(j+1))
    }
  }
  return candidates
}

export async function mutate(file,options) {
  if (options.integration) throw new Error('mutation is limited to simulated checks')
  const config = {...options,paths:[dirname(file),...(options.paths || [])],mutation:true}
  const baseline = await isolated(file,{...config,mutation:'baseline'})
  if (!baseline.ok) throw new Error('ordinary checks must pass before mutation')
  const dir = mkdtempSync(join(tmpdir(),'crk-mutants-'))
  try {
    const path = join(dir,basename(file))
    const checks = []
    for (const {text,definition,line,change} of mutants(readFileSync(file,'utf8'),{filename:file,paths:config.paths})) {
      const name = definition+' at line '+line+' '+change
      const reached = baseline.checks.filter(c => c.coverage?.includes(definition)).map(c => c.name)
      if (!reached.length) { checks.push({name,status:'Uncovered'}); continue }
      writeFileSync(path,text)
      const report = await isolated(path,config)
      const failed = report.checks.filter(c => c.status === 'Failed').map(c => c.name)
      const passed = report.checks.filter(c => reached.includes(c.name) &&
        ['Passed','Sampled','Exhaustive'].includes(c.status)).map(c => c.name)
      checks.push({name,status:failed.length ? 'Killed' : report.ok ? 'Survived' : 'Inconclusive',failed,passed})
    }
    return {file,checks,ok:checks.every(c => c.status === 'Killed')}
  } finally { rmSync(dir,{recursive:true,force:true}) }
}
