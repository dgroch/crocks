import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const directory = new URL('../examples/reference/',import.meta.url)
const prelude = fileURLToPath(new URL('prelude.crk',import.meta.url))
const standard = fileURLToPath(new URL('../stdlib/',import.meta.url))

// The single source for discovery, completion and hover is ordinary Crk.
// Each comment starts one independent example, including any helper declarations.
function load() {
  const entries = new Map()
  for (const file of readdirSync(directory).sort()) {
    const owner = file.match(/^([A-Z]\w*)Examples\.crk$/)?.[1]
    if (!owner) continue
    const text = readFileSync(new URL(file,directory),'utf8').replaceAll('\r\n','\n')
    const [header,...examples] = text.split(/^# /m)
    const imports = header.split('\n').slice(1).join('\n').trim()
    for (const example of examples) {
      const [summary,...lines] = example.trim().split('\n')
      const code = lines.join('\n')
      const name = code.match(/^test "([\w.]+)" do$/m)?.[1]
      if (!name?.startsWith(owner+'.') || entries.has(name) || !summary)
        throw new Error('invalid or duplicate library example in '+file+': '+name)
      entries.set(name,{summary,source:(imports ? imports+'\n\n' : '')+code+'\n'})
    }
  }
  return entries
}

let entries
export function exampleFor(name,file) {
  if (!file || !name) return
  const owner = name.split('.')[0]
  const expected = owner==='Prelude' ? prelude : resolve(standard,owner+'.crk')
  if (resolve(file)!==expected) return
  entries ??= load()
  return entries.get(name)
}

export function exampleNames() {
  entries ??= load()
  return [...entries.keys()]
}

export function signature({name,type,given,needs,fails}) {
  const clause = (key,xs)=>xs.length ? ' '+key+' '+xs.join(', ') : ''
  return name+' : '+type+clause('given',given)+clause('needs',needs)+clause('fails',fails)
}

export { findEntries } from './keywords.mjs'
