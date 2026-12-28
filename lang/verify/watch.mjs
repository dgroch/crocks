import { mkdtempSync,rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'

// The host owns the timeout: language cancellation cannot interrupt a busy loop.
export function isolated(file,config) {
  return new Promise((resolve,reject) => {
    const out = mkdtempSync(join(tmpdir(),'crk-watch-'))
    const worker = new Worker(new URL('worker.mjs',import.meta.url),{
      workerData:{file,config,out},execArgv:[],resourceLimits:{maxOldGenerationSizeMb:256}
    })
    let active = 'load', timer, finished = false
    const checks = []
    let counts = {}
    function stop(result,error) {
      if (finished) return
      finished = true
      clearTimeout(timer)
      worker.terminate().then(() => {
        rmSync(out,{recursive:true,force:true})
        if (error) reject(error)
        else resolve(result)
      }).catch(reject)
    }
    function aborted(status,reason) {
      const {snapshot,selection,...settings} = config
      stop({ok:false,file,config:settings,checks:[...checks,{name:active,status,reason,...counts}]})
    }
    function arm() {
      clearTimeout(timer)
      timer = setTimeout(() => aborted('Timed out','host watchdog expired'),config.timeout ?? 30000)
    }
    arm()
    worker.on('message',m => {
      if (m.name !== undefined) { active = m.name; counts = {}; arm() }
      if (m.counts) counts = m.counts
      if (m.result) checks.push(m.result)
      if (m.error) stop(null,new Error(m.error))
      if (m.report) stop(m.report)
    })
    worker.on('error',e => aborted('Crashed',e.message))
    worker.on('exit',code => { if (!finished) aborted('Crashed','worker exit '+code) })
  })
}
