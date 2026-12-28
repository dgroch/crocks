import { query } from './queries.mjs'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { check, checkPrelude } from './check.mjs'
import { format } from './format.mjs'
import { sourceTree, printSource } from './parser.mjs'
import { printChecked } from './print.mjs'

const queries = ['why','show','search','hole']
const commands = new Set([...queries,'parse','check','format','roundtrip','prelude'])

export function main(argv, output = console) {
  const command = commands.has(argv[0]) ? argv[0] : 'check'
  const files = [], paths = []
  const args = commands.has(argv[0]) ? argv.slice(1) : [...argv]
  while (args.length) {
    const arg = args.shift()
    if (arg !== '--path') files.push(arg)
    else if (args.length) paths.push(args.shift())
    else { output.error('expected directory after --path'); return 2 }
  }
  if (queries.includes(command)) {
    if (files.length !== 2) { output.error('usage: crk '+command+' TARGET FILE'); return 2 }
    try { output.log(JSON.stringify(query(command,...files,paths),null,2)); return 0 }
    catch (e) { output.error(e.message); return 1 }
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
      const report = check(source,{filename:file,paths,tree:command === 'roundtrip'})
      if (command === 'roundtrip') {
        const printed = printChecked(report.tree)
        const again = check(printed,{filename:file,paths,tree:true})
        if (!isDeepStrictEqual(again.tree,report.tree)) throw new Error('checked tree round trip failed')
        output.log(printed.replace(/\n$/,''))
      } else output.log(JSON.stringify({ file, ...report }, null, 2))
    } catch (err) {
      if (!(err instanceof SyntaxError || err.code)) throw err
      output.error(file + ':' + err.message)
      status = 1
    }
  }
  return status
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2))
}
