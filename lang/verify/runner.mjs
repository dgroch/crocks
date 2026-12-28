import { identities } from './identity.mjs'
import { mkdtempSync,rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join,resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'
import { build } from '../compiler/build.mjs'
import { plan } from './laws.mjs'
import { inputs } from './inputs.mjs'
import { runCheck } from './cases.mjs'

export const defaults = {paths:[],seed:1,cases:1000,draws:10000,shrinks:500,maxFrames:1000000,integration:false}
const version = 'crk-verify-2'
const blocking = new Set(['Failed','Incomplete','Crashed','Timed out'])
const digest = text => createHash('sha256').update(text).digest('hex')
const token = data => Buffer.from(JSON.stringify(data)).toString('base64url')
export function decode(token) {
  const info = JSON.parse(Buffer.from(token,'base64url').toString())
  if (info.version !== version || !Array.isArray(info.path)) throw new Error('replay version mismatch')
  return info
}
function settings(options) {
  return Object.fromEntries(Object.keys(defaults).map(k => [k,options[k] ?? defaults[k]]))
}

export function reportInfo(file,revision,options) {
  const config = settings(options)
  return {file,revision,version,config,sizePolicy:'draw modulo 33, capped at 3 for Traversable',
    schedule:config.integration ? 'FIFO, real clock' : 'FIFO, simulated clock'}
}

export async function verify(file,options = {},progress = () => {},directory) {
  file = resolve(file)
  const replay = options.replay && decode(options.replay)
  const config = settings(replay?.config || options)
  const out = directory || mkdtempSync(join(tmpdir(),'crk-verify-'))
  try {
    const sourcesByFile = options.snapshot && new Map(options.snapshot)
    const readSource = sourcesByFile && (path=>{
      if (!sourcesByFile.has(path)) throw new Error('import changed during verification: '+path)
      return sourcesByFile.get(path)
    })
    const {path,tree,sources,display,owners,sites} = build(file,{out,verify:true,paths:config.paths,readSource})
    const revision = digest(JSON.stringify(sources))
    if (replay && revision !== replay.revision) throw new Error('source revision mismatch')
    const module = await import(pathToFileURL(path))
    if (config.integration) await module.__load()
    const data = tree.filter(x => x.kind === 'data' || x.kind === 'error')
    const bundle = {...module,tree,data,sites}
    const gen = inputs(bundle,config)
    const jobs = plan(bundle,config,gen)
    if (replay && !jobs[replay.index]) throw new Error('missing replay check')
    function replayToken(index,failure) {
      const {draw,path} = failure
      const fingerprint = digest(JSON.stringify(failure))
      if (replay && (fingerprint !== replay.fingerprint || JSON.stringify(replay.path) !== JSON.stringify(path)))
        throw new Error('replay counterexample mismatch')
      return token({version,file,revision,config,index,draw,path,fingerprint})
    }
    const context = { progress,mutation:options.mutation, R:module.runtime,gen,config,replay,replayToken,witnesses:new Set(),
      preview:!config.integration && !data.some(d=>d.opaque) }
    const audit = options.audit && !tree.some(d=>d.kind === 'foreign' || d.opaque) &&
      !config.integration && !replay && !options.mutation
    const auditKeys = audit ? jobs.map(identities(tree,config,options.timeout,version)) : undefined
    // Selection is a local edit loop only. Keep witnesses and the earlier
    // checks providing them together. Never reuse a verdict or renumber jobs.
    let selection,selectionKeys,keys,prior
    if (options.selection) {
      const reason = options.selection.reason ||
        // A host group loads no JS. Ordinary tests cannot require Js (§8).
        (tree.some(d=>d.kind === 'foreign' && !d.adapter?.host) ? 'foreign modules' :
          tree.some(d=>d.opaque) ? 'opaque types' : jobs.some(j=>j.witness) ? 'shared inequality witnesses' : null)
      selection = {mode:reason ? 'full' : options.selection.prior.length ? 'changed' : 'initial',
        reason,total:jobs.length,executed:0,skipped:[]}
      if (!reason) {
        keys = jobs.map(identities(tree,config,options.timeout,version,true))
        prior = new Set(options.selection.prior)
        selectionKeys = []
      }
    }
    const checks = []
    for (const [i,job] of jobs.entries()) {
      if (replay && i !== replay.index || options.mutation === true && job.builtin) continue
      if (config.integration && options.integrationFiles && !options.integrationFiles.includes(owners.get(job.declaration))) continue
      job.name = display(job.name)
      if (prior && !job.warning && prior.has(keys[i])) {
        selection.skipped.push({index:i,name:job.name,key:keys[i]})
        continue
      }
      if (selection) selection.executed++
      if (keys) selectionKeys.push({index:i,name:job.name,key:keys[i]})
      progress({name:job.name})
      const result = await runCheck(job,i,context)
      if (result.coverage) result.coverage = result.coverage.map(id => {
        const origin = display(id)
        return origin.startsWith(sources.at(-1)[0]+'.') ? origin.split('.')[1] : origin
      })
      progress({result})
      checks.push(result)
    }
    return {auditKeys,selection,selectionKeys,...reportInfo(file,revision,config),
      checks,ok:(checks.length>0 || !!selection?.skipped.length) && !checks.some(c => blocking.has(c.status)) }
  } finally { if (!directory) rmSync(out,{recursive:true,force:true}) }
}
