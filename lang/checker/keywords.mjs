// Literal names win. Match concepts against names, descriptions and then types.
// Keep the vocabulary small and inspectable. Search never executes the examples.
const groups = [
  'text string strings', 'list lists array arrays', 'dict dictionary dictionaries', 'map transform',
  'look lookup get', 'divide split splitting', 'words word', 'batch batches chunk chunks', 'group grouping',
  'money currency price prices', 'round rounding rounded', 'whitespace spaces', 'case casing',
  'duplicates duplicate dedupe deduplicate unique distinct', 'add sum', 'convert conversion',
  'lowercase lower', 'uppercase upper', 'prefix starts', 'suffix ends', 'remove delete strip',
  'parse parsing read', 'number numbers numeric', 'id identifier identifiers', 'int integer integers', 'date dates calendar',
  'time clock', 'url uri', 'encode encoding serialize stringify', 'decode decoding deserialize',
  'maybe optional', 'error errors failure failures', 'concurrent concurrency parallel',
  'newline newlines lines', 'char chars character characters scalar scalars', 'title capitalise capitalize', 'percent percentage',
  'key keys', 'item items elements', 'index offsets offset', 'average mean', 'frequency frequencies',
  'filter keep', 'sort order ordering ordered', 'empty blank', 'flatten flat', 'fallback default'
]
const concept = new Map(groups.flatMap(row=>row.split(' ').map(w=>[w,row.split(' ')[0]])))
const stop = new Set('a an and at by for from how i in into is my of on or the to using with do can'.split(' '))
const words = s=>s.replace(/([a-z])([A-Z])/g,'$1 $2').toLowerCase().match(/[a-z0-9]+/g) || []
const terms = s=>new Set(words(s).map(w=>concept.get(w) || w))

export function findEntries(entries,term) {
  const raw = term.trim().toLowerCase()
  const tokens = words(term)
  const phrase = tokens.join('_')
  const wanted = [...new Set(tokens.filter(w=>raw.includes('.') || !stop.has(w)))]
  if (!wanted.length) wanted.push(...tokens)
  if (!wanted.length) return []
  const hits = []
  for (const entry of entries) {
    const name = entry.name.toLowerCase()
    const short = name.slice(name.lastIndexOf('.')+1)
    const id = words(entry.name), summary = words(entry.summary)
    const tags = terms(entry.name), description = terms(entry.summary)
    const types = terms(entry.signature.slice(entry.name.length))
    let score = 0, count = 0
    for (const w of wanted) {
      const token = concept.get(w) || w
      const value = id.includes(w) ? 10 : tags.has(token) ? 8 :
        summary.includes(w) ? 6 : description.has(token) ? 5 :
        w.length>=3 && id.some(x=>x.startsWith(w)) ? 4 : types.has(token) ? 1 : 0
      if (value) count++
      score += value
    }
    if (name===raw || name==='prelude.'+raw) score += 2000
    else if (short===raw || short===phrase) score += 1000
    else if (short.includes('_') && ('_'+phrase+'_').includes('_'+short+'_')) score += 16
    else if (wanted.includes(short)) score += 12
    else if (wanted.some(w=>concept.has(w) && concept.get(w)===concept.get(short))) score += 7
    if (id.length===2 && id.every(w=>wanted.some(x=>x===w || concept.has(x) && concept.get(x)===concept.get(w)))) score += 4
    if (!count || score<=count) continue
    if (count === wanted.length) score += 100
    hits.push({entry,score,count})
  }
  const best = Math.max(0,...hits.map(h=>h.score))
  const most = Math.max(0,...hits.map(h=>h.count))
  return hits.filter(h=>h.count===most && h.score >= (best>=1000 ? 1000 : best>=100 ? 100 : Math.max(4,best/2)))
    .sort((a,b)=>b.score-a.score || a.entry.name.localeCompare(b.entry.name))
    .map(h=>h.entry)
}
