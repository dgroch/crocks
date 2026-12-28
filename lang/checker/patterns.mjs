import { error } from './parser.mjs'
import { resolve, substitute, members, union, show } from './types.mjs'

const wild = { name:'_', args:[] }
const binds = p => /^[a-z_]/.test(p.name) && !['true','false'].includes(p.name)

function constructors(t, env) {
  t = resolve(t)
  const data = env.data.get(t.name)
  if (data) {
    const vars = new Map(data.vars.map((n,i) => [n,t.args[i]]))
    if (data.fields) return new Map([['{}',data.fields.map(f => substitute(f.value,vars))]])
    return new Map(data.constructors.map(c => [c.id,c.args.map(a => substitute(a,vars))]))
  }
  switch (t.name) {
    case 'List': return new Map([['[]',[]],['::',[t.args[0],t]]])
    case 'Unit': return new Map([['()',[]]])
    case 'Exit': return new Map(['Completed','Failed','Cancelled','Crashed'].map(n => [n,[]]))
    case 'Errors': return new Map(members(t).map(n => [n, env.errors.get(n)]))
    case 'Bool': return new Map([['true',[]], ['false',[]]])
    case 'Pair': return new Map([['Pair', t.args]])
    case 'Result': return new Map([['Ok',[t.args[0]]], ['Err',[t.args[1]]]])
    case 'Maybe': return new Map([['None',[]], ['Some',t.args]])
    default: return null
  }
}

function fields(p, t, env) {
  t = resolve(t)
  if (p.fields && env.data.get(t.name)?.fields) {
    if (!env.visible(p,t.name)) error(p,'hidden record '+t.name)
    const fs = env.data.get(t.name).fields
    p.args = fs.map(f => p.fields.find(g => g.id === f.id)?.value)
    if (p.fields.length !== fs.length || p.args.includes(undefined)) error(p,'incorrect record pattern fields')
  }
  const args = constructors(t, env)?.get(p.name)
  if (args && args.length === p.args.length) return args
  if (!p.args.length && ((t.name === 'Int' && /^-?\d+$/.test(p.name)) ||
      (t.name === 'Text' && p.name.startsWith('"')))) return []
  error(p, `pattern ${p.name} cannot match ${show(t)}`)
}

// Specialize a pattern matrix on its first column, carrying all sibling
// columns along. The optional replacement asks whether a binder can be one
// specific union member without changing the rest of the candidate row.
function useful(rows, candidate, types, env, binder, replacement) {
  if (!candidate.length) return !rows.length
  const [head, ...tail] = candidate
  const p = binder === head ? replacement : head
  const [t, ...rest] = types
  // Avoid unfolding recursive types when the column imposes no restriction.
  if (binds(p) && rows.every(r => binds(r[0]))) {
    return useful(rows.map(r => r.slice(1)),tail,rest,env,binder,replacement)
  }
  const choices = binds(p) ? constructors(t, env) : new Map([[p.name, fields(p,t,env)]])
  if (!choices) {
    const defaults = rows.filter(r => binds(r[0])).map(r => r.slice(1))
    return useful(defaults, tail, rest, env, binder, replacement)
  }
  for (const [id, args] of choices) {
    const blanks = args.map(() => wild)
    const sub = []
    for (const [first, ...others] of rows) {
      if (binds(first)) sub.push([...blanks, ...others])
      else if (first.name === id) sub.push([...first.args, ...others])
    }
    const next = [...(binds(p) ? blanks : p.args), ...tail]
    if (useful(sub, next, [...args, ...rest], env, binder, replacement)) return true
  }
  return false
}

export function coverage(types, env, pos) {
  const rows = []
  return {
    add(row, bind) {
      if (row.length !== types.length) error(pos, 'wrong number of parameters')
      if (!useful(rows,row,types,env)) error(row[0] || pos, 'unreachable pattern')
      function visit(p,t) {
        t = resolve(t)
        if (!binds(p)) {
          const args = fields(p,t,env)
          return p.args.forEach((child,i) => visit(child,args[i]))
        }
        if (p.name === '_') return
        if (t.name === 'Errors') {
          t = union(members(t).filter(name => useful(rows,row,types,env,p,
            { name, args:env.errors.get(name).map(() => wild) })))
        }
        bind(p,t)
      }
      row.forEach((p,i) => visit(p,types[i]))
      rows.push(row)
    },
    finish() {
      if (useful(rows,types.map(() => wild),types,env)) error(pos,'non-exhaustive patterns')
    }
  }
}
