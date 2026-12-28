import { sourceTree } from '../checker/parser.mjs'

export function reject(message,code = 'INVALID_EDIT') {
  const error = new Error(message)
  error.details = {code}
  throw error
}

function address(tree,path) {
  if (!Array.isArray(path)) reject('expected an array of child indices')
  let node = tree
  for (const i of path) {
    if (!Number.isSafeInteger(i) || i < 0 || !node.children?.[i]) reject('unknown source path '+JSON.stringify(path))
    node = node.children[i]
  }
  return node
}

// Every address refers to the exact saved source. A literal match includes
// comments and string literals and must occur once, even when matches overlap.
export function applyEdits(source,edits) {
  if (!Array.isArray(edits) || !edits.length) reject('expected at least one edit')
  const bytes = Buffer.from(source)
  const boundary = n => Number.isSafeInteger(n) && n >= 0 && n <= bytes.length &&
    (n === bytes.length || (bytes[n] & 192) !== 128)
  let tree
  const ranges = edits.map(edit=>{
    if (typeof edit?.text !== 'string' || !edit.text.isWellFormed()) reject('expected valid Unicode replacement text')
    let {start,end,path,match,text} = edit
    if (match !== undefined) {
      if (path !== undefined || start !== undefined || end !== undefined || edit.kind !== undefined)
        reject('choose a unique match, a syntax path or a byte range')
      if (typeof match !== 'string' || !match.length || !match.isWellFormed())
        reject('expected a nonempty Unicode match')
      const needle = Buffer.from(match)
      start = bytes.indexOf(needle)
      if (start<0) reject('match missing from the saved source. Read the current source again')
      if (bytes.indexOf(needle,start+1)>=0) reject('match occurs more than once. Include more context or use a path or range')
      end = start+needle.length
    } else if (path !== undefined) {
      const part = address(tree ??= sourceTree(source),path)
      if ((start !== undefined && start !== part.start) || (end !== undefined && end !== part.end) ||
          (edit.kind !== undefined && edit.kind !== part.kind)) reject('path disagrees with source span or kind')
      start = part.start
      end = part.end
    } else if (edit.kind !== undefined) reject('kind requires a syntax path')
    if (!boundary(start) || !boundary(end) || end < start) reject('expected a half-open UTF-8 byte range in the file')
    return {path,start,end,before:bytes.subarray(start,end).toString(),text}
  }).sort((a,b)=>a.start-b.start)
  let cursor = 0, previous
  const chunks = []
  for (const {start,end,text} of ranges) {
    if (start < cursor || previous === start) reject('overlapping or ambiguous edits')
    chunks.push(bytes.subarray(cursor,start),Buffer.from(text))
    previous = start
    cursor = end
  }
  chunks.push(bytes.subarray(cursor))
  const changed = Buffer.concat(chunks).toString()
  if (tree) {
    const after = sourceTree(changed)
    if (after.diagnostic) throw Object.assign(new SyntaxError(after.diagnostic),{source:changed})
    let shift = 0
    for (const {path,start,end,text} of ranges) {
      const length = Buffer.byteLength(text)
      if (path !== undefined) {
        const node = address(after,path)
        if (node.start !== start+shift || node.end !== start+shift+length)
          reject('replacement must occupy exactly one node at the same path. Use byte edits for a larger change')
      }
      shift += length-(end-start)
    }
  }
  return {changed,edits:ranges}
}
