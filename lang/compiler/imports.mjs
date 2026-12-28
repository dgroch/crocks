import { textValue } from '../checker/source.mjs'
import { spawnSync } from 'node:child_process'
import { dirname, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

// Resolve package export maps in the declaring directory. An isolated Node
// process can also load ESM with top-level await during a synchronous build.
const inspect = `
import { writeFileSync } from 'node:fs'
const [specifier,names] = JSON.parse(process.argv[1])
const url = import.meta.resolve(specifier)
const mod = await import(url)
for (const name of names) {
  if (typeof mod[name] !== 'function' || !Object.hasOwn(mod,name))
    throw new Error('missing callable named export '+name)
}
writeFileSync(3,url)
`
export function describeAdapter(d,origin) {
  const specifier = textValue(d.path)
  const methods = d.methods.map(m => ({
    id:m.id,name:origin.get(m.id).split('.')[1],params:m.type.args.slice(0,-1),result:m.type.args.at(-1)
  }))
  if (specifier.startsWith('host:')) return {specifier,methods,host:specifier.slice(5)}
  if (!/^(?:\.\.?\/|(?:@[\w.-]+\/)?[\w-])/.test(specifier) || specifier.includes(':'))
    throw new SyntaxError('expected relative path or package import '+specifier)
  return {specifier,methods}
}
export function adapter(d,file,out,origin) {
  const descriptor = describeAdapter(d,origin)
  if (descriptor.host) return descriptor
  const {specifier,methods} = descriptor
  const names = methods.map(m=>m.name)
  const result = spawnSync(process.execPath,['--input-type=module','-e',inspect,JSON.stringify([specifier,names])],
    {cwd:dirname(resolve(file)),stdio:['ignore','ignore','pipe','pipe'],encoding:'utf8',timeout:15000})
  if (result.status !== 0) throw new SyntaxError('foreign '+specifier+' ('+names.join(', ')+'): '+
    (result.error?.message || result.stderr?.trim() || 'failed to load'))
  const url = result.output[3]
  const path = relative(out,fileURLToPath(url)).split(sep).map(encodeURIComponent).join('/')
  return {specifier,methods,path:'./'+path}
}
