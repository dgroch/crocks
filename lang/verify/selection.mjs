import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { isolated } from './watch.mjs'
import { fingerprint, toolchain } from './identity.mjs'
import { reportInfo } from './runner.mjs'

const format = 'crk-selection-2'
const positive = new Set(['Passed','Sampled','Exhaustive'])

// This index stores job identities, never check results. Unselected checks
// contribute no success counts and no cached evidence to the returned report.
function baseline(path) {
  try {
    const {data,digest} = JSON.parse(readFileSync(path,'utf8'))
    if (data?.format === format && Array.isArray(data.jobs) && data.jobs.length &&
        data.jobs.every((row,i)=>Number.isSafeInteger(row?.index) && row.index >= i &&
          typeof row.name === 'string' && typeof row.key === 'string') && digest === fingerprint(data)) return data
  } catch { /* A missing or incomplete index means select everything. */ }
}

export async function changed(file,config) {
  const dir = join(dirname(file),'.crk-cache')
  const path = join(dir,fingerprint(file)+'.selection.json')
  const reason = config.fresh ? '--fresh' : process.env.CI ? 'CI' : config.integration ? 'integration' :
    config.mutation || config.replay ? 'explicit execution' : existsSync(join(dir,'quarantined')) ? 'quarantined' : null
  const prior = reason ? undefined : baseline(path)
  // Only projects provide the current, fully checked source snapshot. An exact
  // plan covers every job in order, including imported and generated checks.
  // Any difference goes through the ordinary worker and per-job identities.
  const snapshot = !reason && config.snapshot ? fingerprint(format,file,config,toolchain()) : undefined
  if (snapshot && snapshot === prior?.snapshot && prior.jobs.every((row,i)=>row.index === i)) {
    return {...reportInfo(file,prior.revision,config),ok:true,checks:[],
      selection:{mode:'changed',reason:null,total:prior.jobs.length,executed:0,skipped:prior.jobs,
        baseline:prior.revision,updatedAt:prior.updatedAt,reusedPlan:true}}
  }
  const report = await isolated(file,{...config,selection:{reason,prior:prior?.jobs.map(row=>row.key) || []}})
  const {selection,selectionKeys} = report
  delete report.selectionKeys
  if (!selection || !selectionKeys) return report
  if (prior) {
    selection.baseline = prior.revision
    selection.updatedAt = prior.updatedAt
  }
  if (!report.ok) return report
  const jobs = [...selection.skipped]
  for (const [i,c] of report.checks.entries()) if (positive.has(c.status)) jobs.push(selectionKeys[i])
  jobs.sort((a,b)=>a.index-b.index)
  // A warning must be produced again. Never shortcut an incomplete plan.
  const complete = jobs.length === selection.total ? snapshot : undefined
  if (!selection.executed && prior?.revision === report.revision && prior?.snapshot === complete) return report
  const data = {format,jobs,snapshot:complete,revision:report.revision,updatedAt:new Date().toISOString()}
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
