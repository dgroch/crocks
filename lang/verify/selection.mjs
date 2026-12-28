import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { isolated } from './watch.mjs'
import { fingerprint } from './identity.mjs'

const format = 'crk-selection-1'
const positive = new Set(['Passed','Sampled','Exhaustive'])

// This index stores job identities, never check results. Unselected checks
// contribute no success counts and no cached evidence to the returned report.
function baseline(path) {
  try {
    const {data,digest} = JSON.parse(readFileSync(path,'utf8'))
    if (data?.format === format && Array.isArray(data.keys) && digest === fingerprint(data)) return data
  } catch { /* A missing or incomplete index means select everything. */ }
}

export async function changed(file,config) {
  const dir = join(dirname(file),'.crk-cache')
  const path = join(dir,fingerprint(file)+'.selection.json')
  const reason = config.fresh ? '--fresh' : process.env.CI ? 'CI' : config.integration ? 'integration' :
    config.mutation || config.replay ? 'explicit execution' : existsSync(join(dir,'quarantined')) ? 'quarantined' : null
  const prior = !reason && baseline(path)
  const report = await isolated(file,{...config,selection:{reason,prior:prior?.keys || []}})
  const {selection,selectionKeys} = report
  delete report.selectionKeys
  if (!selection || !selectionKeys) return report
  if (prior) {
    selection.baseline = prior.revision
    selection.updatedAt = prior.updatedAt
  }
  if (!report.ok) return report
  const keys = [...selection.skipped.map(s=>s.key)]
  for (const [i,c] of report.checks.entries()) if (positive.has(c.status)) keys.push(selectionKeys[i])
  if (!selection.executed && prior?.revision === report.revision) return report
  const data = {format,keys,revision:report.revision,updatedAt:new Date().toISOString()}
  const temp = path+'.'+randomUUID()
  try {
    mkdirSync(dir,{recursive:true,mode:0o700})
    writeFileSync(temp,JSON.stringify({data,digest:fingerprint(data)}),{flag:'wx',mode:0o600})
    renameSync(temp,path)
  } catch (e) {
    selection.warning = 'could not save local selection: '+e.message
    try { rmSync(temp,{force:true}) } catch { /* best effort */ }
  }
  return report
}
