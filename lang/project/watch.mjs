import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { project } from './project.mjs'
import { fingerprint } from '../verify/identity.mjs'

// Poll source bytes rather than trusting timestamp granularity or editor rename
// events. Discovery excludes generated output. Import paths are flat lookups.
function revision(target,paths) {
  try {
    const p = project(target,{paths})
    const files = new Set(p.files)
    if (p.manifest) files.add(p.manifest)
    for (const dir of p.paths) {
      if (dir === p.source) continue
      try {
        for (const f of readdirSync(dir,{withFileTypes:true}))
          if (f.isFile() && f.name.endsWith('.crk')) files.add(resolve(dir,f.name))
      } catch (e) { if (e.code !== 'ENOENT') throw e }
    }
    return fingerprint([...files].sort().map(f=>[f,readFileSync(f,'utf8')]))
  } catch (e) { return fingerprint('discovery',e.message) }
}

export async function watch(args,output,run,options = {}) {
  const input = [...args]
  const task = ['check','build','verify'].includes(input[0]) ? input.shift() : 'check'
  const json = input.includes('--json'), paths = []
  let target
  const usage = 'usage: crk watch [check|build|verify] [DIR] [--path DIR] [--source-map] [--cases N] [--json]'
  const invocation = [task]
  while (input.length) {
    const arg = input.shift()
    if (arg === '--json') continue
    if (arg === '--source-map' && task === 'build') { invocation.push(arg); continue }
    if (arg === '--path' && input.length) {
      const dir = input.shift()
      paths.push(dir)
      invocation.push('--path',dir)
    } else if (task === 'verify' && ['--cases','--draws','--seed','--timeout-ms','--shrinks'].includes(arg) && input.length) {
      invocation.push(arg,input.shift())
    } else if (arg === '--project' && input.length && !target) target = input.shift()
    else if (!arg.startsWith('-') && !target) target = arg
    else { output.error(usage); return 2 }
  }
  if (target?.endsWith('.crk')) { output.error(usage); return 2 }
  if (target) invocation.push('--project',target)
  if (task === 'verify') invocation.push('--changed')
  if (task === 'check') invocation.push('--suggest')
  if (json) invocation.push('--json')

  const controller = new AbortController()
  const signal = options.signal || controller.signal
  const close = ()=>controller.abort()
  if (!options.signal) {
    process.on('SIGINT',close)
    process.on('SIGTERM',close)
  }
  let before, status = 0, cycle = 0
  try {
    while (!signal.aborted) {
      const current = revision(target,paths)
      if (current !== before) {
        // Record what triggered this run before awaiting verification. A save
        // during the run therefore schedules one more pass on the latest state.
        before = current
        cycle++
        if (!json) output.log('Watching Crk sources · '+task+' '+cycle)
        const lines = []
        status = await run([...invocation],json ? {log:s=>lines.push(s),error:s=>output.error(s)} : output)
        if (json) output.log(JSON.stringify({cycle,...JSON.parse(lines[0])}))
      }
      if (!signal.aborted) await delay(options.interval ?? 300,null,{signal})
    }
  } catch (e) {
    if (e.name !== 'AbortError') { output.error(e.message); return 2 }
  } finally {
    process.off('SIGINT',close)
    process.off('SIGTERM',close)
  }
  return status
}
