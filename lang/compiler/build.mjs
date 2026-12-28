import { sourceMap } from './source-map.mjs'
import { claimSites } from '../verify/sites.mjs'
import { exclusion } from './interop.mjs'
import { adapter } from './imports.mjs'
import { errorTags } from './boundary.mjs'
import { readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { check } from '../checker/check.mjs'
import { emitDefinitions, librarySource } from './emit.mjs'

const read = name => readFileSync(new URL(name,import.meta.url),'utf8')
const q = JSON.stringify
const primitives = { Int:'bigint', Float:'number', Text:'string', Bool:'boolean', Unit:'null',
  Decimal:'{ readonly units: bigint }', Duration:'bigint' }

function ts(t, input, defs) {
  if (input && (t.name === 'Int' || t.name === 'Duration')) return 'bigint | number'
  if (Object.hasOwn(primitives,t.name)) return primitives[t.name]
  const args = t.args.map(a => ts(a,input,defs))
  const tagged = (tag,fields) => '{ readonly tag: '+q(tag)+'; readonly args: readonly ['+fields.join(', ')+'] }'
  if (t.name === 'List') return 'ReadonlyArray<'+args[0]+'>'
  if (t.name === 'Pair') return 'readonly ['+args.join(', ')+']'
  if (t.name === 'Maybe') return tagged('Some',args)+' | '+tagged('None',[])
  if (t.name === 'Result') return tagged('Ok',[args[0]])+' | '+tagged('Err',[args[1]])
  if (t.name === 'Errors') return errorTags(t.args,defs).map(([name,tag],i) =>
    tag === (defs.get(name)?.short || name) ? args[i] :
      'Omit<'+args[i]+', "tag"> & { readonly tag: '+q(tag)+' }').join(' | ')
  return (input && /^[A-Z]/.test(t.name) ? '$Input'+t.name : t.name)+(args.length ? '<'+args.join(', ')+'>' : '')
}
function declaration(d,defs,input = false) {
  const vars = d.vars?.length ? '<'+d.vars.join(', ')+'>' : ''
  const body = d.fields ? '{ '+d.fields.map(f => 'readonly '+q(f.id)+': '+ts(f.value,input,defs)).join('; ')+' }' :
    (d.constructors || [d]).map(c => '{ readonly tag: '+q(c.short || c.id)+'; readonly args: readonly ['+
      c.args.map(a => ts(a,input,defs)).join(', ')+'] }').join(' | ')
  return (input ? 'type $Input' : 'export type ')+d.id+vars+' = '+body+';'
}
// TypeScript merges the local type alias and const in separate namespaces.
// A single export preserves both the type-only import and the JS helper.
function dataTools(d,defs) {
  const lines = ['declare const '+d.id+': {',
    '  readonly from: (value: $Input'+d.id+') => '+d.id+';',
    '  readonly tryFrom: (value: unknown) => import("./crk_runtime.js").Result<'+d.id+', string>;']
  const params = (args,input) => args.map((t,i)=>'arg'+i+': '+ts(t,input,defs)).join(', ')
  if (d.kind === 'error') lines.push('  readonly create: ('+params(d.args,true)+') => '+d.id+';')
  if (d.constructors?.length) {
    const results = d.constructors.map((_,i)=>'$R'+i)
    for (const c of d.constructors) {
      const name = q(c.short || c.id)
      const args = c.args.map(t=>ts(t,false,defs)).join(', ')
      lines.push('  readonly '+name+': ('+params(c.args,true)+') => { readonly tag: '+name+'; readonly args: readonly ['+args+'] };')
    }
    lines.push('  readonly match: <'+results.join(', ')+'> (value: $Input'+d.id+', cases: {')
    for (const [i,c] of d.constructors.entries())
      lines.push('    readonly '+q(c.short || c.id)+': ('+params(c.args,false)+') => '+results[i]+';')
    lines.push('  }) => '+results.join(' | ')+';')
  }
  return lines.concat('};').join('\n')
}

// Inputs to a JS callback have already crossed out of Crk. Its return value
// is an input to Crk, so safe host numbers are permitted for Int there.
function contracts(alias,adapters,defs,host = false) {
  const groups = new Map()
  for (const a of adapters) {
    const name = host ? a.host : a.specifier
    if (!groups.has(name)) groups.set(name,[])
    for (const row of a.methods) {
      const params = row.params.map((p,i)=>'arg'+i+': '+ts(p,false,defs))
      params.push('signal: AbortSignal')
      const result = ts(row.result,true,defs)
      groups.get(name).push('    readonly '+q(row.name)+': ('+params.join(', ')+') => '+result+' | Promise<'+result+'>;')
    }
  }
  const lines = ['export type '+alias+' = {']
  for (const [name,rows] of groups) lines.push('  readonly '+q(name)+': {',...rows,'  };')
  return lines.concat('};').join('\n')
}

const entryTypes = `import type { Options as $Options } from "./crk_runtime.js";
export declare const __crk: {
  run(name: string, args?: readonly unknown[], options?: $Options): unknown;
  runReal(name: string, args?: readonly unknown[], options?: $Options): Promise<unknown>;
  show(value: unknown): string;
};`

export function compile(source, filename = 'Main.crk', options = {}) {
  if (options.maxFrames !== undefined && (!Number.isSafeInteger(options.maxFrames) || options.maxFrames < 1))
    throw new RangeError('invalid --max-frames')
  const checked = check(source,{...options,filename,tree:true,graph:true})
  return emitChecked(checked,filename,options)
}

export function emitChecked({tree,graph},filename,options) {
  const out = resolve(options.out || join(dirname(filename),'out'))
  for (const d of tree) {
    if (d.kind === 'error') d.origin = graph.origins.get(d.id)
    for (const c of d.constructors || (d.kind === 'error' ? [d] : []))
      c.short = graph.origins.get(c.id).split('.')[1]
  }
  const chunks = new Map()
  let start = graph.root.header ? 1 : 0
  for (const m of graph.order) {
    const items = tree.slice(start,start+m.items.length)
    start += items.length
    for (const d of items.filter(d=>d.kind === 'foreign'))
      d.adapter = adapter(d,m.file,out,graph.origins)
    const imports = [...m.imports.values()].map(i => chunks.get(i.dep))
    const deps = new Set(imports.flatMap(c => [...c.deps,c]))
    const name = m === graph.root ? basename(filename,extname(filename)) : m.name
    if (name === 'crk_runtime' || [...deps].some(c => c.name === name)) throw new SyntaxError('reserved output name '+name)
    const scope = [...deps].flatMap(c => c.items).concat(items)
    const mapping = options.sourceMap ? sourceMap(m,items,name,out,options.mapOffset) : undefined
    const emitted = emitModule(m,scope,items,imports,options,graph,mapping)
    if (mapping) emitted.js = mapping.finish(emitted.js)
    chunks.set(m,{name,file:m.file,items,deps,...emitted})
  }
  return { ...chunks.get(graph.root),tree,sites:options.verify ? claimSites(tree,graph) : undefined,chunks:[...chunks.values()],
    sources:graph.order.map(m => [m.name,m.text]),display:graph.display }
}

function emitModule(m,tree,items,imports,options,graph,mapping) {
  const header = m.header
  const exported = new Map((header ? header.entries : [{id:'main'}]).map(e => [m.key(e.id),e.id]))
  const sigs = items.filter(d => d.kind === 'sig')
  const functions = new Set(items.filter(d => d.kind === 'eq' && d.params).map(d => d.id))
  const main = sigs.find(d => d.id === m.key('main'))
  const data = tree.filter(d => ['data','error'].includes(d.kind))
  const adapters = items.filter(d=>d.adapter).map(d=>d.adapter)
  const hosts = tree.filter(d=>d.adapter?.host).map(d=>d.adapter)
  const hostKeys = hosts.flatMap(a=>a.methods.map(m=>[a.host,m.name]))
  const aliases = [...functions].map(id => [graph.origins.get(id).split('.')[1],id])
  const js = ['import * as R from "./crk_runtime.js";',
    ...imports.map((dep,i) => 'import { __install as $dep'+i+' } from "./'+dep.name+'.js";'),
    'export function __install($g,$providers,checks,seen,loaders){',
    'if(seen.has(__install))return;seen.add(__install);',
    ...imports.map((_,i) => '$dep'+i+'($g,$providers,checks,seen,loaders);'),
    ...adapters.map(a=>a.host ? 'R.hostBindings($g,'+q(a)+',$types);' :
      'loaders.push(R.adapterLoader($g,'+q(a)+',$types,()=>import('+
      (a.specifier.startsWith('.') ? q(a.path) :
        'typeof process==="object" && process.versions?.node ? '+q(a.path)+' : '+q(a.specifier))+')));'),
    emitDefinitions(items,false,options.verify,tree,mapping),
    '}',
    'const $g=R.library(R), checks=[];',
    'const $types='+q(data)+', $hostKeys='+q(hostKeys)+';',
    '$g.$types=new Map($types.map(d=>[d.id,d]));',
    'const $bindings=Object.create(null), $loaders=[];__install($g,$bindings,checks,new Set(),$loaders);',
    'export async function __load(){for(const load of $loaders)await load()}',
    ...(options.verify ? ['export {checks,$g as definitions,R as runtime};'] : []),
    'const $entry=Object.create(null);',
    ...aliases.map(([name,id]) => '$entry['+q(name)+']=$g['+q(id)+'];'),
    'export const __crk=R.program($entry,'+q(aliases.map(([name]) => name))+','+(options.maxFrames ?? 1000000)+');',
    ]
  const defs = new Map(data.map(d => [d.id,d]))
  const types = [entryTypes,contracts('$Adapters',adapters,defs),contracts('$Host',hosts,defs,true)]
  const inContracts = new Set()
  function includeType(t) {
    t.args.forEach(includeType)
    const d = defs.get(t.name)
    if (!d || inContracts.has(t.name)) return
    inContracts.add(t.name)
    const children = d.fields?.map(f=>f.value) || d.constructors?.flatMap(c=>c.args) || d.args
    children.forEach(includeType)
  }
  for (const a of new Set([...adapters,...hosts])) for (const row of a.methods) {
    row.params.forEach(includeType)
    includeType(row.result)
  }
  const allTypes = data.flatMap(d => d.fields?.map(f => f.value) || d.constructors?.flatMap(c => c.args) || d.args)
  function uses(t,id) { return t.name === id || t.args.some(a => uses(a,id)) }
  for (const id of ['BadData','JsError','Timeout','Exit']) {
    if (data.some(d => d.id === id) || !(allTypes.some(t => uses(t,id)) ||
      sigs.some(d => uses(d.type,id) || d.fails.includes(id)) ||
      [...adapters,...hosts].some(a=>a.methods.some(m=>[...m.params,m.result].some(t=>uses(t,id)))))) continue
    const constructors = id === 'Exit' ? ['Completed','Failed','Cancelled','Crashed'] : [id]
    const def = { id,constructors:constructors.map(name => ({id:name,
      args:['JsError','BadData'].includes(name) ? [{name:'Text',args:[]}] : []})) }
    types.push(declaration(def,defs),declaration(def,defs,true))
  }
  const excluded = graph.hidden
  for (const d of data) if (!excluded.has(d.id) || inContracts.has(d.id)) {
    const publicType = declaration(d,defs)
    types.push(publicType.slice(7),declaration(d,defs,true))
    if (!excluded.has(d.id) && (exported.has(d.id) || !header && items.includes(d))) {
      const helper = exported.has(d.id) && !d.vars?.length
      if (helper) types.push(dataTools(d,defs))
      types.push((helper ? 'export' : 'export type')+' { '+d.id+' as '+(exported.get(d.id) || d.id)+' };')
    }
  }
  const service = id => graph.origins.get(id) || id
  const methods = [], signatures = []
  const runtimeType = 'import("./crk_runtime.js").'
  const union = names => names.map(q).join(' | ') || 'never'
  for (const d of items) {
    const name = exported.get(d.id)
    if (!name) continue
    if (d.kind === 'provider') {
      const needs = d.needs.map(service)
      js.push('const $provider_'+name+'=R.provider('+q(service(d.service))+','+q(needs)+',$bindings['+q(d.id)+'],__load,$hostKeys);',
        'export { $provider_'+name+' as '+name+' };')
      types.push('declare const $provider_'+name+': '+runtimeType+'Provider<'+q(service(d.service))+', '+union(needs)+', $Host>;',
        'export { $provider_'+name+' as '+name+' };')
    }
    if (['data','error'].includes(d.kind) && !excluded.has(d.id) && !d.vars?.length) {
      const type = d.kind === 'error' ? {name:'Errors',args:[{name:d.id,args:[]}]} : {name:d.id,args:[]}
      js.push('const [encode'+name+',decode'+name+',$data_'+name+']=R.codecs('+q(type)+',$types,'+q(name)+');',
        'export { encode'+name+',decode'+name+',$data_'+name+' as '+name+' };')
      types.push('export declare function encode'+name+'(value: $Input'+d.id+'): string;',
        'export declare function decode'+name+'(text: string): '+d.id+';')
    }
  }
  for (const d of sigs) {
    if (!functions.has(d.id) || !exported.has(d.id) || exclusion(d,excluded)) continue
    const params = d.type.args.slice(0,-1)
    const result = d.type.args.at(-1)
    const ret = d.fails.length ? { name:'Result', args:[result,{name:'Errors',args:d.fails.map(name => ({name,args:[]}))}] } : result
    const args = params.map((p,i) => 'arg'+i+': '+ts(p,true,defs)).join(', ')
    if (d.needs.length) {
      const name = exported.get(d.id)
      methods.push({name,params,result,fails:d.fails,needs:d.needs.map(service)})
      const output = d.fails.length ? ts(ret,false,defs) :
        '{ readonly tag: "Ok"; readonly args: readonly ['+ts(result,false,defs)+'] }'
      signatures.push(q(name)+'('+args+'): Promise<'+output+'>;')
      continue
    }
    types.push('declare function $export_'+d.id+'('+args+'): '+ts(ret,false,defs)+';',
      'export { $export_'+d.id+' as '+exported.get(d.id)+' };')
    js.push('const $export_'+d.id+'=R.wrapper(__crk,'+q(exported.get(d.id))+','+q(params)+','+q(result)+','+q(d.fails)+',$types);',
      'export { $export_'+d.id+' as '+exported.get(d.id)+' };')
  }
  if (methods.length) {
    js.push('export const start=R.application($entry,'+q(methods)+',$types,'+(options.maxFrames ?? 1000000)+',__load,$hostKeys);')
    const required = [...new Set(methods.flatMap(m => m.needs))]
    types.push('type $Supply<S extends string> = { [K in S as K extends `\${string}.\${infer N}` ? N : K]: '+runtimeType+'Provider<K, string> };',
      'export interface $Methods {',...signatures,'}',
      'type $Hosts<T> = $Host & '+runtimeType+'HostOf<T>;',
      'export declare function start<T extends $Supply<'+union(required)+'>>(supply: T & $Supply<'+runtimeType+'Dependencies<T>>, options?: $Options & {readonly host?: $Hosts<T>}): Promise<$Methods & {',
      'withHost(host: '+runtimeType+'HostSlice<$Hosts<T>>): $Methods;',
      'stop(): Promise<void>;','}>;')
  }
  return { js:js.join('\n')+'\n', types:types.join('\n')+'\n',
    entry:main && exported.has(main.id) && functions.has(main.id) && main.type.args.length === 1 ? main : null }
}

export function runtimeFiles() {
  const runtime = [read('scheduler.mjs'),read('values.mjs'),read('boundary.mjs'),read('application.mjs'),
    read('foreign.mjs'),read('../verify/inputs.mjs'),librarySource()].join('\n')
  return new Map([['crk_runtime.js',runtime],['crk_runtime.d.ts',read('runtime.d.ts')]])
}

export function build(file, options = {}) {
  if (extname(file) !== '.crk') throw new SyntaxError('expected a .crk source file')
  const source = options.readSource ? options.readSource(resolve(file)) : readFileSync(file,'utf8')
  const result = compile(source,file,options)
  const out = resolve(options.out || join(dirname(file),'out'))
  if (existsSync(join(out,'.crk-build.json')))
    throw new Error('managed project output, use crk build --project or choose a different --out')
  const files = new Map([...result.chunks.flatMap(c => [[c.name+'.js',c.js],[c.name+'.d.ts',c.types]]),...runtimeFiles()])
  mkdirSync(out,{ recursive:true })
  for (const [name,body] of files) writeFileSync(join(out,name),body)
  const owners = options.verify ? new Map(result.chunks.flatMap(c=>c.items.map(item=>[item,c.file]))) : undefined
  return { display:result.display, sources:result.sources, tree:result.tree, owners,sites:result.sites,path:join(out,result.name+'.js'), entry:result.entry }
}
