import { errorTags } from './boundary.mjs'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { check } from '../checker/check.mjs'
import { emitDefinitions, librarySource } from './emit.mjs'

const read = name => readFileSync(new URL(name,import.meta.url),'utf8')
const q = JSON.stringify
const primitives = { Int:'bigint', Float:'number', Text:'string', Bool:'boolean', Unit:'null',
  Decimal:'{ readonly units: bigint }', Duration:'bigint' }

function ts(t, input, defs) {
  if (input && t.name === 'Int') return 'bigint | number'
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
const entryTypes = `import type { Options } from "./crk_runtime.js";
export declare const __crk: {
  run(name: string, args?: readonly unknown[], options?: Options): unknown;
  runReal(name: string, args?: readonly unknown[], options?: Options): Promise<unknown>;
  show(value: unknown): string;
};`

export function compile(source, filename = 'Main.crk', options = {}) {
  if (options.maxFrames !== undefined && (!Number.isSafeInteger(options.maxFrames) || options.maxFrames < 1))
    throw new RangeError('invalid --max-frames')
  const { tree,graph } = check(source,{...options,filename,tree:true,graph:true})
  if (tree.some(d => d.kind === 'foreign')) throw new SyntaxError('foreign imports require build step 9')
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
    const imports = [...m.imports.values()].map(i => chunks.get(i.dep))
    const deps = new Set(imports.flatMap(c => [...c.deps,c]))
    const name = m === graph.root ? basename(filename,extname(filename)) : m.name
    if (name === 'crk_runtime' || [...deps].some(c => c.name === name)) throw new SyntaxError('reserved output name '+name)
    const scope = [...deps].flatMap(c => c.items).concat(items)
    chunks.set(m,{name,items,deps,...emitModule(m,scope,items,imports,options,graph)})
  }
  return { ...chunks.get(graph.root),tree,chunks:[...chunks.values()],
    sources:graph.order.map(m => [m.name,m.text]),display:graph.display }
}

function emitModule(m,tree,items,imports,options,graph) {
  const header = m.header
  const exported = new Map((header ? header.entries : [{id:'main'}]).map(e => [m.key(e.id),e.id]))
  const sigs = items.filter(d => d.kind === 'sig')
  const functions = new Set(items.filter(d => d.kind === 'eq' && d.params).map(d => d.id))
  const main = sigs.find(d => d.id === m.key('main'))
  const data = tree.filter(d => ['data','error'].includes(d.kind))
  const aliases = [...functions].map(id => [graph.origins.get(id).split('.')[1],id])
  const js = ['import * as R from "./crk_runtime.js";',
    ...imports.map((dep,i) => 'import { __install as $dep'+i+' } from "./'+dep.name+'.js";'),
    'export function __install($g,$providers,checks,seen){',
    'if(seen.has(__install))return;seen.add(__install);',
    ...imports.map((_,i) => '$dep'+i+'($g,$providers,checks,seen);'),
    emitDefinitions(items,false,options.verify,tree),
    '}',
    'const $g=Object.create(R.library(R)), checks=[];',
    '__install($g,Object.create(null),checks,new Set());',
    ...(options.verify ? ['export {checks,$g as definitions,R as runtime};'] : []),
    'const $entry=Object.create(null);',
    ...aliases.map(([name,id]) => '$entry['+q(name)+']=$g['+q(id)+'];'),
    'export const __crk=R.program($entry,'+q(aliases.map(([name]) => name))+','+(options.maxFrames ?? 1000000)+');',
    'const $types='+q(data)+';']
  const defs = new Map(data.map(d => [d.id,d]))
  const types = [entryTypes]
  const allTypes = data.flatMap(d => d.fields?.map(f => f.value) || d.constructors?.flatMap(c => c.args) || d.args)
  function uses(t,id) { return t.name === id || t.args.some(a => uses(a,id)) }
  for (const id of ['BadData','JsError','Timeout','Exit']) {
    if (data.some(d => d.id === id) || !(allTypes.some(t => uses(t,id)) ||
      sigs.some(d => uses(d.type,id) || d.fails.includes(id)))) continue
    const constructors = id === 'Exit' ? ['Completed','Failed','Cancelled','Crashed'] : [id]
    const def = { id,constructors:constructors.map(name => ({id:name,
      args:['JsError','BadData'].includes(name) ? [{name:'Text',args:[]}] : []})) }
    types.push(declaration(def,defs),declaration(def,defs,true))
  }
  const excluded = new Set(data.filter(d => d.opaque).map(d => d.id))
  for (const mod of graph.order) if (mod.header) {
    for (const d of mod.items) if (d.kind === 'data' && !mod.header.entries.some(e => mod.key(e.id) === d.id && e.expose))
      excluded.add(d.id)
  }
  const hidden = t => t.name === 'Fn' || excluded.has(t.name) || t.args.some(hidden)
  // Propagate barriers through records and recursive sums before exposing any wrapper.
  let previous
  do {
    previous = excluded.size
    for (const d of data) {
      const fields = d.fields?.map(f => f.value) || d.constructors?.flatMap(c => c.args) || d.args
      if (fields.some(hidden)) excluded.add(d.id)
    }
  } while (previous !== excluded.size)
  const supported = t => !hidden(t) && !/^[a-z]/.test(t.name) && t.args.every(supported)
  for (const d of data) if (!excluded.has(d.id)) {
    const publicType = declaration(d,defs)
    types.push(publicType.slice(7),declaration(d,defs,true))
    if (exported.has(d.id) || !header && items.includes(d))
      types.push('export type { '+d.id+' as '+(exported.get(d.id) || d.id)+' };')
  }
  for (const d of sigs) {
    if (!functions.has(d.id) || !exported.has(d.id) || d.needs.length || !d.type.args.every(supported)) continue
    const params = d.type.args.slice(0,-1)
    const result = d.type.args.at(-1)
    const ret = d.fails.length ? { name:'Result', args:[result,{name:'Errors',args:d.fails.map(name => ({name,args:[]}))}] } : result
    const args = params.map((p,i) => 'arg'+i+': '+ts(p,true,defs)).join(', ')
    types.push('declare function $export_'+d.id+'('+args+'): '+ts(ret,false,defs)+';',
      'export { $export_'+d.id+' as '+exported.get(d.id)+' };')
    js.push('const $export_'+d.id+'=R.wrapper(__crk,'+q(exported.get(d.id))+','+q(params)+','+q(result)+','+q(d.fails)+',$types);',
      'export { $export_'+d.id+' as '+exported.get(d.id)+' };')
  }
  return { js:js.join('\n')+'\n', types:types.join('\n')+'\n',
    entry:main && exported.has(main.id) && functions.has(main.id) && main.type.args.length === 1 ? main : null }
}

export function build(file, options = {}) {
  if (extname(file) !== '.crk') throw new SyntaxError('expected a .crk source file')
  const source = readFileSync(file,'utf8')
  const result = compile(source,file,options)
  const out = resolve(options.out || join(dirname(file),'out'))
  const runtime = [read('scheduler.mjs'),read('values.mjs'),read('boundary.mjs'),librarySource()].join('\n')
  const files = new Map([...result.chunks.flatMap(c => [[c.name+'.js',c.js],[c.name+'.d.ts',c.types]]),
    ['crk_runtime.js',runtime],['crk_runtime.d.ts',read('runtime.d.ts')]])
  mkdirSync(out,{ recursive:true })
  for (const [name,body] of files) writeFileSync(join(out,name),body)
  return { display:result.display, sources:result.sources, tree:result.tree, path:join(out,result.name+'.js'), entry:result.entry }
}
