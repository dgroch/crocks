import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

function diagnostic(message,file,command,status) {
  const location = message.match(/^(?:(.*?):)?(\d+):(\d+): (.*)$/s)
  const text = location?.[4] || message
  const mismatch = text.match(/^expected (.+), found (.+)$/)
  const missing = text.match(/^(\S+) omits (needs|fails) (\S+)/)
  const issue = {message:text,code:command === 'run' && status === 1 ? 'TYPED_FAILURE' : 'COMMAND_ERROR',file}
  if (location) Object.assign(issue,{code:'SOURCE_ERROR',file:location[1] || file,line:+location[2],column:+location[3]})
  if (mismatch) Object.assign(issue,{code:'TYPE_MISMATCH',expected:mismatch[1],actual:mismatch[2]})
  if (missing) Object.assign(issue,{code:'MISSING_EFFECT',definition:missing[1],effect:missing[2],actual:missing[3],
    suggestion:'Handle '+missing[3]+' or add it to '+missing[2]+' on '+missing[1]})
  return issue
}

export async function jsonCommand(argv,output,execute) {
  const command = argv[0]
  const file = argv.find(arg=>arg.endsWith('.crk'))
  let revision
  if (file) {
    try { revision = createHash('sha256').update(readFileSync(file)).digest('hex') }
    catch { /* The command reports unreadable inputs. */ }
  }
  const stdout = [], errors = []
  const verify = ['verify','mutate','replay'].includes(command)
  const args = verify ? argv : argv.filter(a=>a !== '--json')
  const status = await execute(args,{json:true,log:s=>stdout.push(s),error:s=>errors.push(s)})
  const diagnostics = errors.map(s=>diagnostic(s,file,command,status))
  const envelope = {command,file,revision,ok:status === 0,status,diagnostics}
  const project = ['init','build','roundtrip'].includes(command) && !file
  if (stdout.length && (project || verify || ['check','parse','prelude','show','search','why','hole'].includes(command))) {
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
