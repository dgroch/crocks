import { resolve } from 'node:path'
import { fileSettings } from '../project/project.mjs'
import { changed } from './selection.mjs'
import { audited } from './cache.mjs'
import { decode } from './runner.mjs'
import { mutate } from './mutate.mjs'

const flags = {'--cases':'cases','--draws':'draws','--shrinks':'shrinks','--seed':'seed',
  '--max-frames':'maxFrames','--timeout-ms':'timeout'}

function print(report,output) {
  if (report.selection) {
    const {mode,reason,total,executed,skipped,warning,reusedPlan} = report.selection
    output.log('Local selection · '+mode+(reusedPlan ? ' (unchanged plan)' : '')+(reason ? ' ('+reason+')' : '')+' · ran '+executed+' of '+total+
      ', '+skipped.length+' unchanged checks skipped')
    if (warning) output.log(warning)
  }
  if (report.cache) output.log('Local cache '+report.cache.mode+' ('+report.cache.hits+' independently confirmed)')
  const counts = {}
  for (const c of report.checks) {
    counts[c.status] = (counts[c.status] || 0)+1
    if (c.builtin && ['Sampled','Passed','Exhaustive'].includes(c.status)) continue
    const n = c.generated ? ' ('+c.accepted+' accepted, '+c.rejected+' rejected)' : ''
    output.log(c.status+'  '+c.name+n)
    if (c.location) {
      const {file,line,column} = c.location
      output.log('  '+file+':'+line+':'+column)
    }
    if (c.reason) output.log('  '+c.reason)
    if (c.comparison) {
      const {operator,left,right} = c.comparison
      output.log('  Left  '+left)
      output.log('  '+operator)
      output.log('  Right '+right)
    }
    if (c.replay) {
      output.log('  Claim '+c.claim+(c.smallest.length ? ' with '+JSON.stringify(c.smallest) : ''))
      output.log('  crk replay '+c.replay)
    }
  }
  output.log(Object.entries(counts).map(([k,v]) => v+' '+k).join(', ') || 'No checks selected')
}

export async function verificationCli([command,...argv],output = console,internal = {}) {
  try {
    let file, json = false, select = false, all = false
    const config = {...internal}
    while (argv.length) {
      const arg = argv.shift()
      if (arg === '--path' && argv.length) (config.paths ??= []).push(resolve(argv.shift()))
      else if (arg === '--json') json = true
      else if (arg === '--integration') config.integration = true
      else if (arg === '--fresh') config.fresh = true
      else if (arg === '--changed') select = true
      else if (arg === '--all') all = true
      else if (Object.hasOwn(flags,arg)) {
        const value = Number(argv.shift())
        if (!Number.isSafeInteger(value) || value < (['--shrinks','--seed'].includes(arg) ? 0 : 1))
          throw new Error('invalid '+arg)
        config[flags[arg]] = value
      } else if (command === 'replay' && !config.replay) {
        config.replay = arg
        file = decode(arg).file
      } else if (!file && !arg.startsWith('-')) file = resolve(arg)
      else throw new Error('unexpected argument '+arg)
    }
    if (!file) throw new Error('expected '+(command === 'replay' ? 'a replay token' : 'a .crk file'))
    if (select && (command !== 'verify' || all || config.integration))
      throw new Error('use --changed only with ordinary verify, separately from --all and --integration')
    if (!config.replay && !config.snapshot) config.paths = fileSettings(file,config.paths).paths
    const report = await (select ? changed : command === 'mutate' ? mutate : audited)(file,config)
    if (json) output.log(JSON.stringify(report,null,2))
    else print(report,output)
    return report.ok ? 0 : 1
  } catch (e) { output.error(e.message); return 2 }
}
