import { resolve } from 'node:path'
import { audited } from './cache.mjs'
import { decode } from './runner.mjs'
import { mutate } from './mutate.mjs'

const flags = {'--cases':'cases','--draws':'draws','--shrinks':'shrinks','--seed':'seed',
  '--max-frames':'maxFrames','--timeout-ms':'timeout'}

function print(report,output) {
  if (report.cache) output.log('Local cache '+report.cache.mode+' ('+report.cache.hits+' independently confirmed)')
  const counts = {}
  for (const c of report.checks) {
    counts[c.status] = (counts[c.status] || 0)+1
    if (c.builtin && ['Sampled','Passed','Exhaustive'].includes(c.status)) continue
    const n = c.generated ? ' ('+c.accepted+' accepted, '+c.rejected+' rejected)' : ''
    output.log(c.status+'  '+c.name+n)
    if (c.reason) output.log('  '+c.reason)
    if (c.replay) {
      output.log('  Claim '+c.claim+' with '+JSON.stringify(c.smallest))
      output.log('  crk replay '+c.replay)
    }
  }
  output.log(Object.entries(counts).map(([k,v]) => v+' '+k).join(', ') || 'No checks selected')
}

export async function verificationCli([command,...argv],output = console) {
  try {
    let file, json = false
    const config = {}
    while (argv.length) {
      const arg = argv.shift()
      if (arg === '--path' && argv.length) (config.paths ??= []).push(resolve(argv.shift()))
      else if (arg === '--json') json = true
      else if (arg === '--integration') config.integration = true
      else if (arg === '--fresh') config.fresh = true
      else if (arg === '--all') continue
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
    const report = await (command === 'mutate' ? mutate : audited)(file,config)
    if (json) output.log(JSON.stringify(report,null,2))
    else print(report,output)
    return report.ok ? 0 : 1
  } catch (e) { output.error(e.message); return 2 }
}
