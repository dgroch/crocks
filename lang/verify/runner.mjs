import { identities } from './identity.mjs'
import { mkdtempSync,rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join,resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'
import { build } from '../compiler/build.mjs'
import { plan } from './laws.mjs'
import { inputs,product,label,random,Unsupported } from './inputs.mjs'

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
function describe(value) {
  return JSON.parse(JSON.stringify(value,(_,v) => {
    if (typeof v === 'bigint') return v+'n'
    if (typeof v === 'function') return v.description || '<callback>'
    if (typeof v === 'number' && !Number.isFinite(v)) return String(v)
    return v
  }))
}
async function runCheck(job,index,context) {
  const { R,gen,config,revision,file,replay,witnesses } = context
  const base = { name:job.name, substitution:job.substitution,evidence:job.evidence, builtin:job.builtin, redundant:job.redundant,
    inputs:job.types?.map(label),generated:0,rejected:0,accepted:0 }
  const coverage = new Set()
  if (context.mutation) base.claims = []
  const end = (status,more) => ({ ...base,status,...more,coverage:context.mutation ? [...coverage] : undefined })
  if (job.warning) return end('Not covered',{reason:job.warning})
  if (job.witness) return witnesses.has(job.witness) ? end('Passed') : end('Incomplete',{reason:'requires a passing inequality claim'})
  const rows = product(job.types.map(t => gen.enumerate(t)))
  const budget = rows?.length ?? config.draws
  async function evaluate(row,seed,size) {
    const report = {seed,size,coverage,claim:0,console:[],unequal:[]}
    try {
      const accepted = await job.execute(row,report)
      return { ...report,accepted }
    } catch (e) {
      if (e instanceof R.FailedClaim || e instanceof R.Failure) return { ...report,accepted:true,
        reason:e instanceof R.Failure ? 'unexpected failure '+R.show(e.value) : e.message }
      throw e
    }
  }
  try {
    for (let draw = replay?.draw ?? 0;draw<budget;draw++) {
      if (replay && draw !== replay.draw) break
      const seed = (config.seed + Math.imul(draw+1,0x9e3779b9)) >>> 0
      const rng = random(seed)
      const size = job.evidence?.startsWith('Traversable(') ? Math.min(draw%33,3) : draw%33
      const row = rows ? rows[draw] : job.types.map(t => gen.generate(t,rng,size))
      base.generated++
      if (draw%64 === 0) context.progress({counts:{generated:base.generated,accepted:base.accepted,rejected:base.rejected}})
      const outcome = await evaluate(row,seed,size)
      if (!outcome.accepted) { base.rejected++; continue }
      base.accepted++
      if (base.claims) for (let i=0;i<outcome.claim;i++) {
        const count = base.claims[i] ??= {claim:i+1,passed:0,failed:0}
        if (outcome.reason && i+1 === outcome.claim) count.failed++
        else count.passed++
      }
      if (outcome.reason) {
        let best = row, trials = 0, observed = outcome
        const path = []
        while (trials < config.shrinks) {
          let changed = false, n = 0
          for (const candidate of gen.candidates(job.types,best)) {
            if (trials++ >= config.shrinks) break
            const result = await evaluate(candidate,seed,size)
            if (result.reason && result.claim === outcome.claim && result.accepted) {
              best = candidate
              observed = result
              path.push(n)
              changed = true
              break
            }
            n++
          }
          if (!changed) break
        }
        const failure = { draw,seed,size,claim:observed.claim,reason:observed.reason,probe:observed.probe,
          original:describe(row),smallest:describe(best),trials:Math.min(config.shrinks,trials),path }
        const fingerprint = digest(JSON.stringify(failure))
        if (replay && (fingerprint !== replay.fingerprint || JSON.stringify(replay.path) !== JSON.stringify(path))) throw new Error('replay counterexample mismatch')
        return end('Failed',{ ...failure,replay:token({version,file,revision,config,index,draw,path,fingerprint}) })
      }
      for (const type of outcome.unequal) witnesses.add(type.split('(')[0])
      if (!rows && base.accepted === config.cases) break
    }
    if (replay) throw new Error('replay no longer fails')
    if (!base.accepted || (!rows && base.accepted < config.cases))
      return end('Incomplete',{reason:base.accepted ? 'draw limit' : 'empty accepted domain'})
    return end(job.example ? 'Passed' : rows ? 'Exhaustive' : 'Sampled')
  } catch (e) {
    if (e instanceof Unsupported && e.message === 'hidden Foldable content') return end('Not covered',{reason:e.message})
    return end(e instanceof R.FrameLimit || e instanceof Unsupported ? 'Incomplete' : 'Crashed',{reason:e.message})
  }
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
    const {path,tree,sources,display,owners} = build(file,{out,verify:true,paths:config.paths,readSource})
    const revision = digest(JSON.stringify(sources))
    if (replay && revision !== replay.revision) throw new Error('source revision mismatch')
    const module = await import(pathToFileURL(path))
    if (config.integration) await module.__load()
    const data = tree.filter(x => x.kind === 'data' || x.kind === 'error')
    const bundle = {...module,tree,data}
    const gen = inputs(bundle,config)
    const jobs = plan(bundle,config,gen)
    if (replay && !jobs[replay.index]) throw new Error('missing replay check')
    const context = { progress,mutation:options.mutation, R:module.runtime,gen,config,file,revision,replay,witnesses:new Set() }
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
