// Print from the checked syntax, independently of the original tokens.
// Parenthesize operators where the enclosing context could change the parse.
import { format } from './format.mjs'

const join = (xs,fn) => xs.map(x => fn(x)).join(', ')
const parens = s => '(' + s + ')'
const group = (xs,fn) => parens(join(xs,fn))
const fields = (xs,fn) => join(xs,f => f.id + ': ' + fn(f.value))
const clause = (word,xs,fn = x => x) => xs?.length ? ' ' + word + ' ' + join(xs,fn) : ''
const given = xs => clause('given',xs,x => x.id + parens(ty(x.type)))
const supply = xs => clause('with',xs,x => x.service + ' = ' + x.provider)
const block = (xs,fn) => ' do\n' + xs.map(x => fn(x)).join('\n') + '\nend'
const integration = d => d.integration ? 'integration ' : ''

export function ty(t) {
  if (t.name === 'Fn') {
    const params = t.args.slice(0,-1).map((a,i) => {
      const p = t.params?.[i]
      return (p?.label ? p.label + ': ' : '') + (p?.block ? 'do ' : '') + ty(a)
    })
    const single = params.length === 1 && !t.params?.[0]?.label && !t.params?.[0]?.block &&
      !['Pair','Fn'].includes(t.args[0].name)
    return (single ? params[0] : parens(params.join(', '))) + ' -> ' + ty(t.args.at(-1))
  }
  if (t.name === 'Pair') return group(t.args,ty)
  return t.name + (t.args.length ? group(t.args,ty) : '')
}

function pat(p) {
  if (p.fields) return '{' + fields(p.fields,pat) + '}'
  if (p.name === 'Pair' && p.text === '(') return group(p.args,pat)
  if (p.name === '::') {
    const items = []
    while (p.name === '::') {
      items.push(pat(p.args[0]))
      p = p.args[1]
    }
    if (p.name !== '[]') items.push('..' + pat(p))
    return '[' + items.join(', ') + ']'
  }
  return p.name + (p.args.length ? group(p.args,pat) : '')
}

const operand = x => ['binary','lambda','fail','if','unary'].includes(x.kind) ? parens(expr(x)) : expr(x)
const steps = x => x.steps.map(expr).join('\n')
function expr(x) {
  switch (x.kind) {
    case 'literal': return x.type === 'Unit' ? '()' : x.text
    case 'ref': return x.id
    case 'hole': return '?' + x.id
    case 'call': return operand(x.callee) + group(x.args,a => (a.label ? a.label + ': ' : '') + expr(a))
    case 'select': return operand(x.value) + '.' + x.field
    case 'pair': return group(x.items,expr)
    case 'list': return '[' + join(x.items,expr) + (x.tail ? ', ..' + expr(x.tail) : '') + ']'
    case 'record': return '{' + (x.base ? x.base + ' | ' : '') + fields(x.fields,expr) + '}'
    case 'unary': return x.op + (x.op === 'not' ? ' ' : '') + operand(x.value)
    case 'binary': return operand(x.left) + ' ' + x.op + ' ' + operand(x.right)
    case 'lambda': return (x.params.length === 1 ? x.params[0] : parens(x.params.join(', '))) + ' -> ' + expr(x.body)
    case 'bind': return (x.pat ? pat(x.pat) : x.id) + (x.annotation ? ': ' + ty(x.annotation) : '') + ' = ' + expr(x.value)
    case 'body': return 'do\n' + steps(x) + '\nend'
    case 'if': return 'if ' + expr(x.test) + ' then ' + expr(x.branches[0]) + ' else ' + expr(x.branches[1])
    case 'match': return 'match ' + expr(x.value) + block(x.arms,a => pat(a.pat) + ' -> ' + expr(a.value))
    case 'race': case 'parallel': return x.kind + block(x.branches,expr)
    case 'fail': return 'fail ' + expr(x.value)
    case 'attempt': return 'attempt ' + expr(x.body)
    case 'with': return supply(x.bindings).trim() + ' ' + expr(x.body)
    case 'retry': return 'retry(attempts(' + x.count + ')' + (x.delay ? ', delay: ' + expr(x.delay) : '') + ') ' + expr(x.body)
    case 'timeout': return 'Clock.timeout(' + expr(x.duration) + ') ' + expr(x.body)
    case 'ensure': return 'ensure ' + (x.acquire ? x.acquire.id + ' = ' + expr(x.acquire.value) + ' ' : '') +
      'do\n' + steps(x.main) + '\ncleanup ' + x.status + ' ' + expr(x.cleanup)
    case 'expect': return 'expect ' + expr(x.value) + (x.succeeds ? ' succeeds' : x.failure ? ' fails ' + pat(x.failure) : '')
    default: throw new TypeError('cannot print ' + x.kind)
  }
}

const constructor = c => c.id + (c.args.length ? group(c.args,ty) : '')
function declaration(d) {
  const head = d.id + (d.vars?.length ? parens(d.vars.join(', ')) : '')
  switch (d.kind) {
    case 'module': case 'import': return d.kind + ' ' + d.id + (d.kind === 'module' ? ' export' : '') +
      (d.entries ? ' ' + group(d.entries,e => e.id + (e.expose ? '(..)' : '')) : '')
    case 'data': return (d.opaque ? 'opaque ' : '') + 'type ' + head +
      (d.fields ? ' = {' + fields(d.fields,ty) + '}' : block(d.constructors,constructor))
    case 'error': return 'error ' + constructor(d)
    case 'sig': return d.id + ' : ' + ty(d.type) + given(d.requirements) + clause('needs',d.needs) + clause('fails',d.fails)
    case 'eq': return d.id + (d.params ? group(d.params,pat) : '') + ' = ' + expr(d.body)
    case 'service': return 'service ' + d.id + block(d.methods,declaration)
    case 'interface': return 'interface ' + d.id + parens(d.variable) + given(d.parents) + block(d.methods,declaration)
    case 'impl': return 'implement ' + d.id + parens(ty(d.head)) + given(d.requirements) + block(d.methods,declaration)
    case 'provider': return 'provider ' + d.id + ' : ' + d.service + clause('needs',d.needs) + ' do\n' +
      (d.state ? 'state : ' + ty(d.state.type) + ' = ' + expr(d.state.value) + '\n' : '') +
      d.methods.map(declaration).join('\n') + '\nend'
    case 'foreign': return 'foreign ' + d.path + block(d.methods,declaration)
    case 'test': return integration(d) + 'test ' + d.title + supply(d.bindings) + ' ' + expr(d.body)
    case 'contract': return integration(d) + 'contract ' + d.id + supply(d.bindings)
    case 'law': return 'law ' + d.title + ' for ' + join(d.params,p => p.id + ': ' + ty(p.type)) +
      (d.filter ? ' when ' + expr(d.filter) : '') + ' ' + expr(d.body)
    default: throw new TypeError('cannot print declaration ' + d.kind)
  }
}

export function printChecked(items) {
  return format(items.map(declaration).join('\n'))
}
