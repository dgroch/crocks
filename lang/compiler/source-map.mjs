import { isAbsolute, relative, sep } from 'node:path'

// Version 3 mappings are signed base64 VLQs. Avoid bitwise operators here so
// generated columns beyond the signed 32-bit range cannot wrap.
const digits = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
function vlq(n) {
  let value = Math.abs(n)*2 + Number(n<0), text = ''
  do {
    const digit = value%32
    value = Math.floor(value/32)
    text += digits[digit+(value ? 32 : 0)]
  } while (value)
  return text
}

// The checker keeps source coordinates out of its canonical tree. Associate
// each checked expression with its original token only for a debug build.
export function sourceMap(module,items,name,out,offset = 0) {
  const tokens = new WeakMap()
  function pair(node,source) {
    if (!node || typeof node!=='object' || !source || typeof source!=='object') return
    if (source.line && source.column) tokens.set(node,source)
    for (const [key,child] of Object.entries(node)) {
      if (!['inferred','effects','proofs','adapter'].includes(key)) pair(child,source[key])
    }
  }
  pair(items,module.items)
  const path = relative(out,module.file)
  if (isAbsolute(path)) throw new Error('source map needs source and output on the same volume')
  const url = path.split(sep).map(encodeURIComponent).join('/')
  // Crk counts Unicode scalars. Debuggers and JS columns count UTF-16 units.
  const columns = new Map()
  for (const [i,line] of module.text.split('\n').entries()) {
    if (!/[\u{10000}-\u{10FFFF}]/u.test(line)) continue
    const offsets = [0]
    for (const char of line) offsets.push(offsets.at(-1)+char.length)
    columns.set(i,offsets)
  }
  // A raw NUL cannot occur in a generated identifier, or in the escaped
  // source of a JS string literal. Strip the sentinels before writing.
  function mark(node) {
    const at = tokens.get(node)
    if (!at) return ''
    const line = at.line-1, col = at.column-1
    return '\0'+line+','+(columns.get(line)?.[col] ?? col)+'\0'
  }
  function finish(code) {
    let line = 0, col = 0, previous = 0, generated = 0, hasPoint = false
    let mappings = ';'.repeat(offset)
    const text = code.replace(/\0(\d+),(\d+)\0|\r\n?|\n|\u2028|\u2029/g,(raw,l,c,index)=>{
      if (l===undefined) {
        previous = index+raw.length
        generated = 0
        hasPoint = false
        mappings += ';'
        return raw
      }
      const delta = index-previous-generated
      previous += raw.length
      // If multiple source nodes start at a single generated column, prefer
      // the enclosing operation. Identical columns confuse some consumers.
      if (hasPoint && !delta) return ''
      mappings += (hasPoint ? ',' : '')+vlq(delta)+'A'+vlq(Number(l)-line)+vlq(Number(c)-col)
      generated += delta
      hasPoint = true
      line = Number(l)
      col = Number(c)
      return ''
    })
    if (text.includes('\0')) throw new Error('invalid source map marker')
    const map = {version:3,file:name+'.js',sources:[url],names:[],mappings}
    const payload = Buffer.from(JSON.stringify(map)).toString('base64')
    return text+'//# sourceMappingURL=data:application/json;charset=utf-8;base64,'+payload+'\n'
  }
  return {mark,finish}
}
