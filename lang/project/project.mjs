import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { tokenize } from '../checker/source.mjs'
import { parse } from '../checker/parser.mjs'
import { findImport } from '../checker/modules.mjs'
import { check } from '../checker/check.mjs'
import { fingerprint } from '../verify/identity.mjs'

const manifest = 'crk.json'
const compare = (a,b) => a < b ? -1 : a > b ? 1 : 0
const pathString = s => typeof s === 'string' && s.trim() && !s.includes('\0')
const read = path => readFileSync(path,'utf8')

export function findManifest(dir = process.cwd()) {
  for (let here = resolve(dir);;) {
    const path = join(here,manifest)
    if (existsSync(path)) return path
    if (here === dirname(here)) return
    here = dirname(here)
  }
}

export function init(dir = '.') {
  const root = resolve(dir)
  const config = join(root,manifest)
  const file = join(root,'src','Main.crk')
  if (existsSync(config) || existsSync(file))
    throw new Error('crk init would overwrite crk.json or src/Main.crk')
  const contents = {version:1,source:'src',out:'generated',main:'src/Main.crk'}
  mkdirSync(dirname(file),{recursive:true})
  writeFileSync(file,`module Main export (main)

twice : Int -> Int
twice(n) = n * 2

main : () -> Int
main() = twice(21)

test "twice doubles an input" do
  expect twice(21) == 42
end
`,{flag:'wx'})
  writeFileSync(config,JSON.stringify(contents,null,2)+'\n',{flag:'wx'})
  if (!existsSync(join(root,'.gitignore')))
    writeFileSync(join(root,'.gitignore'),'/generated/\n.crk-cache/\n',{flag:'wx'})
  return {root,manifest:config,main:file}
}

// A directory argument without a manifest is also a usable source tree.
// Only implicit discovery walks upward. Paths in crk.json belong to its directory.
export function project(target,options = {}) {
  const path = target ? resolve(target) : findManifest()
  if (!path) throw new Error('no crk.json found. Use crk init DIR, pass a source directory or specify a .crk file')
  const directory = statSync(path).isDirectory()
  const root = directory ? path : dirname(path)
  const file = directory ? join(root,manifest) : path
  let config = {version:1,source:'.',out:'out'}
  const configured = existsSync(file)
  if (configured) {
    try { config = JSON.parse(read(file)) }
    catch (error) { throw new Error(file+': '+error.message) }
    if (!config || Array.isArray(config) || config.version !== 1) throw new Error(file+': expected version 1')
    for (const key of Object.keys(config)) {
      if (!['version','source','out','paths','main'].includes(key)) throw new Error(file+': unknown setting '+key)
    }
    for (const key of ['source','out','main']) {
      if (key in config && !pathString(config[key])) throw new Error(file+': expected a nonempty path for '+key)
    }
    if ('paths' in config && !(Array.isArray(config.paths) && config.paths.every(pathString)))
      throw new Error(file+': paths must be a list of directory names')
  }
  const source = resolve(root,config.source ?? 'src')
  const out = options.out ? resolve(options.out) : resolve(root,config.out ?? 'generated')
  const paths = [...(options.paths || []).map(p=>resolve(p)),source,...(config.paths || []).map(p=>resolve(root,p))]
  const main = config.main ? resolve(root,config.main) : undefined
  if (source === out || source.startsWith(out+sep) || root === out)
    throw new Error('choose a dedicated output directory outside the source ancestors')
  const files = []
  function discover(here) {
    for (const entry of readdirSync(here,{withFileTypes:true})) {
      const next = join(here,entry.name)
      if (entry.name.startsWith('.') || entry.name === 'node_modules' || next === out) continue
      if (entry.isDirectory()) discover(next)
      if (entry.isFile() && next.endsWith('.crk')) files.push(next)
    }
  }
  discover(source)
  if (!files.length) throw new Error('no .crk sources in '+source)
  if (main && !files.includes(main)) throw new Error(file+': main must be a discovered .crk source')
  return {root,manifest:configured ? file : null,source,out,paths:[...new Set(paths)],main,files:files.sort(compare)}
}

// Snapshot source once. Checking and code generation must see exactly the
// same bytes even while a file is being edited. The editor can overlay buffers.
export function plan(project,{readSource = read,holes = false} = {}) {
  const texts = new Map(), names = new Map(), imported = new Set()
  const output = new Map()
  const snapshot = file => {
    if (!texts.has(file)) texts.set(file,readSource(file))
    return texts.get(file)
  }
  const modules = new Map()
  function visit(file,chain = []) {
    if (chain.includes(file)) throw new SyntaxError('import cycle '+[...chain,file].map(f=>basename(f,'.crk')).join(' -> '))
    if (modules.has(file)) return
    let items
    try { items = parse(snapshot(file)) }
    catch (e) { e.file = file; throw e }
    const name = items[0]?.kind === 'module' ? items[0].id : 'Main'
    const stem = basename(file,'.crk')
    if (items[0]?.kind === 'module' && stem !== name)
      throw new SyntaxError(file+': module name must match file stem '+stem)
    if (names.has(name)) throw new SyntaxError('duplicate module '+name+' in '+names.get(name)+' and '+file)
    if (!/^[A-Za-z]\w*$/.test(stem) || stem.toLowerCase() === 'crk_runtime' || output.has(stem.toLowerCase()))
      throw new SyntaxError('reserved or colliding project output '+stem+' in '+file)
    output.set(stem.toLowerCase(),file)
    names.set(name,file)
    const dependencies = []
    for (const decl of items) if (decl.kind === 'import') {
      const target = findImport(file,decl.id,project.paths)
      if (!target) {
        const e = new SyntaxError(decl.line+':'+decl.column+': cannot find module '+decl.id)
        e.file = file
        throw e
      }
      imported.add(target)
      visit(target,[...chain,file])
      dependencies.push(target)
    }
    modules.set(file,{name,file,dependencies})
  }
  for (const file of project.files) visit(file)
  const roots = project.files.filter(file=>!imported.has(file))
  let projectSeparator = '__'
  for (const text of texts.values()) for (const {kind,text:id} of tokenize(text)) {
    if (kind !== 'token' || !/^[A-Za-z]/.test(id)) continue
    while (id.includes(projectSeparator)) projectSeparator += '_'
  }
  const checked = roots.map(file=>{
    try {
      const result = check(snapshot(file),{filename:file,paths:project.paths,projectSeparator,tree:true,graph:true,readSource:snapshot,holes})
      return {file,...result}
    } catch (e) { e.file ??= file; throw e }
  })
  const revision = fingerprint('crk-project-1',[...modules.keys()].map(file=>[relative(project.root,file),texts.get(file)]))
  return {project,revision,modules,roots,checked}
}

export function summary({project,revision,modules,roots}) {
  return {root:project.root,manifest:project.manifest,revision,entries:roots,modules:[...modules.values()]}
}
