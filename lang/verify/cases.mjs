// Shared by local verification and the offline playground. Hosts supply
// progress reporting and, when supported, validation and replay tokens.
import { product,label,random,Unsupported } from './inputs.mjs'

function describe(value) {
  return JSON.parse(JSON.stringify(value,(_,v) => {
    if (typeof v === 'bigint') return v+'n'
    if (typeof v === 'function') return v.description || '<callback>'
    if (typeof v === 'number' && !Number.isFinite(v)) return String(v)
    return v
  }))
}
// A diagnostic must not walk an unbounded tree, expose function source or
// invoke a user Show method. The runtime's structural printer also knows
// whether a field called tag, pair or units is part of an ordinary record.
function preview(R,value) {
  const stack = [value]
  const prefix = text=>text.slice(0,256).replace(/[\uD800-\uDBFF]$/u,'')
  let budget = 256
  while (stack.length) {
    const v = stack.pop()
    if (--budget<0) return '<large value>'
    if (typeof v==='function') return '<contains a function>'
    if (typeof v==='string') {
      if (v.length>256) return v===value ? R.show(prefix(v))+'…' : '<large value>'
      budget -= v.length
    }
    if (v && typeof v==='object') {
      if (Array.isArray(v) && v.length>budget) return '<large value>'
      const children = Object.values(v)
      if (children.length>budget) return '<large value>'
      stack.push(...children)
    }
  }
  const rendered = R.show(value)
  return rendered.length>256 ? prefix(rendered)+'…' : rendered
}

export async function runCheck(job,index,context) {
  const { R,gen,config,replay,witnesses } = context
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
      if (e instanceof R.FailedClaim || e instanceof R.Failure) return { ...report,accepted:true,asserted:e instanceof R.FailedClaim,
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
        // Keep presentation fields outside the replay fingerprint. Only the
        // final shrunk observation belongs in the diagnostic.
        const detail = {}
        if (observed.asserted && job.sites) detail.location = job.sites[observed.claim-1]
        if (context.preview && observed.comparison) {
          const {operator,left,right} = observed.comparison
          detail.comparison = {operator,left:preview(R,left),right:preview(R,right)}
        }
        return end('Failed',{ ...failure,...detail,replay:context.replayToken?.(index,failure) })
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
