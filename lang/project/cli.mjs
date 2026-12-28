import { statSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { main as frontend } from '../checker/cli.mjs'
import { project, init, plan, summary } from './project.mjs'
import { buildProject } from './build.mjs'
import { doctor } from './doctor.mjs'

const commands = new Set(['build','check','roundtrip','run','verify'])
const valueFlags = new Set(['--project','--template','--out','--path','--max-frames','--cases','--draws','--shrinks','--seed','--timeout-ms'])
const verification = new Set(['--changed','--all','--fresh','--integration','--cases','--draws','--shrinks','--seed','--timeout-ms'])

function parseArgs([command,...args]) {
  const options = {paths:[]}, forwarded = [], positional = []
  let target
  while (args.length) {
    const arg = args.shift()
    const needsValue = valueFlags.has(arg)
    if (needsValue && (!args.length || args[0].startsWith('--'))) throw new Error('missing value for '+arg)
    if (arg === '--project' && !target) target = args.shift()
    else if (arg === '--template' && command === 'init') options.template = args.shift()
    else if (arg === '--agent' && command === 'init') options.agent = true
    else if (arg === '--check' && command === 'build') options.check = true
    else if (arg === '--source-map' && command === 'build') options.sourceMap = true
    else if (arg === '--path') options.paths.push(resolve(args.shift()))
    else if (arg === '--out' && ['build','run'].includes(command)) options.out = resolve(args.shift())
    else if (arg === '--max-frames' && ['build','run','verify'].includes(command)) {
      const n = Number(args.shift())
      if (!Number.isSafeInteger(n) || n < 1) throw new Error('expected positive --max-frames')
      options.maxFrames = n
      forwarded.push(arg,String(n))
    } else if (command === 'verify' && verification.has(arg)) {
      forwarded.push(arg)
      if (needsValue) forwarded.push(args.shift())
    } else if (!arg.startsWith('-')) positional.push(arg)
    else throw new Error('unexpected argument '+arg)
  }
  if (positional.length > 1 || (target && positional.length)) throw new Error('expected one project')
  return {target:target || positional[0],options,forwarded}
}

// Preserve the existing explicit file commands including multi-file checks.
export function isProject([command,...args]) {
  if (command === 'init' || command === 'doctor') return true
  if (!commands.has(command)) return false
  let entry
  while (args.length) {
    const arg = args.shift()
    if (arg === '--project') return true
    if (valueFlags.has(arg)) args.shift()
    else if (!arg.startsWith('-')) entry ??= arg
  }
  return !entry || basename(entry) === 'crk.json' || !!statSync(entry,{throwIfNoEntry:false})?.isDirectory()
}

export async function projectCli(argv,output,execute) {
  const [command] = argv
  const json = output.json || argv.includes('--json')
  try {
    const {target,options,forwarded} = parseArgs(argv.filter(a=>a!=='--json'))
    if (command === 'doctor') return doctor(target,options,output)
    if (command === 'init') {
      const created = init(target,options)
      output.log(json ? JSON.stringify(created) : 'Created '+created.manifest+'\nIn '+created.root+' run\n  '+created.commands.join('\n  '))
      return 0
    }
    if (command === 'build') {
      const result = buildProject(target,options)
      if (options.check) {
        const {current,pending} = result
        if (json) output.log(JSON.stringify(result))
        else if (current) output.log('Generated output is current · '+result.out)
        else {
          output.log('Stale output · '+result.out)
          for (const name of pending.write) output.log('  would write '+name)
          for (const name of pending.remove) output.log('  would remove '+name)
          if (pending.inventory) output.log('  would update .crk-build.json')
        }
        return current ? 0 : 1
      }
      output.log(json ? JSON.stringify(result) : 'Built '+result.modules.length+' modules in '+result.out+
        ' ('+result.written.length+' written, '+result.unchanged.length+' unchanged, '+result.removed.length+' removed)')
      return 0
    }
    const p = project(target,options)
    const paths = p.paths.flatMap(dir=>['--path',dir])
    if (command === 'run') {
      if (!p.main) throw new Error('set main in crk.json or run an explicit file')
      return execute(['run',p.main,...paths,...forwarded,...(options.out ? ['--out',options.out] : [])],output)
    }
    const data = plan(p)
    const result = summary(data)
    if (command === 'roundtrip') {
      const status = frontend(['roundtrip',...p.files,...paths],{log(){},error:msg=>output.error(msg)})
      if (status) return status
    }
    if (command === 'verify') {
      const { verificationCli } = await import('../verify/cli.mjs')
      let status = 0
      result.results = []
      const integrations = forwarded.includes('--integration'), seen = new Set()
      for (const {file:entry,graph} of data.checked) {
        const snapshot = graph.order.map(m=>[m.file,m.text])
        const internal = {snapshot}
        if (integrations) {
          // A shared dependency can have several importers. Real service
          // checks must be selected only once per declaring module.
          internal.integrationFiles = graph.order.filter(m=>!seen.has(m.file) && m.items.some(d=>d.integration)).map(m=>m.file)
          if (!internal.integrationFiles.length) continue
          for (const file of internal.integrationFiles) seen.add(file)
        }
        if (!json) output.log('Verifying '+entry)
        const run = await verificationCli(['verify',entry,...paths,...forwarded,...(json ? ['--json'] : [])],
          json ? {log:s=>result.results.push(JSON.parse(s)),error:s=>output.error(s)} : output,internal)
        status = Math.max(status,run)
      }
      if (integrations && !seen.size) {
        status = 1
        output.error('No integration checks selected')
      }
      if (json) output.log(JSON.stringify(result))
      return status
    }
    output.log(json ? JSON.stringify(result) : 'Checked '+result.modules.length+' modules from '+data.roots.length+' entries')
    return 0
  } catch (error) {
    output.error((error.file ? error.file+':' : '')+error.message,error)
    return error instanceof SyntaxError ? 1 : 2
  }
}
