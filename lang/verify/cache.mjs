import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { isolated } from './watch.mjs'
import { fingerprint } from './identity.mjs'

const positive = new Set(['Passed','Exhaustive','Sampled'])

// Validation mode always executes independently in a new worker. No cached
// result is supplied to that worker, even for a previously passing suite.
export async function audited(file,config = {}) {
  if (config.fresh || config.integration || config.replay || config.mutation || process.env.CI)
    return isolated(file,config)
  const report = await isolated(file,{...config,audit:true})
  const keys = report.auditKeys
  delete report.auditKeys
  if (!keys) return report
  const dir = join(dirname(file),'.crk-cache')
  const path = join(dir,fingerprint(file)+'.json')
  const cache = report.cache = {mode:'audit',hits:0,stored:0}
  const quarantine = join(dir,'quarantined')
  if (existsSync(quarantine)) { cache.mode = 'quarantined'; return report }
  try {
    mkdirSync(dir,{recursive:true,mode:0o700})
    let previous = {}
    if (existsSync(path)) {
      try { previous = JSON.parse(readFileSync(path,'utf8')) }
      catch { previous = null }
    }
    const next = {}
    for (const [i,c] of report.checks.entries()) {
      const key = keys[i], old = previous?.[key]
      if (!previous || old && (!positive.has(c.status) || fingerprint(old.check || null) !== fingerprint(c))) {
        report.ok = false
        cache.mode = 'mismatch'
        report.checks.push({name:'cache audit',status:'Failed',reason:'cache mismatch for '+c.name+'; quarantined, run --fresh'})
        writeFileSync(quarantine,key,{flag:'wx',mode:0o600})
        return report
      }
      if (!positive.has(c.status)) continue
      if (old) {
        cache.hits++
        report.checks[i] = {...old.check,provenance:{key,revision:old.revision,verifiedAt:old.verifiedAt,audited:true}}
      }
      next[key] = old || {check:c,revision:report.revision,verifiedAt:new Date().toISOString()}
    }
    if (report.ok) {
      const tmp = path+'.'+randomUUID()
      writeFileSync(tmp,JSON.stringify(next),{flag:'wx',mode:0o600})
      renameSync(tmp,path)
      cache.stored = Object.keys(next).length
    }
  } catch (e) {
    if (cache.mode === 'mismatch') throw e
    cache.mode = 'unavailable'
    cache.reason = e.message
  }
  return report
}
