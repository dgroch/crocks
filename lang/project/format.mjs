import { lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { checkedFormat } from '../checker/format.mjs'
import { project } from './project.mjs'

export function formatProject(args,output) {
  const write = args.includes('--write'), check = args.includes('--check')
  const paths = args.filter(arg=>!['--write','--check','--project'].includes(arg))
  if (write === check || paths.length > 1 || paths[0]?.startsWith('-') || args.includes('--project') && !paths.length) {
    output.error('usage: crk format [FILE | DIR] --check | --write')
    return 2
  }
  const staged = []
  let active
  try {
    const [target] = paths
    const files = target?.endsWith('.crk') ? [resolve(target)] : project(target).files
    const changes = []
    for (const file of files) {
      active = file
      const stat = lstatSync(file)
      if (!stat.isFile()) throw new Error('expected a regular .crk file')
      const source = readFileSync(file,'utf8')
      const formatted = checkedFormat(source)
      if (source !== formatted) changes.push({file,source,formatted,mode:stat.mode})
    }
    if (write) {
      for (const {file,mode,formatted} of changes) {
        active = file
        const temp = file+'.'+randomUUID()+'.tmp'
        writeFileSync(temp,formatted,{flag:'wx',mode})
        staged.push(temp)
      }
      for (const {file,source} of changes) {
        active = file
        if (readFileSync(file,'utf8') !== source) throw new Error('file changed during formatting')
      }
      for (const [i,{file}] of changes.entries()) {
        active = file
        renameSync(staged[i],file)
      }
    }
    const changed = changes.map(c=>c.file)
    if (output.json) output.log(JSON.stringify({mode:write ? 'write' : 'check',files:files.length,changed}))
    else {
      for (const file of changed) output.log((write ? 'Formatted ' : 'Would format ')+file)
      output.log(changed.length+' of '+files.length+' files '+(write ? 'formatted' : 'need formatting'))
    }
    return write || !changes.length ? 0 : 1
  } catch (e) {
    if (active) e.file = active
    output.error((active || 'crk')+':'+e.message,e)
    return 2
  } finally {
    for (const path of staged) rmSync(path,{force:true})
  }
}
