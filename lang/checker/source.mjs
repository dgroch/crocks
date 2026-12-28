export function error(at, message, details) {
  const err = new SyntaxError(`${at.line}:${at.column}: ${message}`)
  err.offset = at.start
  err.node = at
  err.details = details
  throw err
}

// Literal escapes are Crk syntax, including \# and \u{...}, not JSON.
export function textValue(literal) {
  const escapes = {n:'\n',r:'\r',t:'\t'}
  return literal.slice(1,-1).replace(/\\(u\{([0-9a-fA-F]+)\}|.)/gu,
    (_,c,hex) => hex ? String.fromCodePoint(parseInt(hex,16)) : escapes[c] ?? c)
}

export const reserved = new Set(`and attempt attempts cleanup contract do else end ensure error expect
export fail fails false for foreign given if implement import integration
interface law match module needs not opaque or parallel provider race
retry service state succeeds test then true type when with`.split(/\s+/))

const lexeme = /[ \t]+|#[^\r\n]*|\r?\n|[A-Za-z]\w*|\d+(?:\.\d+)?d?|"(?:[^"\\\r\n]|\\[^\r\n])*"?|->|==|!=|<=|>=|<>|\|>|\/\/|\.\.|[^]/gu
const continuation = new Set('= -> , . : + - * // / % <> == != < > <= >= and or not |> then else if fail when given needs fails with for expect'.split(' '))
const before = new Set(['then','else','needs','fails','given','|>','cleanup','end'])
const opens = new Set(['(','[','{'])
const closes = new Set([')',']','}'])

function validateText(t) {
  if (!/^"(?:[^"\\\x00-\x1f\x7f]|\\(?:[nrt"\\#]|u\{[a-fA-F0-9]+\}))*"$/u.test(t.text))
    error(t,'invalid escape, control character or unterminated Text')
  for (const [s,hex] of t.text.matchAll(/\\u\{([a-fA-F0-9]+)\}|\\.|#\{/gu)) {
    if (s === '#{') error(t,'use "n = " <> show(n) for interpolation')
    const n = parseInt(hex,16)
    if (hex?.length > 6 || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) error(t,'invalid Unicode scalar')
  }
}

// Store every token including trivia, indexed by half-open UTF-8 byte span.
export function tokenize(source) {
  const all = []
  let line = 1, column = 1, start = 0
  for (const [text] of source.matchAll(lexeme)) {
    const end = start + Buffer.byteLength(text)
    const kind = /^\r?\n$/.test(text) ? 'newline' : /^[ \t]/.test(text) ? 'space'
      : text.startsWith('#') ? 'comment' : 'token'
    all.push({ text, kind, start, end, line, column, index:all.length })
    start = end
    if (kind === 'newline') { line++; column = 1 }
    else column += [...text].length
  }
  all.push({ text:'<eof>', kind:'eof', start, end:start, line, column, index:all.length })
  return all
}

export function layout(all) {
  const out = [], stack = []
  let prev, newline, signature = false
  for (const t of all) {
    if (t.kind === 'newline') newline = t
    if (t.kind !== 'token' && t.kind !== 'eof') continue
    const s = t.text
    if (s.startsWith('"')) validateText(t)
    if (s === '\r') error(t,'expected LF or CRLF')
    const top = stack.at(-1)
    const field = prev?.text === '.' || (top === '{' && all.slice(t.index+1,t.index+3).find(x => x.kind === 'token')?.text === ':')
    if (field) t.field = true
    if (newline && prev && (!top || top === 'do') &&
        (prev.field || !continuation.has(prev.text)) && !before.has(s) &&
        (prev.text !== 'do' || prev.field) && s !== '<eof>') {
      out.push({ ...newline, text:'\n' })
      signature = false
    }
    if (s === ':' && (!top || top === 'do')) signature = true
    if (s === '=') signature = false
    if (opens.has(s)) stack.push(s)
    else if (closes.has(s)) stack.pop()
    else if (!field && s === 'do') {
      if (signature && top === '(' && ['(',',',':'].includes(prev?.text)) t.marker = true
      else { stack.push('do'); signature = false }
    } else if (!field && (s === 'end' || s === 'cleanup')) {
      if (top !== 'do') error(t,`unexpected ${s} without opener. if … then … else has no end`)
      stack.pop()
    }
    out.push(t)
    prev = t
    newline = null
  }
  return out
}

export function printSource(node) {
  return node.children ? node.children.map(printSource).join('') : node.text
}

export function production(kind, tokens, start, stop, nested = []) {
  const children = []
  let cursor = start
  for (const n of nested) {
    children.push(...tokens.slice(cursor,n.first),n)
    cursor = n.stop
  }
  children.push(...tokens.slice(cursor,stop))
  return { kind, first:start, stop, start:tokens[start].start,
    end:tokens[stop].start, children }
}
