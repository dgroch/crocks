import { learn, projectText, libraryText } from './learn.mjs'
import { fileSettings } from '../project/project.mjs'
import { query } from './queries.mjs'
import { readFileSync, statSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { check, checkPrelude } from './check.mjs'
import { format } from './format.mjs'
import { sourceTree, printSource } from './parser.mjs'
import { printChecked } from './print.mjs'

const queries = ['why','show','search','hole','explore','library','context']
const commands = new Set([...queries,'parse','check','format','roundtrip','prelude'])

export function main(argv, output = console) {
  if (['learn','examples'].includes(argv[0])) return learn(argv,output)
  const command = commands.has(argv[0]) ? argv[0] : 'check'
  let library = false, explicit, maxBytes
  const files = [], paths = []
  const args = commands.has(argv[0]) ? argv.slice(1) : [...argv]
  while (args.length) {
    const arg = args.shift()
    if (command === 'context' && arg === '--max-bytes') maxBytes = Number(args.shift())
    else if (queries.includes(command) && arg === '--library') library = true
    else if (queries.includes(command) && arg === '--project' && args.length) explicit = args.shift()
    else if (arg !== '--path') files.push(arg)
    else if (args.length) paths.push(args.shift())
    else { output.error('expected directory after --path'); return 2 }
  }
  if (queries.includes(command)) {
    const entry = command === 'context' && !explicit && !library && files.length === 1 &&
      (files[0].endsWith('.crk') || files[0].endsWith('crk.json') || statSync(files[0],{throwIfNoEntry:false})?.isDirectory())
    const target = command === 'explore' || entry ? undefined : files.shift()
    const file = explicit || files[0]
    if ((command === 'library' && (file || paths.length)) || (!target && !['library','explore','context'].includes(command)) || files.length > (explicit ? 0 : 1) || (library && file)) {
      output.error('usage: crk '+command+(command === 'explore' ? '' : ' TARGET')+' [FILE | DIR]')
      return 2
    }
    try {
      const result = query(command,target,file,paths,{library,maxBytes})
      if (command === 'context' && !output.json) output.log(result.content.trimEnd())
      else if (command === 'library' && !output.json) output.log(libraryText(result))
      else output.log(command === 'explore' && !output.json ? projectText(result) : JSON.stringify(result,null,2))
      return 0
    } catch (e) { output.error((e.file ? e.file+':' : '')+e.message,e); return 1 }
  }
  if (command === 'prelude' && !files.length) {
    output.log(JSON.stringify(checkPrelude(),null,2))
    return 0
  }
  if (!files.length || command === 'prelude') {
    output.error('Usage: node lang/checker/cli.mjs [parse|check|format|roundtrip] file.crk ...  or  prelude')
    return 2
  }
  let status = 0
  for (const file of files) {
    try {
      const source = readFileSync(file, 'utf8')
      if (command === 'format') {
        output.log(format(source).replace(/\n$/,''))
        continue
      }
      if (command === 'parse' || command === 'roundtrip') {
        const tree = sourceTree(source)
        if (tree.diagnostic) throw new SyntaxError(tree.diagnostic)
        if (printSource(tree) !== source) throw new Error('lossless source round trip failed')
        if (command === 'parse') {
          output.log(JSON.stringify({ file, tree },null,2))
          continue
        }
      }
      const settings = fileSettings(file,paths)
      const report = check(source,{filename:file,paths:settings.paths,tree:command === 'roundtrip'})
      if (command === 'roundtrip') {
        const printed = printChecked(report.tree)
        const again = check(printed,{filename:file,paths:settings.paths,tree:true})
        if (!isDeepStrictEqual(again.tree,report.tree)) throw new Error('checked tree round trip failed')
        output.log(printed.replace(/\n$/,''))
      } else output.log(JSON.stringify({ file, ...report }, null, 2))
    } catch (err) {
      if (!(err instanceof SyntaxError || err.code)) throw err
      output.error((err.file || file) + ':' + err.message,err)
      status = 1
    }
  }
  return status
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2))
}
