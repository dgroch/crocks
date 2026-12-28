import { lstatSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { catalog } from '../checker/catalog.mjs'
import { standardDirectory } from '../checker/modules.mjs'
import { compilerRevision } from '../verify/identity.mjs'
import { findManifest, project, plan, summary } from './project.mjs'
import { inspectOutput } from './build.mjs'

function version() {
  return {draft:3,compiler:compilerRevision(),executable:fileURLToPath(new URL('../crk',import.meta.url)),
    node:process.version,platform:process.platform,architecture:process.arch}
}
function headline(v) {
  return 'Crk draft '+v.draft+' · compiler '+v.compiler.slice(0,12)+' · Node.js '+v.node+' '+v.platform+'/'+v.architecture
}

export function versionCli(args,output) {
  if (args.length) { output.error('usage: crk --version [--json]'); return 2 }
  const result = version()
  output.log(output.json ? JSON.stringify(result) : headline(result))
  return 0
}

export function doctor(target,options,output) {
  const tool = version()
  const report = {tool,standardDirectory,warnings:[],adapters:[],commands:[]}
  const lines = [headline(tool),'CLI · '+tool.executable,'Library · '+standardDirectory]
  if (Number(process.versions.node.split('.')[0]) < 22) report.warnings.push('Use Node.js 24 for the supported compiler environment.')
  const manifest = target ?? findManifest()
  let status = 0
  if (!manifest) {
    lines.push('No crk.json above this directory.')
    report.commands.push('crk init DIR','crk learn')
  } else {
    const p = project(manifest,options)
    report.source = p.source
    report.out = p.out
    report.paths = p.paths
    lines.push('Project · '+p.root,'Source · '+p.source,'Build · '+p.out)
    for (const path of p.paths)
      if (!statSync(path,{throwIfNoEntry:false})?.isDirectory()) report.warnings.push('Missing import directory '+path)
    const data = plan(p)
    report.project = summary(data)
    const {modules} = catalog(data.checked.map(c=>c.graph))
    lines.push('Checked '+data.modules.size+' modules from '+data.roots.length+' entries')
    for (const {name,adapters} of modules.values()) for (const a of adapters) {
      const host = a.specifier.startsWith('host:')
      report.adapters.push({module:name,specifier:a.specifier,host,operations:a.methods.length})
    }
    if (report.adapters.length) {
      const count = report.adapters.reduce((n,a)=>n+a.operations,0)
      lines.push(count+' foreign operations · '+[...new Set(report.adapters.map(a=>a.specifier))].join(', '))
      if (report.adapters.some(a=>!a.host)) report.warnings.push('File or package adapters are checked at build time. Only build trusted projects.')
      report.commands.push('crk interop')
    }
    const tsconfig = join(p.root,'tsconfig.json')
    if (lstatSync(tsconfig,{throwIfNoEntry:false})) report.typescript = tsconfig
    report.generated = inspectOutput(p.out)
    const {managed,missing,modified} = report.generated
    if (!managed) lines.push('No managed output yet.')
    else lines.push('Inventory · '+report.generated.count+' artifacts, '+missing.length+' missing, '+modified.length+' modified')
    if (modified.length) {
      report.warnings.push('Review modified output before rebuilding · '+modified.join(', '))
      status = 1
    }
    report.commands.push(managed && !missing.length ? 'crk build --check' : 'crk build','crk context','crk verify --all --fresh')
  }
  for (const warning of report.warnings) lines.push('Warning · '+warning)
  lines.push('Next · '+report.commands.join(' · '))
  output.log(output.json ? JSON.stringify(report) : lines.join('\n'))
  return status
}
