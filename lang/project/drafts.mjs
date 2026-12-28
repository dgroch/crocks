import { readFileSync } from 'node:fs'
import { isUtf8 } from 'node:buffer'
import { isAbsolute, resolve } from 'node:path'
import { revisionOf } from '../checker/diagnostics.mjs'
import { project, plan } from './project.mjs'

export const draftsSchema = {
  type:'array',minItems:1,maxItems:32,
  description:'Check complete drafts of existing project sources together. Use instead of file and source.',
  items:{type:'object',required:['file','source'],additionalProperties:false,properties:{
    file:{type:'string',minLength:1,maxLength:4096,description:'Project-relative path of a discovered .crk file.'},
    source:{type:'string',maxLength:500000,description:'Complete proposed Crk source.'},
    revision:{type:'string',pattern:'^[0-9a-f]{64}$',description:'Optional SHA-256 of the saved file before the change.'}
  }}
}

function invalid(message,code='INVALID_DRAFT') {
  throw Object.assign(new Error(message),{details:{code}})
}

function validate(row,i) {
  const spec = draftsSchema.items
  if (!row || typeof row!=='object' || Array.isArray(row) ||
      Object.keys(row).some(k=>!Object.hasOwn(spec.properties,k)))
    invalid('expected file, source and optional revision in draft '+(i+1))
  for (const key of spec.required) {
    const value = row[key], {minLength=0,maxLength} = spec.properties[key]
    if (typeof value!=='string' || !value.isWellFormed() || value.length<minLength || value.length>maxLength)
      invalid('invalid '+key+' in draft '+(i+1))
  }
  if (Object.hasOwn(row,'revision') && (typeof row.revision!=='string' || !/^[0-9a-f]{64}$/.test(row.revision)))
    invalid('invalid revision in draft '+(i+1))
}

// Compose the entire change before discovering imports. This preserves
// disconnected entries and leaves neither draft files nor an intermediate
// project state on disk. The caller supplies any access checks on reads.
export function planDrafts(p,drafts,{readSource,holes=false,buffers=new Map()}={}) {
  if (drafts!==undefined && (!Array.isArray(drafts) || drafts.length<1 || drafts.length>draftsSchema.maxItems))
    invalid('expected 1 to 32 drafts')
  const selected = new Map()
  for (const [i,row] of (drafts || []).entries()) {
    validate(row,i)
    const file = resolve(p.root,row.file)
    if (isAbsolute(row.file) || !p.files.includes(file))
      invalid('file must identify a discovered project source relative to the selected root')
    if (selected.has(file)) invalid('duplicate draft for '+row.file)
    selected.set(file,row)
  }
  const changes = []
  for (const [path,row] of selected) {
    const revision = revisionOf(readSource(path,true))
    if (row.revision && revision!==row.revision)
      invalid('stale revision for '+row.file+'. Read the source again.','STALE_REVISION')
    changes.push({file:row.file,revision,sourceRevision:revisionOf(row.source)})
    buffers.set(path,row.source)
  }
  function snapshot(file) {
    if (!buffers.has(file)) buffers.set(file,readSource(file,false))
    return buffers.get(file)
  }
  try {
    const planned = plan(p,{readSource:snapshot,holes})
    return {...planned,drafts:changes}
  } catch (e) {
    if (e.file && buffers.has(e.file)) e.source = buffers.get(e.file)
    throw e
  }
}

function utf8(bytes) {
  if (!isUtf8(bytes)) invalid('expected UTF-8 source')
  return bytes.toString()
}
async function request(input) {
  let text
  if (input==='-') {
    if (process.stdin.isTTY) invalid('supply JSON drafts on stdin or pass a filename')
    const chunks = []
    for await (const chunk of process.stdin) chunks.push(chunk)
    text = utf8(Buffer.concat(chunks))
  } else text = utf8(readFileSync(input))
  let data
  try { data = JSON.parse(text) } catch { invalid('expected JSON containing a drafts array') }
  if (!data || typeof data!=='object' || !Object.hasOwn(data,'drafts') || Object.keys(data).length!==1)
    invalid('expected an object containing only drafts')
  return data.drafts
}

export async function draftCli(args,output) {
  const paths = []
  let input, target
  try {
    while (args.length) {
      const a = args.shift()
      if (a==='--drafts' && !input && args.length && !args[0].startsWith('--')) input = args.shift()
      else if (a==='--path' && args.length) paths.push(resolve(args.shift()))
      else if (a==='--project' && !target && args.length) target = args.shift()
      else if (!a.startsWith('-') && !target && !a.endsWith('.crk')) target = a
      else invalid('usage: crk check [DIR] --drafts FILE | -')
    }
    if (!input) invalid('supply a JSON file or - after --drafts')
    const drafts = await request(input)
    const result = planDrafts(project(target,{paths}),drafts,{readSource:file=>utf8(readFileSync(file))})
    const report = {revision:result.revision,modules:result.modules.size,entries:result.roots.length,drafts:result.drafts}
    output.log(output.json ? JSON.stringify(report) :
      'Checked '+report.modules+' modules with '+drafts.length+' draft'+(drafts.length===1?'':'s')+'. No files written.')
    return 0
  } catch (e) {
    output.error((e.file ? e.file+':' : '')+e.message,e)
    return e instanceof SyntaxError || e.details?.code==='STALE_REVISION' ? 1 : 2
  }
}
