import { createHash } from 'node:crypto'
import { readdirSync,readFileSync } from 'node:fs'

// Versioned, length-delimited components. Checked syntax has already removed
// comments, positions and inference links. Sort object keys, preserve lists.
export function fingerprint(...parts) {
  const hash = createHash('sha256')
  for (const part of parts) {
    const text = JSON.stringify(part,(_,v) => v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])) : v)
    hash.update(String(Buffer.byteLength(text))+':').update(text)
  }
  return hash.digest('hex')
}

export function compilerRevision() {
  const files = []
  for (const dirname of ['checker','compiler','verify','project','stdlib']) {
    const dir = new URL('../'+dirname+'/',import.meta.url)
    for (const file of readdirSync(dir).sort()) {
      if (file.endsWith('.test.mjs') || !/\.(mjs|crk|ts)$/.test(file)) continue
      files.push([dirname,file,readFileSync(new URL(file,dir),'utf8')])
    }
  }
  return fingerprint(files)
}

export function toolchain() {
  return fingerprint(compilerRevision(),process.versions,process.platform,process.arch,process.execArgv)
}

export function identities(tree,config,timeout,version,selection = false) {
  // A conservative common dependency set covers every instance, provider,
  // initializer, service law and runtime selection. Include their callees too.
  const equations = new Map()
  for (const d of tree) if (d.kind === 'eq') {
    if (!equations.has(d.id)) equations.set(d.id,[])
    equations.get(d.id).push(d)
  }
  const common = tree.filter(d=>!['test','law','eq'].includes(d.kind))
  const signature = fingerprint(common.filter(d=>d.kind === 'sig'))
  const base = fingerprint('crk-audit-1',version,toolchain(),signature,config,timeout ?? 30000,common)
  const hashes = new Map([...equations].map(([id,rows])=>[id,fingerprint(rows)]))
  // Collect a whole reachable group before hashing. Cycles need no recursive
  // digest, and untaken branches and passed function values remain dependencies.
  function visit(node,seen) {
    if (!node || typeof node !== 'object') return
    const id = node.kind === 'ref' ? node.id : node.kind === 'record' ? node.base : undefined
    if (equations.has(id) && !seen.has(id)) {
      seen.add(id)
      visit(equations.get(id),seen)
    }
    for (const child of Object.values(node)) visit(child,seen)
  }
  const shared = new Set()
  visit(common,shared)
  // Ordinary audit keys keep the full tree for generated jobs. For local
  // selection, the fixed prelude suite can depend on runtime names, but not
  // an unrelated example body. Include shadows and every dynamic target.
  if (selection) {
    const prelude = readFileSync(new URL('../checker/prelude.crk',import.meta.url),'utf8')
    const names = new Set([...prelude.matchAll(/^\s*([a-z]\w*)\s*:/gm)].map(m=>m[1]))
    for (const id of equations.keys()) if (names.has(id)) visit({kind:'ref',id},shared)
  }
  const preludeKey = fingerprint(base,[...shared].sort().map(id=>[id,hashes.get(id)]))
  const all = fingerprint(base,tree)
  return (job,index) => {
    const {name,substitution,evidence,source} = job
    if (!source) return fingerprint(selection && job.builtin ? preludeKey : all,index,name,substitution || {},evidence || '')
    const deps = new Set(shared)
    visit(source,deps)
    return fingerprint(base,index,name,source,substitution || {},[...deps].sort().map(id=>[id,hashes.get(id)]))
  }
}
