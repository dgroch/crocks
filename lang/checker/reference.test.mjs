import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { exampleFor, exampleNames, findEntries } from './reference.mjs'
import { reference } from './find.mjs'
import { check } from './check.mjs'
import { catalog } from './catalog.mjs'
import { cli } from '../compiler/cli.mjs'
import { plan, project } from '../project/project.mjs'
import { verify } from '../verify/runner.mjs'

const directory = fileURLToPath(new URL('../examples/reference/',import.meta.url))

test('each public operation has one standalone test that directly calls that operation',async ()=>{
  const {entries} = reference()
  const names = entries.map(e=>e.name).sort()
  assert.deepEqual(exampleNames().sort(),names)
  assert.equal(exampleFor('Text.upper',join(directory,'Text.crk')),undefined)
  for (const entry of entries) {
    const {graph} = check(entry.source,{filename:join(directory,'Main.crk'),graph:true})
    const {nodes} = catalog([graph])
    assert.ok(nodes.get('Main.'+entry.name)?.refs.has(entry.name),entry.name)
    assert.equal(findEntries(entries,entry.name)[0]?.name,entry.name)
  }
  const passed = new Set()
  const {roots} = plan(project(directory))
  for (const file of roots) {
    const result = await verify(file,{cases:5,fresh:true})
    assert.equal(result.ok,true,file)
    for (const c of result.checks) if (c.status==='Passed') passed.add(c.name)
  }
  assert.deepEqual(names.filter(n=>!passed.has(n)),[])
})

test('library task search accepts phrases, camel case, ambiguous names and empty results',()=>{
  const {entries} = reference()
  for (const [term,wanted] of Object.entries({
    'round money':'Number.to_cents',
    'splitting a string':'Prelude.split',
    'list filter':'Prelude.filter',
    'how do I divide a list into batches':'List.chunks',
    'dictionary lookup':'Dict.get',
    'split by whitespace':'Text.words',
    'read large JSON ID':'Json.as_int',
    'uppercase string':'Text.upper',
    'sort by key':'Prelude.sort_by',
    'groupBy':'Dict.group_by',
    'dedupe':'Prelude.unique',
    'URL encode':'Url.encode',
    'month end':'Date.end_of_month'
  })) assert.equal(findEntries(entries,term)[0]?.name,wanted,term)
  assert.deepEqual(findEntries(entries,'trim').map(e=>e.name),['Prelude.trim','Text.trim'])
  assert.deepEqual(findEntries(entries,'bananagram'),[])
})

test('CLI find returns a page or an exact runnable test and refuses ambiguous source requests',async ()=>{
  const lines = []
  const output = {log:s=>lines.push(s),error:s=>lines.push(s)}
  assert.equal(await cli(['find','split','by','whitespace','--json'],output),0)
  const hit = JSON.parse(lines.pop())
  assert.equal(hit.matches[0].name,'Text.words')
  assert.equal(await cli(['find','Text.words','--source'],output),0)
  assert.equal(lines.pop(),hit.matches[0].source.trimEnd())
  assert.equal(await cli(['find','trim','--source'],output),1)
  assert.match(lines.pop(),/qualified name/)
  assert.equal(await cli(['find','trim','--limit','1','--offset','1','--json'],output),0)
  const page = JSON.parse(lines.pop())
  assert.deepEqual([page.total,page.matches.length,page.matches[0].name],[2,1,'Text.trim'])
  assert.equal(await cli(['find','sum','--limit','-1','--json'],output),2)
  assert.equal(JSON.parse(lines.pop()).ok,false)
  assert.equal(await cli(['find','--json'],output),2)
})
