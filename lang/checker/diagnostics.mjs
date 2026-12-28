import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tokenize } from './source.mjs'

export const revisionOf = text => createHash('sha256').update(text).digest('hex')

function distance(a,b) {
  // Small bounded spelling comparison, including adjacent transpositions.
  if (Math.abs(a.length-b.length) > 3 || a.length > 128) return Infinity
  const rows = [Array.from({length:b.length+1},(_,i)=>i)]
  for (let i=1;i<=a.length;i++) {
    const row = [i]
    for (let j=1;j<=b.length;j++) {
      row[j] = Math.min(rows[i-1][j]+1,row[j-1]+1,rows[i-1][j-1]+Number(a[i-1] !== b[j-1]))
      if (i>1 && j>1 && a[i-1] === b[j-2] && a[i-2] === b[j-1])
        row[j] = Math.min(row[j],rows[i-2][j-2]+1)
    }
    rows.push(row)
  }
  return rows.at(-1).at(-1)
}

function alternatives(actual,names) {
  const options = names.map(name=>({name,rank:Math.min(distance(actual,name),distance(actual,name.split('.').at(-1)))}))
  return options.filter(o=>o.rank <= Math.min(3,Math.ceil(actual.length/3)))
    .sort((a,b)=>a.rank-b.rank || a.name.length-b.name.length || a.name.localeCompare(b.name)).slice(0,3)
}

const hints = [
  [/unfilled hole \?(\w+)/,'UNFILLED_HOLE',m=>'Inspect the required expression with crk hole '+m[1]+' FILE.'],
  [/unknown (type|service|error) /,'UNKNOWN_DECLARATION',()=> 'Check visible names with crk explore and qualify imported types and services.'],
  [/unknown or private/,'PRIVATE_NAME',()=> 'Check the defining module’s export list. Use T(..) to expose its representation.'],
  [/cannot find module/,'MODULE_NOT_FOUND',()=> 'Check the filename, letter case and module paths in crk.json.'],
  [/expected callable with/,'CALL_ARITY',()=> 'Use crk show to check the parameter count. A pipeline supplies its first argument.'],
  [/expected preceding signature/,'MISSING_SIGNATURE',()=> 'Add a type signature immediately above the first equation.'],
  [/expected unique record/,'AMBIGUOUS_RECORD',()=> 'Give the record a specific type using a typed binding.'],
  [/ambiguous type/,'AMBIGUOUS_TYPE',()=> 'Annotate a binding or the surrounding result to determine the type.'],
  [/non-exhaustive|missing pattern/,'NON_EXHAUSTIVE',()=> 'Cover the remaining constructors or input shapes.'],
  [/ordinary callback|effectful function requires/,'IMPURE_CALLBACK',()=> 'Use a do parameter for effects, such as each instead of map.'],
  [/block cannot escape/,'BLOCK_ESCAPE',()=> 'Call or forward the block inside the declaring call. Blocks cannot be retained.'],
  [/expected arrow or pair|block parameter/,'SIGNATURE_SYNTAX',()=> 'Use () -> T for a nullary function or (A, do B -> C) -> D for a block parameter.'],
  [/unexpected end without opener/,'UNEXPECTED_END',()=> 'Only a do block needs end. A single if expression ends after its else branch.'],
  [/missing end/,'MISSING_END',()=> 'Close the corresponding do block with end.'],
  [/expected nonzero Int literal divisor/,'DIVISOR',()=> 'Use div or mod with a variable divisor and handle None.']
]

export function diagnostic(message,file,command,status,error) {
  const location = message.match(/^(?:(.*?):)?(\d+):(\d+): (.*)$/s)
  const text = location?.[4] || message
  const issue = {message:text,code:command === 'run' && status === 1 ? 'TYPED_FAILURE' : 'COMMAND_ERROR',file}
  if (location) Object.assign(issue,{code:'SOURCE_ERROR',file:location[1]?.trim() || file,line:+location[2],column:+location[3]})
  if (error?.file) issue.file = error.file
  if (error?.definition) issue.definition = error.definition
  const {names,argument,...details} = error?.details || {}
  Object.assign(issue,details)
  const mismatch = text.match(/^expected (.+), found (.+)$/)
  const missing = text.match(/^(\S+) omits (needs|fails) (\S+)/)
  if (mismatch && (details.code === 'TYPE_MISMATCH' || !error && command !== 'parse')) {
    Object.assign(issue,{code:'TYPE_MISMATCH',expected:mismatch[1],actual:mismatch[2],
      suggestion:'Supply '+mismatch[1]+' at this expression or change the enclosing signature if its contract is incorrect.'})
  }
  if (missing) {
    issue.code = 'MISSING_EFFECT'
    issue.definition ??= missing[1]
    issue.effect ??= missing[2]
    issue.actual ??= missing[3]
    issue.suggestion = 'Handle '+issue.actual+' or add it to '+issue.effect+' on '+issue.definition
  }
  if (!issue.suggestion && !details.code && command !== 'run') for (const [pattern,code,hint] of hints) {
    const m = text.match(pattern)
    if (m) { issue.code = code; issue.suggestion = hint(m); break }
  }
  if (issue.code === 'ARGUMENT_LABEL') {
    issue.suggestion = issue.expected ? 'Use '+issue.expected+': for argument '+issue.position+' of '+issue.callee :
      'Pass argument '+issue.position+' of '+issue.callee+' without a label'
  }
  if (!issue.file || !issue.line) return issue
  let source = error?.source
  if (source === undefined) {
    try { source = readFileSync(issue.file,'utf8') } catch { return issue }
  }
  issue.revision = revisionOf(source)
  const tokens = tokenize(source)
  const at = argument?.pos || error?.node || tokens.find(t=>t.line === issue.line && t.column === issue.column)
  if (!at) return issue
  const token = issue.code === 'UNKNOWN_FIELD' && at.text === '.' ?
    tokens.find(t=>t.start >= at.end && t.kind === 'token') || at : at
  issue.line = token.line
  issue.column = token.column
  issue.excerpt = source.split(/\r?\n/)[issue.line-1]
  if (token.start !== undefined) issue.span = {start:token.start,end:token.end}
  // Ranges are half-open UTF-8 bytes in exactly the revision above. Only an
  // explicit crk edit --write applies these. A signature change can alter the public contract.
  function edit(start,end,replacement) {
    if (!Number.isInteger(start) || !Number.isInteger(end)) return
    issue.edit = {start,end,text:replacement}
  }
  if (names) {
    const choices = alternatives(issue.actual,names)
    issue.candidates = choices.map(o=>o.name)
    if (choices.length) {
      issue.suggestion = 'Check the spelling. Nearby names include '+issue.candidates.join(', ')+'.'
      if (token.text === issue.actual && choices[0].rank !== choices[1]?.rank)
        edit(token.start,token.end,choices[0].name)
    }
  }
  if (issue.code === 'ARGUMENT_LABEL' && argument) {
    if (!issue.actual) edit(token.start,token.start,issue.expected+': ')
    else if (issue.expected) edit(token.start,token.end,issue.expected)
    else edit(token.start,argument.start.start,'')
  }
  if (missing && error?.signatureEnd) {
    const signature = tokens.filter(t=>t.kind === 'token' && t.start >= token.start && t.end <= error.signatureEnd)
    const fails = signature.findIndex(t=>t.text === 'fails')
    const last = issue.effect === 'needs' && fails >= 0 ? signature[fails-1] : signature.at(-1)
    const prefix = error.node[issue.effect].length ? ', ' : ' '+issue.effect+' '
    if (last) edit(last.end,last.end,prefix+issue.actual)
  }
  return issue
}
