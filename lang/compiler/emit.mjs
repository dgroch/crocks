import { textValue } from '../checker/source.mjs'
import { checkPrelude } from '../checker/check.mjs'

const q = JSON.stringify
const local = name => 'v_' + name
const gen = (body, params = '') => '(function*(' + params + '){' + body + '})'
const scoped = body => '(yield* ' + gen(body) + '())'
const thunk = code => gen('return ' + code)
const primitiveLoops = new Set(['find','all','any','each','reverse','take','drop','at','last','flatten','zip','filter','reject','sort_by'])
const prelude = checkPrelude({tree:true}).tree

function literal(s) {
  if (s === '()') return 'null'
  if (s === 'true' || s === 'false') return s
  if (s.startsWith('"')) return q(textValue(s))
  if (s.endsWith('d')) {
    const [whole,frac = ''] = s.slice(0,-1).split('.')
    return '({units:' + BigInt(whole + frac.padEnd(6,'0')) + 'n})'
  }
  return s.includes('.') ? String(Number(s)) : BigInt(s) + 'n'
}

function patterns(row) {
  const names = []
  function pattern(p) {
    if (p.name === '_') return 'null'
    if (/^(true|false|\(\))$|^(-?\d|")/.test(p.name)) return '["=",'+literal(p.name)+']'
    if (/^[a-z]/.test(p.name)) return String(names.push(local(p.name))-1)
    const name = p.name === 'Pair' && p.text === '(' ? 'pair' : p.name
    const args = p.fields ? p.fields.map(f => f.value) : p.args
    return '['+q(name)+',['+args.map(pattern).join(',')+'],'+q(p.fields?.map(f => f.id) || [])+']'
  }
  const code = '[' + row.map(pattern).join(',') + ']'
  return { code, names:names.join(',') }
}

function group(eqs) {
  const groups = new Map()
  for (const eq of eqs) {
    if (!groups.has(eq.id)) groups.set(eq.id,[])
    groups.get(eq.id).push(eq)
  }
  return groups
}

export function emitDefinitions(items, library = false, verify = false, scope = items, mapping) {
  const mark = node => mapping ? mapping.mark(node) : ''
  const global = library ? '$p' : '$g'
  const declarations = [...prelude,...scope].filter(d => d.kind === 'sig')
  const blocks = new Map(declarations.map(d => [d.id,(d.type.params || []).flatMap((p,i) => p.block ? [i] : [])]))
  const equations = group(scope.filter(d => d.kind === 'eq'))
  const constants = new Set([...equations].filter(([,eqs]) => !eqs[0].params).map(([id]) => id))
  const requirements = new Map(declarations.map(d => [d.id,d.requirements.map(r => r.type.name)]))
  const operations = new Set([...prelude,...scope].filter(d => d.kind === 'interface')
    .flatMap(d => d.methods.filter(m => m.kind === 'sig').map(m => m.id)))
  let serial = 0

  function reference(x) {
    if (x.slot !== undefined) return local(x.id)
    if (x.proofs?.length) {
      const keys = x.proofs.map(p => p.key)
      const operation = operations.has(x.id) && !equations.has(x.id)
      const vars = operation ? [] : requirements.get(x.id)
      return 'R.select('+global+',$env,'+q(x.id)+','+q(keys)+','+q(vars || [])+','+operation+','+q(x.proofs.map(p=>p.type))+')'
    }
    if (x.id.startsWith('state.')) return '$cell['+q(x.id.slice(6))+']'
    if (x.id.includes('.') && !['Clock','Console'].includes(x.id.split('.')[0]))
      return '$env.providers.get('+q(x.id)+')'
    const name = global+'['+q(x.id)+']'
    return constants.has(x.id) ? '(yield* '+name+'($env))' : name
  }

  function cases(arms, args, tail) {
    return arms.map(({row,body,site}) => {
      const { code,names } = patterns(row)
      return mark(site)+'{const $m=R.match('+code+','+args+');if($m){const ['+names+']=$m;return '+expr(body,tail)+';}}'
    }).join('\n') + '\nthrow new Error("unmatched input")'
  }

  function steps(xs, tail) {
    return xs.map((s,i) => {
      if (s.kind === 'bind') {
        const v = expr(s.value)
        if (!s.pat) return mark(s)+(s.id === '_' ? v+';' : 'const '+local(s.id)+'='+v+';')
        const { code,names } = patterns([s.pat])
        return mark(s)+'const ['+names+']=R.match('+code+',['+v+']);'
      }
      return i === xs.length-1 ? 'return '+expr(s,tail)+';' : expr(s)+';'
    }).join('\n')
  }

  function binary(x,a,b) {
    if (x.op === 'and' || x.op === 'or') return '('+a+(x.op === 'and' ? '&&' : '||')+b+')'
    if (verify && !x.proofs?.length && ['==','!='].includes(x.op))
      return '('+(x.op === '!=' ? '!' : '')+'$env.report.compare('+q(x.left.inferred)+','+a+','+b+'))'
    if (x.proofs?.length) {
      const op = ['==','!='].includes(x.op) ? 'equal' : x.op === '<>' ? 'concat' : 'lte'
      const key = x.proofs[0].key
      return '(yield* R.operator('+global+',$env,'+q(key)+','+q(op)+','+q(x.op)+','+a+','+b+'))'
    }
    return 'R.binary('+q(x.op)+','+a+','+b+')'
  }

  function expr(x,tail,assertion) {
    return mark(x)+expression(x,tail,assertion)
  }

  function expression(x, tail = false, assertion = false) {
    const e = v => expr(v)
    const protectedTail = tail ? 'keep' : false
    switch (x.kind) {
      case 'literal': return literal(x.type === 'Unit' ? '()' : x.text)
      case 'ref': return reference(x)
      case 'expect': {
        const mode = x.failure ? 'fails' : x.succeeds ? 'succeeds' : 'true'
        const pattern = x.failure ? patterns([x.failure]).code : 'null'
        const inequality = x.value.op === '!=' ? x.value.left.inferred : null
        return '(yield* R.claim($env,'+q(mode)+','+thunk(expr(x.value,false,mode==='true'))+','+pattern+','+q(inequality)+'))'
      }
      case 'call': {
        if (verify && x.callee.id === 'snapshot') {
          const id = x.args[0].id
          return id === 'Console' ? '$env.report.console.slice()' :
            '(yield* $env.providers.get('+q(id+'.#state')+').get())'
        }
        if (verify && x.callee.id === 'pending_children') return '$env.pending()'
        const positions = x.callee.kind === 'ref' && x.callee.slot === undefined ? blocks.get(x.callee.id) : []
        return '(yield R.call('+e(x.callee)+',['+x.args.map(e).join(',')+'],$env,'+q(tail)+','+q(positions || [])+'))'
      }
      case 'lambda': return gen('return '+expr(x.body,true),['$env',...x.params.map(n => n === '_' ? '$unused'+serial++ : local(n))].join(','))
      case 'unary': return x.op === 'not' ? '(!'+e(x.value)+')' : 'R.negate('+e(x.value)+')'
      case 'binary': {
        const a = e(x.left), b = e(x.right)
        // Capture only the two operands of a claim's outer comparison.
        // They can read services. Evaluate once in the original order and use
        // the exact same dictionary or test-only Observe instance as before.
        if (!assertion || !['==','!=','<','>','<=','>='].includes(x.op)) return binary(x,a,b)
        return scoped('const $left='+a+',$right='+b+',$ok='+binary(x,'$left','$right')+';'+
          'if (!$ok) $env.report.comparison={operator:'+q(x.op)+',left:$left,right:$right};return $ok;')
      }
      case 'pair': return 'R.pair('+x.items.map(e).join(',')+')'
      case 'list': {
        const items = '['+x.items.map(e).join(',')+']'
        return x.tail ? 'R.list('+items+','+e(x.tail)+')' : items
      }
      case 'record': return 'R.record({'+(x.base ? '...'+(constants.has(x.base) ? reference({id:x.base}) : local(x.base))+',' : '')+
        x.fields.map(f => '['+q(f.id)+']:'+e(f.value)).join(',')+'})'
      case 'select': return '('+e(x.value)+')['+q(x.field)+']'
      case 'body': return scoped(steps(x.steps,tail))
      case 'if': return '('+e(x.test)+'?'+expr(x.branches[0],tail)+':'+expr(x.branches[1],tail)+')'
      case 'match': {
        const name = '$subject'+serial++
        return scoped('const '+name+'=['+e(x.value)+'];'+cases(x.arms.map(a => ({row:[a.pat],body:a.value,site:a.pat})),name,tail))
      }
      case 'fail': return scoped('throw new R.Failure('+e(x.value)+')')
      case 'attempt': return '(yield* R.attempt('+thunk(expr(x.body,protectedTail))+'))'
      case 'retry': return '(yield* R.retry('+BigInt(x.count)+'n,'+(x.delay ? e(x.delay) : 'undefined')+','+thunk(expr(x.body,protectedTail))+'))'
      case 'ensure': {
        const resource = x.acquire ? local(x.acquire.id) : '$resource'
        const acquire = x.acquire ? thunk(e(x.acquire.value)) : 'null'
        const body = gen('return '+expr(x.main,protectedTail),resource)
        const cleanup = gen('return '+e(x.cleanup),resource+','+local(x.status))
        return '(yield* R.ensure('+[acquire,body,cleanup].join(',')+'))'
      }
      case 'parallel': case 'race':
        return '(yield R.fork('+q(x.kind)+',['+x.branches.map(b => gen('return '+expr(b,true),'$env')).join(',')+'],$env))'
      case 'timeout': return '(yield R.fork("timeout",['+gen('return '+expr(x.body,true),'$env')+'],$env,1,'+e(x.duration)+'))'
      case 'with': {
        const bindings = x.bindings.map(b => 'yield* $providers['+q(b.provider)+']($env);').join('\n')
        return '(yield* '+gen(bindings+'return '+expr(x.body,tail),'$env')+'({...$env,providers:new Map($env.providers)}))'
      }
      default: throw new SyntaxError('cannot generate ' + x.kind)
    }
  }
  function definition(eqs) {
    const hit = verify ? '$env.report?.coverage?.add('+q(eqs[0].id)+');' : ''
    return gen(hit+cases(eqs.map(eq => ({row:eq.params || [],body:eq.body,site:eq})),'$args',true),'$env,...$args')
  }
  const lines = []
  for (const d of items) {
    for (const c of d.kind === 'error' ? [d] : d.constructors || []) {
      if (c.short && c.short !== c.id) lines.push('R.tagNames.set('+q(c.id)+','+q(c.short)+');')
      const code = c.args.length ? gen('return R.tag('+q(c.id)+',...args)','_,...args') : 'R.tag('+q(c.id)+')'
      lines.push(mark(c)+global+'['+q(c.id)+']='+code+';')
    }
    if (d.kind === 'impl') for (const [name,eqs] of group(d.methods))
      lines.push(global+'['+q(d.id+'/'+d.target+'/'+name)+']='+definition(eqs)+';')
    if (d.kind === 'provider') {
      const body = ['const $cell=R.cell('+(d.state ? expr(d.state.value) : 'null')+');']
      if (verify) body.push('$env.providers.set('+q(d.service+'.#state')+',$cell);')
      for (const [name,eqs] of group(d.methods))
        body.push('$env.providers.set('+q(d.service+'.'+name)+',R.provided($env.providers,'+definition(eqs)+'));')
      lines.push(mark(d)+'$providers['+q(d.id)+']='+gen(body.join('\n'),'$env')+';')
    }
  }
  for (const [id,eqs] of group(items.filter(d => d.kind === 'eq'))) {
    if (library && primitiveLoops.has(id)) continue
    const name = mark(eqs[0])+global+'['+q(id)+']'
    if (constants.has(id)) lines.push(name+'=R.constant('+gen('return '+expr(eqs[0].body),'$env')+');')
    else lines.push(name+'='+definition(eqs)+';')
  }
  if (verify) {
    const add = (d,bindings = [],target = '') => {
      const params = ['$env',...(d.params || []).map(p => local(p.id))].join(',')
      const before = bindings.map(b => 'yield* $providers['+q(b.provider)+']($env);').join('')
      const filter = d.filter ? 'if(!('+expr(d.filter)+'))return false;' : ''
      const body = before+filter+expr(d.body)+';return true;'
      lines.push('checks.push({target:'+q(target)+',fn:'+gen(body,params)+'});')
    }
    for (const d of items) {
      if (d.kind === 'test' || d.kind === 'law') add(d,d.bindings)
      if (d.kind === 'contract' || d.kind === 'impl') {
        const owner = scope.find(i => i.kind === (d.kind === 'impl' ? 'interface' : 'service') && i.id === d.id)
        for (const law of owner?.methods || []) if (law.kind === 'law') add(law,d.bindings,d.target || d.id)
      }
    }
  }
  return lines.join('\n')
}

export function librarySource() {
  return 'export function library(R){const $p=R.primitives();\n'+emitDefinitions(prelude,true)+'\nconst $g=Object.create($p);$p.$instances=$g;return $g}\n'
}
