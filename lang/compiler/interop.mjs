import { basename, dirname, relative, resolve, sep } from 'node:path'
import { readFileSync } from 'node:fs'
import { check } from '../checker/check.mjs'
import { catalog } from '../checker/catalog.mjs'
import { fileSettings, plan, project } from '../project/project.mjs'
import { fingerprint } from '../verify/identity.mjs'
import { describeAdapter } from './imports.mjs'

// Shared by code generation and the read-only interop report.
export function exclusion(d,hidden) {
  if (d.type.name !== 'Fn') return 'value binding. Export a zero-argument function to read it'
  if (d.type.params?.some(p=>p.block)) return 'block parameters remain in Crk'
  function problem(t) {
    if (t.name === 'Fn') return 'function types cannot cross the data boundary'
    if (hidden.has(t.name)) return 'hidden or opaque type '+t.name
    if (/^[a-z]/.test(t.name)) return 'generic parameter '+t.name+'. Export a concrete wrapper'
    return t.args.map(problem).find(Boolean)
  }
  const issue = d.type.args.map(problem).find(Boolean)
  if (issue) return issue
  const failure = d.fails.find(id=>hidden.has(id))
  if (failure) return 'hidden error '+failure
}

export function interopReport(graphs,revision) {
  const {nodes} = catalog(graphs)
  const modules = new Map()
  for (const graph of graphs) for (const m of graph.order) {
    if (modules.has(m.name)) continue
    const functions = [], adapters = [], codecs = [], providers = []
    const exported = new Map((m.header ? m.header.entries : [{id:'main'}]).map(e=>[m.key(e.id),e.id]))
    for (const d of m.items) {
      if (d.kind === 'foreign') {
        const {specifier,host,methods} = describeAdapter(d,graph.origins)
        adapters.push({specifier,host,methods:methods.map(row=>({
          name:row.name,signature:nodes.get(graph.origins.get(row.id)).signature
        }))})
      }
      const name = exported.get(d.id)
      if (!name) continue
      if (d.kind === 'provider') providers.push({name,service:graph.display(d.service)})
      if (['data','error'].includes(d.kind) && !graph.hidden.has(d.id) && !d.vars?.length)
        codecs.push({name,encode:'encode'+name,decode:'decode'+name,
          helpers:['from','tryFrom',...(d.kind === 'error' ? ['create'] : d.constructors?.length ? ['match'] : [])],
          constructors:(d.constructors || []).map(c=>graph.origins.get(c.id).split('.')[1])})
      if (d.kind === 'sig') {
        const reason = exclusion(d,graph.hidden)
        const mode = reason ? 'Crk only' : d.needs.length ? 'application' : d.fails.length ? 'Result' : 'pure'
        functions.push({name,mode,reason:reason && graph.display(reason),signature:nodes.get(m.name+'.'+name).signature})
      }
    }
    modules.set(m.name,{name:m.name,file:m.file,functions,providers,codecs,adapters})
  }
  return {revision,modules:[...modules.values()]}
}

// A template goes to stdout. It must not import adapters or clobber a host file.
// Local JS adapters are relative to the declaration, host templates live beside it.
function template(module,specifier,out) {
  const group = module.adapters.filter(a=>a.specifier === specifier)
  if (!group.length) throw new Error('no foreign declaration for '+specifier+' in '+module.file)
  const {host} = group[0]
  const sourceDir = dirname(resolve(module.file))
  const dir = specifier.startsWith('.') ? dirname(resolve(sourceDir,specifier)) : sourceDir
  const file = resolve(out || resolve(sourceDir,'out'),basename(module.file,'.crk')+'.js')
  const path = './'+relative(dir,file).split(sep).join('/')
  const q = s=>JSON.stringify(s).replaceAll('*/','*\\u002f')
  const type = 'import('+q(path)+').$Adapters['+q(specifier)+']'
  const code = ['// @ts-check']
  const methods = group.flatMap(a=>a.methods)
  if (host) code.push('/** @type {'+type+'} */','export const callbacks = {')
  for (const {name,signature} of methods) {
    const args = signature.parameters.map((_,i)=>'arg'+i).concat('signal').join(', ')
    const body = 'throw new Error('+q('Unimplemented '+name)+')'
    if (host) code.push('  '+q(name)+'('+args+') { '+body+' },')
    else code.push('/** @type {'+type+'['+q(name)+']} */',
      'const $'+name+' = ('+args+') => { '+body+' }','export { $'+name+' as '+name+' }')
  }
  if (host) code.push('}')
  return {specifier,relativeTo:dir,code:code.join('\n')}
}

export function interopText(result) {
  const lines = []
  for (const m of result.modules) {
    lines.push(m.name+' · '+m.file)
    for (const f of m.functions) lines.push('  '+f.mode.padEnd(12)+f.name+' : '+f.signature.type+
      (f.reason ? ' · '+f.reason : ''))
    for (const p of m.providers) lines.push('  provider    '+p.name+' for '+p.service)
    for (const c of m.codecs) {
      lines.push('  JSON        '+c.encode+' / '+c.decode)
      lines.push('  data        '+c.name+' · '+[...c.helpers,...c.constructors].join(', '))
    }
    for (const a of m.adapters) lines.push('  foreign     '+a.specifier+' · '+a.methods.map(f=>f.name).join(', '))
  }
  return lines.join('\n')
}

export function interop(args,output) {
  const paths = []
  let file,stub,out
  try {
    while (args.length) {
      const s = args.shift()
      if (s === '--path' && args.length) paths.push(args.shift())
      else if (s === '--stub' && args.length) stub = args.shift()
      else if (s === '--out' && args.length) out = args.shift()
      else if (s === '--project' && !file && args.length) file = args.shift()
      else if (!s.startsWith('-') && !file) file = s
      else throw new Error('unexpected argument '+s)
    }
    let result
    if (file?.endsWith('.crk')) {
      const config = fileSettings(file,paths)
      const source = readFileSync(file,'utf8')
      const {graph} = check(source,{filename:file,paths:config.paths,graph:true})
      result = interopReport([graph],fingerprint(graph.order.map(m=>[m.name,m.text])))
      if (stub) result.stub = template(result.modules.at(-1),stub,out || config.out)
    } else {
      if (stub) throw new Error('specify the declaring .crk file for --stub')
      const data = plan(project(file,{paths}))
      result = interopReport(data.checked.map(c=>c.graph),data.revision)
    }
    output.log(output.json ? JSON.stringify(result) : result.stub?.code || interopText(result))
    return 0
  } catch (e) { output.error((e.file || file || 'crk')+': '+e.message,e); return 1 }
}
