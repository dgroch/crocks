// Acceptance tests run against the public command and its generated files.
// No compiler or runner imports. Pass --cli to test a separately installed copy.
import { spawnSync } from 'node:child_process'
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { agents, library } from './evaluation/scenarios.mjs'
import { interop } from './evaluation/interop.mjs'
import { projects } from './evaluation/projects.mjs'

const usage = 'node lang/evaluate.mjs [--cli PATH_TO_CRK] [--json] [--tsc PATH_TO_TSC]'
const args = process.argv.slice(2)
function optionPath() {
  if (!args.length || args[0].startsWith('--')) { console.error(usage); process.exit(2) }
  return resolve(args.shift())
}
let cli = fileURLToPath(new URL('./crk',import.meta.url)), json = false, tsc
while (args.length) {
  const flag = args.shift()
  if (flag === '--json') json = true
  else if (flag === '--cli') cli = optionPath()
  else if (flag === '--tsc') tsc = optionPath()
  else if (flag === '--help') { console.log(usage); process.exit(0) }
  else { console.error(usage); process.exit(2) }
}

const root = mkdtempSync(join(tmpdir(),'crk-acceptance-'))
const report = {version:1,node:process.version,platform:process.platform,tsc:!!tsc,areas:[]}
const log = text=>{ if (!json) console.log(text) }
const read = path=>readFileSync(path,'utf8')
const write = (path,contents)=>{
  mkdirSync(dirname(path),{recursive:true})
  writeFileSync(path,contents)
}
function command(cwd,args,options = {}) {
  // Regular files also work where child-process pipes are unavailable.
  const stdin = join(root,'stdin'), out = join(root,'stdout'), error = join(root,'stderr')
  write(stdin,options.input ?? '')
  const stdio = [openSync(stdin,'r'),openSync(out,'w'),openSync(error,'w')]
  try {
    const child = spawnSync(options.bin || process.execPath,args,{cwd,stdio,timeout:90000})
    if (child.error) throw child.error
    const result = read(out)
    if (![options.status ?? 0].flat().includes(child.status))
      throw new Error(args.slice(0,5).join(' ')+' exited '+(child.signal || child.status)+'\n'+
        (read(error)+'\n'+result).trim().slice(0,1200))
    return result
  } finally { for (const fd of stdio) closeSync(fd) }
}

function crk(cwd,args,options) {
  return JSON.parse(command(cwd,[cli,...args,'--json'],options))
}
async function area(name,body) {
  const group = {name,checks:[],passed:0}
  report.areas.push(group)
  const start = performance.now()
  log('\n'+name)
  async function exercise(task,fn) {
    const row = {task,ok:false}
    group.checks.push(row)
    let timer
    try {
      await Promise.race([fn(),new Promise((_,reject)=>{
        timer = setTimeout(()=>reject(new Error('Callback timed out')),15000)
      })])
      row.ok = true
      group.passed++
      log('  ✓ '+task)
    } catch (error) {
      row.reason = (error.message || String(error)).slice(0,1500)
      log('  × '+task+'\n    '+row.reason)
    } finally { clearTimeout(timer) }
  }
  const cwd = join(root,'area'+report.areas.length)
  mkdirSync(cwd)
  try {
    await body({cwd,read,write,command,crk,cli,exercise,tsc})
    if (group.checks.length !== 10) throw new Error('expected ten distinct workflows')
  } catch (error) {
    group.error = error.message
    log('  Setup failed · '+group.error)
  }
  group.ms = Math.round(performance.now()-start)
}

try {
  write(join(root,'package.json'),'{"type":"commonjs","private":true}')
  report.compiler = crk(root,['--version']).compiler
  if (tsc) report.typescript = command(root,[tsc,'--version']).trim()
  log('Crk '+report.compiler.slice(0,12)+' · '+report.node)
  await area('Developer and LLM tools',agents)
  await area('Standard library',library)
  await area('JavaScript interoperability',interop)
  await area('Project and build tooling',projects)
  report.passed = report.areas.reduce((n,a)=>n+a.passed,0)
  report.total = 40
  report.ok = report.areas.every(a=>!a.error && a.passed===10)
  log('\n'+report.passed+' of '+report.total+' workflows passed. '+(tsc ? 'Strict TypeScript included.' : 'Pass --tsc for strict TypeScript checks.'))
} catch (error) {
  report.ok = false
  report.error = error.message
  log(report.error)
} finally {
  rmSync(root,{recursive:true,force:true})
}
if (json) console.log(JSON.stringify(report,null,2))
if (!report.ok) process.exitCode = 1
