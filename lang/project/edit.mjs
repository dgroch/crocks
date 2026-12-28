import { closeSync, fchmodSync, lstatSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { isUtf8 } from 'node:buffer'
import { dirname, resolve } from 'node:path'
import { sourceTree } from '../checker/parser.mjs'
import { revisionOf } from '../checker/diagnostics.mjs'
import { check } from '../checker/check.mjs'
import { fileSettings, findManifest, plan, project } from './project.mjs'

function reject(message,code = 'INVALID_EDIT') {
  const error = new Error(message)
  error.details = {code}
  throw error
}

function read(file) {
  const bytes = readFileSync(file)
  if (!isUtf8(bytes)) reject('expected UTF-8 source')
  return bytes.toString()
}

function address(tree,path) {
  if (!Array.isArray(path)) reject('expected an array of child indices')
  let node = tree
  for (const i of path) {
    if (!Number.isSafeInteger(i) || i < 0 || !node.children?.[i]) reject('unknown source path '+JSON.stringify(path))
    node = node.children[i]
  }
  return node
}

function replace(file,source,request) {
  const revision = revisionOf(source)
  if (Array.isArray(request?.diagnostics)) {
    if (request.diagnostics.length !== 1) reject('expected a single diagnostic with a suggested edit')
    request = request.diagnostics[0]
  }
  if (request?.file !== undefined && (typeof request.file !== 'string' || resolve(request.file) !== file))
    reject('the requested file does not match the diagnostic')
  if (typeof request?.revision !== 'string') reject('expected the source revision from crk context, parse or check')
  if (request.revision !== revision) reject('stale revision. Read the source again before editing','STALE_REVISION')
  if (request.edits && request.edit) reject('choose edit or edits')
  const edits = request.edits ?? [request.edit]
  if (!Array.isArray(edits) || !edits.length) reject('expected at least one edit')
  const bytes = Buffer.from(source)
  const boundary = n => Number.isSafeInteger(n) && n >= 0 && n <= bytes.length &&
    (n === bytes.length || (bytes[n] & 192) !== 128)
  let tree
  const ranges = edits.map(edit=>{
    if (typeof edit?.text !== 'string' || !edit.text.isWellFormed()) reject('expected valid Unicode replacement text')
    let {start,end,path,text} = edit
    if (path !== undefined) {
      const part = address(tree ??= sourceTree(source),path)
      if ((start !== undefined && start !== part.start) || (end !== undefined && end !== part.end) ||
          (edit.kind !== undefined && edit.kind !== part.kind)) reject('path disagrees with source span or kind')
      start = part.start
      end = part.end
    }
    if (!boundary(start) || !boundary(end) || end < start) reject('expected a half-open UTF-8 byte range in the file')
    return {path,start,end,before:bytes.subarray(start,end).toString(),text}
  }).sort((a,b)=>a.start-b.start)
  let cursor = 0, previous
  const chunks = []
  for (const {start,end,text} of ranges) {
    if (start < cursor || previous === start) reject('overlapping or ambiguous edits')
    chunks.push(bytes.subarray(cursor,start),Buffer.from(text))
    previous = start
    cursor = end
  }
  chunks.push(bytes.subarray(cursor))
  const changed = Buffer.concat(chunks).toString()
  if (tree) {
    const after = sourceTree(changed)
    if (after.diagnostic) throw Object.assign(new SyntaxError(after.diagnostic),{source:changed})
    let shift = 0
    for (const {path,start,end,text} of ranges) {
      const length = Buffer.byteLength(text)
      if (path !== undefined) {
        const node = address(after,path)
        if (node.start !== start+shift || node.end !== start+shift+length)
          reject('replacement must occupy exactly one node at the same path. Use byte edits for a larger change')
      }
      shift += length-(end-start)
    }
  }
  return {changed,revision,edits:ranges,nextRevision:revisionOf(changed)}
}

// Serialise competing Crk writers. The final comparison catches changes made
// while checking. A same-directory rename exposes only a complete new file.
function commit(file,original,changed,stat,dependencies) {
  const lock = file+'.crk-edit.lock'
  const temp = file+'.'+randomUUID()+'.tmp'
  let owned = false, staged = false
  try {
    const handle = openSync(lock,'wx',0o600)
    owned = true
    closeSync(handle)
    const fd = openSync(temp,'wx',0o600)
    staged = true
    try {
      writeFileSync(fd,changed)
      fchmodSync(fd,stat.mode & 0o777)
    } finally { closeSync(fd) }
    for (const [path,text] of dependencies)
      if (read(path) !== text) reject('project input changed while checking '+path,'STALE_REVISION')
    const current = lstatSync(file)
    if (!current.isFile() || current.ino !== stat.ino || current.dev !== stat.dev ||
        current.mode !== stat.mode || read(file) !== original)
      reject('file changed during edit','STALE_REVISION')
    renameSync(temp,file)
    staged = false
  } finally {
    if (staged) rmSync(temp,{force:true})
    if (owned) rmSync(lock,{force:true})
  }
}

function argsFor(args,editing) {
  const paths = []
  let file, target, patch, write = false
  while (args.length) {
    const arg = args.shift()
    if (['--project','--path','--patch'].includes(arg) && (!args.length || args[0].startsWith('--')))
      reject('missing value for '+arg)
    if (arg === '--project' && !target) target = args.shift()
    else if (arg === '--path') paths.push(resolve(args.shift()))
    else if (editing && arg === '--patch' && !patch) patch = args.shift()
    else if (editing && arg === '--write') write = true
    else if (!arg.startsWith('-') && !file && arg.endsWith('.crk')) file = resolve(arg)
    else reject('unexpected argument '+arg)
  }
  if (editing && !file) reject('usage: crk edit FILE [--patch REQUEST.json] [--project DIR] [--write]')
  return {file:file ?? resolve('Main.crk'),paths,target,patch,write}
}

async function readInput(path) {
  if (path !== undefined) return read(path)
  const chunks = []
  for await (const chunk of process.stdin) chunks.push(chunk)
  const input = Buffer.concat(chunks)
  if (!isUtf8(input)) reject('expected UTF-8 input')
  return input.toString()
}

export async function editCli([command,...args],output) {
  const editing = command === 'edit'
  let file, changed
  try {
    const options = argsFor(args,editing)
    file = options.file
    const {paths,target,patch,write} = options
    if (patch === undefined && process.stdin.isTTY) reject('supply '+(editing ? 'a JSON patch' : 'Crk source')+' on stdin')
    const input = await readInput(patch)
    if (!editing) {
      changed = input
      const report = check(input,{filename:file,paths:target ? project(target,{paths}).paths : fileSettings(file,paths).paths})
      output.log(JSON.stringify({file,revision:revisionOf(input),...report},null,2))
      return 0
    }
    const stat = lstatSync(file)
    if (!stat.isFile()) reject('expected a regular .crk file')
    const original = read(file)
    changed = original
    const candidate = replace(file,original,JSON.parse(input))
    changed = candidate.changed
    const deps = new Map()
    function snapshot(path) {
      if (resolve(path) === file) return changed
      if (!deps.has(path)) deps.set(path,read(path))
      return deps.get(path)
    }
    const manifest = target || findManifest(dirname(file))
    let checked
    if (manifest) {
      const p = project(manifest,{paths})
      if (p.manifest) snapshot(p.manifest)
      const data = plan(p,{readSource:snapshot})
      if (!data.modules.has(file)) reject('file is outside this project')
      checked = {modules:data.modules.size,root:p.root,revision:data.revision}
    } else {
      const {graph} = check(changed,{filename:file,paths,graph:true,readSource:snapshot})
      checked = {modules:graph.order.length}
    }
    if (write && changed !== original) commit(file,original,changed,stat,deps)
    const {revision,edits,nextRevision} = candidate
    if (output.json) output.log(JSON.stringify({file,revision,edits,nextRevision,checked,written:write && changed !== original}))
    else {
      output.log((write ? 'Applied' : 'Preview')+' · '+file+' · checked '+checked.modules+' module(s)')
      for (const e of edits) output.log('['+e.start+', '+e.end+')\n- '+e.before+'\n+ '+e.text)
      if (!write) output.log('No files changed. Review the replacement before repeating with --write.')
    }
    return 0
  } catch (e) {
    e.file ??= file
    if (file && e.file === file && changed !== undefined) e.source ??= changed
    output.error((e.file ? e.file+':' : '')+e.message,e)
    return e instanceof SyntaxError || e.details?.code === 'STALE_REVISION' ? 1 : 2
  }
}
