import { show } from './types.mjs'

// Keep source spellings for the printer, but leave token offsets, trivia,
// grouping and inference variables outside the serializable checked tree.
const trivia = new Set(['line','column','index','start','end','fieldToken','marker','signature',
  'grouped','prefix','keyword','arity','link','lower','upper'])
export function resolved(items) {
  function copy(value) {
    if (!value || typeof value !== 'object') return value
    if (Array.isArray(value)) return value.map(copy)
    const node = {}
    for (const [k,v] of Object.entries(value)) {
      if (trivia.has(k) || v === undefined) continue
      if ((k === 'id' && value.kind === 'call') || (k === 'label' && v === null)) continue
      if (k === 'text' && value.kind !== 'literal' && value.name !== 'Pair') continue
      if (k === 'field' && typeof v === 'boolean') continue
      if (k === 'kind' && v === 'token') continue
      if (k === 'inferred') node.inferred = show(v)
      else if (k === 'effects') node.effects = { needs:[...v.needs].sort(), fails:[...v.fails].sort() }
      else node[k] = copy(v)
    }
    return node
  }
  return copy(items)
}
