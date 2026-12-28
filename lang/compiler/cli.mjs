import { fileSettings } from '../project/project.mjs'
import { isProject, projectCli } from '../project/cli.mjs'
import { helpCli, knownCommand, unknown } from '../project/help.mjs'
import { diagnostic } from '../checker/diagnostics.mjs'
import { jsonCommand } from './report.mjs'
import { statSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from './build.mjs'
import { main as frontend } from '../checker/cli.mjs'

export async function cli(argv,output = console) {
  // Resolve help before any command can read stdin, initialize adapters or write.
  if (!argv.length || argv[0]==='help' || argv.includes('-h') || argv.includes('--help') ||
      argv.length===1 && argv[0]==='--json') return helpCli(argv,output)
  if (argv[0] === 'mcp') return (await import('../agent/server.mjs')).agentCli(argv.slice(1),output)
  if (argv[0] === 'lsp') {
    if (argv.length !== 1 && !(argv.length === 2 && argv[1] === '--stdio')) {
      output.error('usage: crk lsp [--stdio]')
      return 2
    }
    try { return await (await import('../editor/server.mjs')).serve() }
    catch (e) { output.error(e.message); return 1 }
  }
  if (argv[0] === 'watch') {
    const { watch } = await import('../project/watch.mjs')
    return watch(argv.slice(1),output,cli)
  }
  const suggest = argv[0] === 'check' && argv.includes('--suggest')
  if (suggest) argv = argv.filter(arg=>arg !== '--suggest')
  if (argv.includes('--json')) return jsonCommand(argv,output,execute)
  if (!suggest) return execute(argv,{log:s=>output.log(s),error:s=>output.error(s)})
  return execute(argv,{log:s=>output.log(s),error:(message,error)=>{
    const issue = diagnostic(message,error?.file,'check',1,error)
    output.error(message)
    if (issue.excerpt) output.error('  '+issue.excerpt+'\n  '+' '.repeat(issue.column-1)+'^')
    if (issue.suggestion) output.error('  '+issue.code+' · '+issue.suggestion)
  }})
}

async function execute(argv,output) {
  const [command,...rest] = argv
  if (command === 'find') return (await import('../checker/find.mjs')).findCli(rest,output)
  if (['--version','version','-v'].includes(command)) {
    const { versionCli } = await import('../project/doctor.mjs')
    return versionCli(rest,output)
  }
  if (command && !knownCommand(command) && /^[a-z][a-z-]{0,127}$/.test(command) && !statSync(command,{throwIfNoEntry:false})?.isFile()) {
    output.error(unknown(command))
    return 2
  }
  if (command === 'format' && rest.some(arg=>['--write','--check'].includes(arg))) {
    const { formatProject } = await import('../project/format.mjs')
    return formatProject(rest,output)
  }
  if (command==='check' && rest.includes('--drafts')) {
    const { draftCli } = await import('../project/drafts.mjs')
    return draftCli(rest,output)
  }
  if (command === 'edit' || command === 'check' && rest.includes('--stdin')) {
    const { editCli } = await import('../project/edit.mjs')
    return editCli([command,...rest.filter(a=>a!=='--stdin')],output)
  }
  if (command === 'interop') {
    const { interop } = await import('./interop.mjs')
    return interop(rest,output)
  }
  if (isProject(argv)) return projectCli(argv,output,execute)
  if (['verify','replay','mutate'].includes(command)) {
    const { verificationCli } = await import('../verify/cli.mjs')
    return verificationCli(argv,output)
  }
  if (!['build','run'].includes(command)) return frontend(argv,output)
  const paths = []
  let file, out, maxFrames, temp, sourceMap = false
  try {
    while (rest.length) {
      const s = rest.shift()
      if (s === '--path' && rest.length) paths.push(rest.shift())
      else if (s === '--out' && rest.length) out = rest.shift()
      else if (s === '--source-map' && command==='build') sourceMap = true
      else if (s === '--max-frames' && rest.length) {
        maxFrames = Number(rest.shift())
        if (!Number.isSafeInteger(maxFrames) || maxFrames < 1) throw new Error('expected positive --max-frames')
      } else if (!file && !s.startsWith('-')) file = s
      else throw new Error('unexpected argument '+s)
    }
    if (!file) throw new Error('usage: crk '+command+' FILE [--out DIR] [--max-frames N]')
    if (command === 'run' && !out) out = temp = mkdtempSync(join(tmpdir(),'crk-'))
    const result = build(file,{out,sourceMap,paths:fileSettings(file,paths).paths,maxFrames,runnable:command === 'run'})
    if (command === 'build') { output.log(result.path); return 0 }
    if (!result.entry) throw new Error('expected exported main with no parameters')
    for (const service of result.entry.needs)
      if (!['Clock','Console','Js'].includes(service)) throw new Error('missing service '+service)
    const { __crk,__load } = await import(pathToFileURL(result.path).href+'?build='+process.hrtime.bigint())
    await __load()
    try {
      const value = await __crk.runReal('main',[],{ maxFrames, print:s => output.log(s) })
      output.log(__crk.show(value))
      return 0
    } catch (e) {
      if (!e.value?.tag) throw e
      output.error(__crk.show(e.value))
      return 1
    }
  } catch (e) {
    output.error((e.file || file || 'crk')+': '+e.message,e)
    return 2
  } finally {
    if (temp) rmSync(temp,{recursive:true,force:true})
  }
}
