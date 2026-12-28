import { readFileSync } from 'node:fs'
import { diagnostic, revisionOf } from '../checker/diagnostics.mjs'

export async function jsonCommand(argv,output,execute) {
  const command = argv[0]
  const file = argv.find(arg=>arg.endsWith('.crk'))
  let revision
  if (file && !argv.includes('--stdin')) {
    try { revision = revisionOf(readFileSync(file)) }
    catch { /* The command reports unreadable inputs. */ }
  }
  const stdout = [], errors = []
  const verify = ['verify','mutate','replay'].includes(command)
  const args = verify ? argv : argv.filter(a=>a !== '--json')
  const status = await execute(args,{json:true,log:s=>stdout.push(s),error:(s,e)=>errors.push([s,e])})
  const diagnostics = errors.map(([s,e])=>diagnostic(s,file,command,status,e))
  const envelope = {command,file,revision:revision ?? diagnostics[0]?.revision,ok:status === 0,status,diagnostics}
  const project = ['init','build','roundtrip'].includes(command) && !file
  const formatted = command === 'format' && args.some(s=>['--write','--check'].includes(s))
  if (stdout.length && (project || verify || formatted || ['check','parse','--version','version','-v','doctor','prelude','learn','examples','library','find','interop','context','edit','explore','show','search','why','hole'].includes(command))) {
    const results = stdout.map(s=>JSON.parse(s))
    if (results.length === 1) Object.assign(envelope,results[0])
    else envelope.results = results
  } else if (command === 'run') {
    if (!status) envelope.result = stdout.pop()
    envelope.console = stdout
  } else envelope.output = stdout.length === 1 ? stdout[0] : stdout
  output.log(JSON.stringify(envelope,null,2))
  return status
}
