import { fingerprint } from '../verify/identity.mjs'
import { query } from './queries.mjs'
import { exampleFor, findEntries, signature } from './reference.mjs'

export function reference() {
  const api = query('library')
  const entries = api.modules.flatMap(m=>m.exports.map(f=>{
    const example = exampleFor(f.name,f.location.file)
    if (!example) throw new Error('missing library example for '+f.name)
    return {name:f.name,signature:signature(f),...example}
  }))
  return {revision:fingerprint(api.revision,entries),entries}
}

export function find(term,{limit=5,offset=0}={}) {
  if (!term?.trim() || term.length>512) throw new Error('supply 1 to 512 characters for crk find')
  if (!Number.isSafeInteger(limit) || limit<1 || limit>50) throw new Error('expected --limit between 1 and 50')
  if (!Number.isSafeInteger(offset) || offset<0) throw new Error('expected nonnegative --offset')
  const {revision,entries} = reference()
  const hits = findEntries(entries,term)
  return {term,revision,total:hits.length,offset,matches:hits.slice(offset,offset+limit)}
}

export function findCli(args,output) {
  const words = [], options = {}
  let source = false
  try {
    while (args.length) {
      const arg = args.shift()
      if (arg==='--source') source = true
      else if (['--limit','--offset'].includes(arg)) options[arg.slice(2)] = Number(args.shift())
      else if (arg.startsWith('-')) throw new Error('unknown option '+arg)
      else words.push(arg)
    }
    const term = words.join(' ')
    if (!term || (source && (output.json || Object.keys(options).length)))
      throw new Error('usage: crk find WORDS [--limit N] [--offset N] [--json] or crk find Module.name --source')
    const result = find(term,options)
    if (source) {
      const match = result.matches.find(m=>m.name.toLowerCase()===term.toLowerCase())
      if (!match) { output.error('use the exact qualified name, such as crk find Text.words --source'); return 1 }
      output.log(match.source.trimEnd())
    } else if (output.json) output.log(JSON.stringify(result))
    else if (!result.matches.length) output.log('No matching entries on this page. Try crk library or fewer words.')
    else {
      const lines = result.matches.map(m=>m.signature+'\n'+m.summary+'\n\n'+m.source.trimEnd())
      const next = result.offset+result.matches.length
      if (next<result.total) lines.push('More matches · repeat with --offset '+next)
      output.log(lines.join('\n\n'))
    }
    return 0
  } catch (e) { output.error(e.message); return 2 }
}
