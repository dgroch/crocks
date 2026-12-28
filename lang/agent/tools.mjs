// Read-only MCP tools call the same static APIs as crk. No argv construction,
// adapter loading, subprocesses, source writes, cache writes or verification.
import { readFileSync, realpathSync, statSync } from 'node:fs'
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { diagnostic, revisionOf } from '../checker/diagnostics.mjs'
import { find } from '../checker/find.mjs'
import { learn, libraryText, projectText } from '../checker/learn.mjs'
import { standardDirectory } from '../checker/modules.mjs'
import { query } from '../checker/queries.mjs'
import { interopReport, interopText } from '../compiler/interop.mjs'
import { findManifest, project } from '../project/project.mjs'
import { draftsSchema, planDrafts } from '../project/drafts.mjs'

const str = (description,maxLength = 512)=>({type:'string',minLength:1,maxLength,description})
const bounded = (description,minimum,maximum)=>({type:'integer',minimum,maximum,description})
const name = str('Qualified name, for example Shopping.total.')
const library = {type:'boolean',description:'Look in the bundled library instead of the project.'}
const buffer = {
  drafts:draftsSchema,
  file:str('Project-relative .crk source to replace in memory. Use only together with source.',4096),
  source:{type:'string',maxLength:500000,description:'Complete unsaved replacement for file. Never written to disk.'}
}
function tool(id,description,properties,required = []) {
  return {name:'crk_'+id,description,
    inputSchema:{type:'object',properties,required,additionalProperties:false},
    annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false}}
}

export const tools = [
  tool('learn','Learn Crk syntax, effects, workflows, or a numbered runnable sample. Omit topic for the short guide.',
    {topic:str('Guide topic such as syntax, effects, testing or javascript, a sample number such as 3, commands for the index or help build for command options.')}),
  tool('examples','Find numbered runnable samples by topic or source spelling.',{term:str('Search text.')}),
  tool('library','List included modules or their public APIs.',{module:str('Module such as Text, Dict or Prelude.')}),
  tool('find','Find a bundled operation by name or task and get its signature, explanation and runnable Crk test.',
    {term:str('Words such as round money, split by whitespace or Json.get.'),
      offset:bounded('Index of the first match.',0,1000000),limit:bounded('Page size, default 5.',1,50)},['term']),
  tool('explore','Map project modules, imports, services, public functions and declared checks.',{...buffer}),
  tool('context','Get source, signatures, types, uses, callers and static checks within a UTF-8 byte budget.',
    {name,library,maxBytes:bounded('Content budget, default 8192.',256,32768),...buffer}),
  tool('search','Search Crk signatures by type, labels, constraints, services and failures.',
    {...buffer,type:str('For example Text -> List(Text) or Text -> Unit needs Console.',2048),library,
      offset:bounded('Index of the first match.',0,1000000),limit:bounded('Page size, default 15.',1,50)},['type']),
  tool('hole','Infer a typed hole, see local values and find in-scope expressions.',
    {name:str('Hole name with or without the question mark.'),...buffer},['name']),
  tool('why','Explain the static dependencies of a test or declaration.',{name,...buffer},['name']),
  tool('check','Check the complete project or a proposed change with its callers. Diagnostics include byte spans and possible fixes.',buffer),
  tool('interop','Show the JavaScript-facing API, callbacks and reasons for exclusions. Never loads adapters.',
    {...buffer,module:str('Limit to one module.')})
]

function validate(tool,args) {
  if (!args || Array.isArray(args) || typeof args !== 'object') throw new Error('expected an argument object')
  const {properties,required} = tool.inputSchema
  for (const key of required) if (!Object.hasOwn(args,key)) throw new Error('missing '+key)
  for (const [key,value] of Object.entries(args)) {
    if (key === '_meta' && typeof value === 'object') continue
    if (!Object.hasOwn(properties,key)) throw new Error('unexpected argument '+key)
    const p = properties[key]
    if (p===draftsSchema) continue // planDrafts validates the nested schema.
    const valid = p.type === 'string' ? typeof value === 'string' && value.isWellFormed() &&
      value.length >= (p.minLength || 0) && value.length <= p.maxLength :
      p.type === 'boolean' ? typeof value === 'boolean' :
      Number.isSafeInteger(value) && value >= p.minimum && value <= p.maximum
    if (!valid) throw new Error('invalid '+key+'. '+p.description)
  }
  if ((args.file === undefined) !== (args.source === undefined)) throw new Error('provide file and source together')
  if (args.file && args.drafts!==undefined) throw new Error('choose drafts or file and source')
  if ((args.file || args.drafts!==undefined) && args.library) throw new Error('unsaved buffers apply to the selected project only')
}

