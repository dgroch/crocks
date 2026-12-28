import { error } from './parser.mjs'

export const type = (name, ...args) => ({ name, args })
export const fn = (params, result) => type('Fn', ...params, result)
export const union = names => type('Errors', ...[...new Set(names)].sort().map(n => type(n)))
export const members = t => t.args.map(x => x.name)
export const fresh = () => ({ name:'?', args:[], lower:new Set() })
// A constructor variable is shared by all applications of the same f.
// Its solution retains the fixed arguments, e.g. Result(_, Text).
export function resolve(t) {
  if (t.link) return resolve(t.link)
  if (t.head) {
    const head = resolve(t.head)
    if (head.name !== '?') return type(head.name, t.args[0], ...head.args)
  }
  return t
}

export function show(t) {
  t = resolve(t)
  if (t.name === 'Fn') return '(' + t.args.slice(0,-1).map(show).join(', ') + ') -> ' + show(t.args.at(-1))
  return t.name + (t.args.length ? '(' + t.args.map(show).join(', ') + ')' : '')
}

export function instantiate(t, vars = new Map()) {
  if (/^[a-z]/.test(t.name)) {
    if (!vars.has(t.name)) vars.set(t.name, fresh())
    const head = vars.get(t.name)
    if (t.args.length) return { ...type('@',instantiate(t.args[0],vars)), head }
    return head
  }
  return type(t.name, ...t.args.map(x => instantiate(x, vars)))
}

function occurs(v, t) {
  t = resolve(t)
  return v === t || (t.head && occurs(v,t.head)) || t.args.some(x => occurs(v, x))
}

// Bounds belong to an inference variable, never to a rigid signature variable.
// Keep them pending until invariant arguments have constrained the same slot.
function link(v, t, pos) {
  if (occurs(v, t)) error(pos, 'infinite type')
  if (t.name === '?') {
    for (const n of v.lower) t.lower.add(n)
    if (v.upper) limit(t, v.upper)
  } else {
    if (v.lower.size) accept(union(v.lower), t, pos)
    if (v.upper) accept(t, union(v.upper), pos)
  }
  v.link = t
}

function limit(v, names) {
  v.upper = new Set([...names].filter(n => !v.upper || v.upper.has(n)))
}

export function accept(actual, expected, pos, exact = false) {
  if (!expected) return
  const a = resolve(actual), b = resolve(expected)
  if (a === b) return
  if (!exact && a.name === 'Errors' && b.name === '?') {
    for (const n of members(a)) b.lower.add(n)
    return
  }
  if (!exact && a.name === '?' && b.name === 'Errors') return limit(a, members(b))
  if (a.name === '?') return link(a, b, pos)
  if (b.name === '?') return link(b, a, pos)
  if (a.head || b.head) {
    const [app,concrete] = a.head ? [a,b] : [b,a]
    if (!concrete.args.length || ['Errors','Pair','Fn'].includes(concrete.name))
      error(pos,'expected a type with an open first argument, found ' + show(concrete))
    const head = concrete.head || type(concrete.name,...concrete.args.slice(1))
    accept(app.head,head,pos,true)
    accept(app.args[0],concrete.args[0],pos,true)
    return
  }
  if (!exact && a.name === 'Errors' && b.name === 'Errors' &&
      members(a).every(n => members(b).includes(n))) return
  if (a.name !== b.name || a.args.length !== b.args.length)
    error(pos, `expected ${show(b)}, found ${show(a)}`, {code:'TYPE_MISMATCH'})
  a.args.forEach((arg, i) => accept(arg, b.args[i], pos, true))
}

export function solve(t, pos, required = true) {
  t = resolve(t)
  if (t.name === '?') {
    const names = t.lower.size ? t.lower : t.upper
    if (names?.size) link(t, union(names), pos)
    else if (required) error(pos, 'ambiguous type')
    return resolve(t)
  }
  if (t.head && required) error(pos,'ambiguous type constructor')
  t.args.forEach(a => solve(a, pos, required))
  return t
}

export function substitute(t, vars) {
  t = resolve(t)
  if (vars.has(t.name)) return vars.get(t.name)
  if (!t.args.length) return t
  return type(t.name,...t.args.map(x => substitute(x,vars)))
}
