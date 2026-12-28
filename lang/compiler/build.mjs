import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { check } from '../checker/check.mjs'
import { emitDefinitions, librarySource } from './emit.mjs'

const read = name => readFileSync(new URL(name,import.meta.url),'utf8')
const q = JSON.stringify
const primitives = { Int:'bigint', Float:'number', Text:'string', Bool:'boolean', Unit:'null',
  Decimal:'{ readonly units: bigint }', Duration:'bigint' }

function ts(t, input = false) {
  if (input && t.name === 'Int') return 'bigint | number'
  if (Object.hasOwn(primitives,t.name)) return primitives[t.name]
  const args = t.args.map(a => ts(a,input))
  const tagged = (tag,fields) => '{ readonly tag: '+q(tag)+'; readonly args: readonly ['+fields.join(', ')+'] }'
  if (t.name === 'List') return 'ReadonlyArray<'+args[0]+'>'
  if (t.name === 'Pair') return 'readonly ['+args.join(', ')+']'
  if (t.name === 'Maybe') return tagged('Some',args)+' | '+tagged('None',[])
  if (t.name === 'Result') return tagged('Ok',[args[0]])+' | '+tagged('Err',[args[1]])
  if (t.name === 'Errors') return args.join(' | ')
  return (input && /^[A-Z]/.test(t.name) ? '$Input'+t.name : t.name)+(args.length ? '<'+args.join(', ')+'>' : '')
}
function declaration(d,input = false) {
  const vars = d.vars?.length ? '<'+d.vars.join(', ')+'>' : ''
  const body = d.fields ? '{ '+d.fields.map(f => 'readonly '+q(f.id)+': '+ts(f.value,input)).join('; ')+' }' :
    (d.constructors || [d]).map(c => '{ readonly tag: '+q(c.id)+'; readonly args: readonly ['+
      c.args.map(a => ts(a,input)).join(', ')+'] }').join(' | ')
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
  const { tree } = check(source,{tree:true,runnable:options.runnable})
  const header = tree.find(d => d.kind === 'module')
  const name = basename(filename,extname(filename))
  if (header && header.id !== name) throw new SyntaxError('module name must match file stem '+name)
  if (name === 'crk_runtime') throw new SyntaxError('reserved output name crk_runtime')
  if (tree.some(d => d.kind === 'foreign')) throw new SyntaxError('foreign imports require build step 9')
  const exported = new Set(header ? header.entries.map(e => e.id) : ['main'])
  const sigs = tree.filter(d => d.kind === 'sig')
  const functions = new Set(tree.filter(d => d.kind === 'eq' && d.params).map(d => d.id))
  const main = sigs.find(d => d.id === 'main')
  const data = tree.filter(d => ['data','error'].includes(d.kind))
  const js = ['import * as R from "./crk_runtime.js";',
    'const $p=R.library(R), $g=Object.create($p), $providers=Object.create(null);',
    emitDefinitions(tree,false,options.verify),
    'export const __crk=R.program($g,'+q([...functions])+','+(options.maxFrames ?? 1000000)+');',
    'const $types='+q(data)+';']
  const types = [entryTypes]
  const allTypes = data.flatMap(d => d.fields?.map(f => f.value) || d.constructors?.flatMap(c => c.args) || d.args)
  function uses(t,id) { return t.name === id || t.args.some(a => uses(a,id)) }
  for (const id of ['BadData','JsError','Timeout','Exit']) {
    if (data.some(d => d.id === id) || !(allTypes.some(t => uses(t,id)) ||
      sigs.some(d => uses(d.type,id) || d.fails.includes(id)))) continue
    const constructors = id === 'Exit' ? ['Completed','Failed','Cancelled','Crashed'] : [id]
    const def = { id,constructors:constructors.map(name => ({id:name,
      args:['JsError','BadData'].includes(name) ? [{name:'Text',args:[]}] : []})) }
    types.push(declaration(def),declaration(def,true))
  }
  const excluded = new Set(data.filter(d => d.opaque).map(d => d.id))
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
    const publicType = declaration(d)
    types.push(exported.has(d.id) || !header ? publicType : publicType.slice(7),declaration(d,true))
  }
  for (const d of sigs) {
    if (!functions.has(d.id) || !exported.has(d.id) || d.needs.length || !d.type.args.every(supported)) continue
    const params = d.type.args.slice(0,-1)
    const result = d.type.args.at(-1)
    const ret = d.fails.length ? { name:'Result', args:[result,{name:'Errors',args:d.fails.map(name => ({name,args:[]}))}] } : result
    const args = params.map((p,i) => 'arg'+i+': '+ts(p,true)).join(', ')
    types.push('declare function $export_'+d.id+'('+args+'): '+ts(ret)+';',
      'export { $export_'+d.id+' as '+d.id+' };')
    js.push('const $export_'+d.id+'=R.wrapper(__crk,'+q(d.id)+','+q(params)+','+q(result)+','+q(d.fails)+',$types);',
      'export { $export_'+d.id+' as '+d.id+' };')
  }
  return { name, tree, js:js.join('\n')+'\n', types:types.join('\n')+'\n',
    entry:main && exported.has('main') && functions.has('main') && main.type.args.length === 1 ? main : null }
}

export function build(file, options = {}) {
  if (extname(file) !== '.crk') throw new SyntaxError('expected a .crk source file')
  const source = readFileSync(file,'utf8')
  const result = compile(source,file,options)
  const out = resolve(options.out || join(dirname(file),'out'))
  const runtime = [read('scheduler.mjs'),read('values.mjs'),read('boundary.mjs'),librarySource()].join('\n')
  const files = new Map([[result.name+'.js',result.js],[result.name+'.d.ts',result.types],
    ['crk_runtime.js',runtime],['crk_runtime.d.ts',read('runtime.d.ts')]])
  mkdirSync(out,{ recursive:true })
  for (const [name,body] of files) writeFileSync(join(out,name),body)
  return { tree:result.tree, path:join(out,result.name+'.js'), entry:result.entry }
}
