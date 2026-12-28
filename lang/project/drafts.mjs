import { readFileSync } from 'node:fs'
import { isUtf8 } from 'node:buffer'
import { isAbsolute, resolve } from 'node:path'
import { revisionOf } from '../checker/diagnostics.mjs'
import { project, plan, moduleCount } from './project.mjs'
import { applyEdits } from './patch.mjs'

const limit = 500000
const offset = {type:'integer',minimum:0}
const text = {type:'string',maxLength:limit}
const shape = (properties,...required)=>({type:'object',properties,required,additionalProperties:false})
const editSchema = {
  description:'Replace a unique literal match, a UTF-8 byte range or a syntax path with text.',
  oneOf:[
    shape({match:{...text,minLength:1},text},'match','text'),
    shape({start:offset,end:offset,text},'start','end','text'),
    shape({path:{type:'array',items:offset},start:offset,end:offset,kind:{type:'string'},text},'path','text')
  ]
}
const editKeys = new Set(editSchema.oneOf.flatMap(item=>Object.keys(item.properties)))
const file = {type:'string',minLength:1,maxLength:4096,description:'Project-relative .crk path.'}
const revision = {type:'string',pattern:'^[0-9a-f]{64}$',description:'Saved focus.revision.'}
const edits = {type:'array',minItems:1,maxItems:128,items:editSchema}

export const draftsSchema = {
  type:'array',minItems:1,maxItems:32,
  description:'Propose changes to existing files together. Use instead of file and source.',
  items:{...shape({file,source:text,revision,edits},'file'),
    oneOf:[{required:['source']},{required:['edits']}],if:{required:['edits']},then:{required:['revision']}}
}

function invalid(message,code='INVALID_DRAFT') {
  throw Object.assign(new Error(message),{details:{code}})
}

function validate(row,i) {
  const spec = draftsSchema.items
  if (!row || typeof row!=='object' || Array.isArray(row) ||
      Object.keys(row).some(k=>!Object.hasOwn(spec.properties,k)))
    invalid('expected file and either source or revision plus edits in draft '+(i+1))
  const patch = Object.hasOwn(row,'edits')
  if (patch===Object.hasOwn(row,'source')) invalid('choose source or edits in draft '+(i+1))
  for (const key of patch ? ['file'] : ['file','source']) {
    const value = row[key], {minLength=0,maxLength} = spec.properties[key]
    if (typeof value!=='string' || !value.isWellFormed() || value.length<minLength || value.length>maxLength)
      invalid('invalid '+key+' in draft '+(i+1))
  }
  if (Object.hasOwn(row,'revision') && (typeof row.revision!=='string' || !/^[0-9a-f]{64}$/.test(row.revision)))
    invalid('invalid revision in draft '+(i+1))
  if (!patch) return
  if (!row.revision) invalid('edits require the saved file revision in draft '+(i+1))
  if (!Array.isArray(row.edits) || row.edits.length<1 || row.edits.length>spec.properties.edits.maxItems)
    invalid('expected 1 to 128 edits in draft '+(i+1))
  let total = 0
  for (const edit of row.edits) {
    if (!edit || typeof edit!=='object' || Array.isArray(edit) ||
        Object.keys(edit).some(k=>!editKeys.has(k)) ||
        edit.match?.length>limit || edit.text?.length>limit)
      invalid('invalid edit in draft '+(i+1))
    if (typeof edit.text==='string') total += edit.text.length
    if (total>limit) invalid('replacement text exceeds draft limit in draft '+(i+1))
  }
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
    const saved = readSource(path,true)
    const revision = revisionOf(saved)
    if (row.revision && revision!==row.revision)
      invalid('stale revision for '+row.file+'. Read the source again.','STALE_REVISION')
    let source = row.source
    if (row.edits) {
      try {
        source = applyEdits(saved,row.edits).changed
      } catch (e) {
        if (e instanceof SyntaxError) e.file = path
        else e.message = row.file+' · '+e.message
        throw e
      }
      if (source.length>limit) invalid('edited source exceeds the draft size limit for '+row.file)
    }
    changes.push({file:row.file,revision,sourceRevision:revisionOf(source)})
    buffers.set(path,source)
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
      'Checked '+moduleCount(report.modules)+' with '+drafts.length+' draft'+(drafts.length===1?'':'s')+'. No files written.')
    return 0
  } catch (e) {
    output.error((e.file ? e.file+':' : '')+e.message,e)
    return e instanceof SyntaxError || e.details?.code==='STALE_REVISION' ? 1 : 2
  }
}