function inside(dir,file) {
  const path = relative(dir,file)
  return !isAbsolute(path) && path !== '..' && !path.startsWith('..'+sep)
}

export function rootDirectory(dir) {
  const path = dir || findManifest()
  if (!path) throw new Error('start crk mcp inside a project or supply its directory')
  const candidate = resolve(path)
  if (statSync(candidate).isDirectory()) return realpathSync(candidate)
  if (basename(candidate) !== 'crk.json') throw new Error('expected a project directory or crk.json')
  return realpathSync(dirname(candidate))
}

function checked(root,command,args,buffers) {
  const standard = realpathSync(standardDirectory)
  function permit(path) {
    const physical = realpathSync(path)
    if (!inside(root,physical) && !inside(standard,physical)) throw new Error('path outside the selected Crk project')
    return physical
  }
  const p = project(root,{permit})
  const drafts = args.file ? [{file:args.file,source:args.source}] : args.drafts
  function readSource(path,drafted) {
    const actual = permit(path)
    if (drafted && (!inside(root,path) || !inside(root,actual))) throw new Error('draft outside the selected Crk project')
    if (!path.endsWith('.crk') || !actual.endsWith('.crk')) throw new Error('expected a Crk source')
    return readFileSync(actual,'utf8')
  }
  return planDrafts(p,drafts,{readSource,buffers,holes:!['check','interop'].includes(command)})
}

function execute(root,command,args,buffers) {
  if (command === 'learn' || command === 'examples') {
    const term = args.topic || args.term
    let result
    learn(term ? [command,term] : [command],{json:true,log:s=>{result = JSON.parse(s)},error:s=>{throw new Error(s)}})
    return result
  }
  if (command === 'find') return find(args.term,args)
  const installed = command === 'library' || args.library
  const planned = installed ? undefined : checked(root,command,args,buffers)
  if (command === 'check') return {revision:planned.revision,modules:planned.modules.size,entries:planned.roots.length,
    sourceRevision:args.file ? revisionOf(args.source) : undefined,drafts:args.drafts ? planned.drafts : undefined,diagnostics:[]}
  if (command === 'interop') {
    const result = interopReport(planned.checked.map(c=>c.graph),planned.revision)
    if (args.module) result.modules = result.modules.filter(m=>m.name === args.module)
    if (!result.modules.length) throw new Error('unknown module. Try crk_explore')
    return {revision:result.revision,content:interopText(result)}
  }
  const result = query(command,args.name ?? args.module ?? args.type,installed ? undefined : root,[],
    {planned,library:installed,maxBytes:args.maxBytes})
  const {revision,counts} = result
  if (command === 'explore') return {revision,counts,content:projectText(result)}
  if (command === 'library') return {revision,counts,content:libraryText(result)}
  if (command === 'search') {
    const offset = args.offset ?? 0
    return {revision,total:result.matches.length,offset,matches:result.matches.slice(offset,offset+(args.limit ?? 15))}
  }
  return result
}

export function invoke(root,id,args = {}) {
  const buffers = new Map()
  const spec = tools.find(t=>t.name === id)
  if (!spec) return {ok:false,error:'unknown tool'}
  try {
    validate(spec,args)
    const result = execute(root,id.slice(4),args,buffers)
    return {ok:true,...result}
  } catch (error) {
    if (!(error instanceof SyntaxError) && !error.node && !error.file)
      return {ok:false,error:error.message,code:error.details?.code}
    // Only report the inspected snapshot. Never reopen a diagnostic path.
    const issue = diagnostic((error.file ? error.file+':' : '')+error.message,error.file,'check',1,
      {...error,source:buffers.get(error.file) ?? error.source ?? ''})
    return {ok:false,diagnostics:[issue]}
  }
}
