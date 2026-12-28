import { catalog, commandInfo, commandText, indexText } from '../project/help.mjs'
import { readFileSync } from 'node:fs'
import { fingerprint } from '../verify/identity.mjs'

const doc = name => readFileSync(new URL('../'+name,import.meta.url),'utf8')
const topics = ['start','queries','syntax','collections','effects','modules','services','javascript','testing','reference']

const aliases = new Map(Object.entries({
  basics:'start',intro:'start',introduction:'start',quickstart:'start',
  types:'syntax',patterns:'syntax',functions:'syntax',lists:'collections',generics:'modules',interfaces:'modules',
  error:'effects',errors:'effects',blocks:'effects',needs:'effects',fails:'effects',
  imports:'modules',exports:'modules',providers:'services',contracts:'services',
  js:'javascript',ts:'javascript',typescript:'javascript',ffi:'javascript',adapters:'javascript',
  test:'testing',tests:'testing',laws:'testing',verification:'testing',tools:'queries'
}))

function samples() {
  return [...doc('SAMPLES.md').matchAll(/^## (\d+)\. (.+?)\n[\s\S]*?^~~~elixir\n([\s\S]*?)^~~~$/gm)]
    .map(([,id,title,source])=>({id:Number(id),title,source}))
}

export function learn([command,...args],output) {
  const raw = args.join(' ').trim().toLowerCase()
  const target = command==='learn' ? aliases.get(raw) || raw : raw
  const guide = doc('SKILL.md')
  const version = Number(guide.match(/agent guide · version (\d+)/)[1])
  const examples = samples()
  const result = {version,revision:fingerprint(guide,examples,catalog.map(c=>commandInfo(c.name)))}
  let content
  if (command === 'examples' || /^\d+$/.test(target)) {
    const one = /^\d+$/.test(target)
    const selected = examples.filter(e=>one ? e.id === Number(target) :
      (e.title+'\n'+e.source).toLowerCase().includes(target))
    if (!selected.length) { output.error('no matching sample. Try crk examples'); return 1 }
    result.examples = selected.map(({id,title,source})=>one ? {id,title,source} : {id,title})
    content = result.examples.map(e=>e.id+'. '+e.title+(e.source ? '\n\n'+e.source.trimEnd() : '')).join('\n')
  } else {
    result.topics = topics
    const parts = guide.split(/^## /m).slice(1)
    if (parts.length !== topics.length) throw new Error('update Crk guide topic index')
    if (!target) {
      content = [
        'Crk · agent guide '+version,
        'Start in a fresh directory with crk init DIR. From a project root:',
        '  crk doctor                    compiler, project paths, build inventory and adapters',
        '  crk library [MODULE]          list shipped modules and public signatures',
        '  crk find "round money"       find operations by task and get runnable Crk tests',
        '  crk explore                   imports, services, exports and checks',
        '  crk context Module.name       focus on source, related types, callers and checks',
        '  crk edit FILE < patch.json    preview a replacement against a source revision',
        '  crk search "Text -> Bool"     match the type of a value',
        '  crk hole name FILE            infer the type of ?name before filling it',
        '  crk check --suggest --json    inspect errors without running adapters',
        '  crk verify --changed --cases 20  select affected checks during local edits',
        '  crk watch [check|build|verify]   repeat on save',
        '  crk verify --all --fresh      final ordinary checks',
        '  crk build                     emit JS and .d.ts files',
        '',
        examples[0].source.trimEnd(),
        '',
        'Write signatures before equations. Use () for zero arguments and do … end for steps.',
        'Ordinary callbacks are pure. Declare services with needs and errors with fails.',
        'Use trusted adapters for build and verify. Run --integration only with intended accounts.',
        'crk learn TOPIC · '+topics.join(', '),
        'crk examples WORD · search samples. crk learn 3 · print the checkout sample.',
        'crk learn commands · list commands. crk learn help COMMAND · show options and examples.'
      ].join('\n')
    } else if (target==='commands') {
      result.commands = catalog
      content = indexText
    } else if (target === 'all') content = guide.trimEnd()
    else if (topics.includes(target)) content = '## '+parts[topics.indexOf(target)].trimEnd()
    else {
      const info = commandInfo(target.replace(/^help\s+/, ''))
      if (!info) { output.error('unknown topic. Use crk learn '+topics.join(' | ')+' or crk help COMMAND'); return 2 }
      result.commandInfo = info
      content = commandText(info)
    }
    result.content = content
  }
  output.log(output.json ? JSON.stringify(result) : content)
  return 0
}

export function projectText(result) {
  const {modules,counts} = result
  const lines = [counts.modules+' modules, '+counts.exports+' exported signatures, '+counts.checks+' declared checks']
  for (const m of modules) {
    lines.push('',m.name+(result.entries.includes(m.file) ? ' (entry)' : '')+' · '+m.file)
    if (m.imports.length) lines.push('  imports '+m.imports.join(', '))
    if (m.services.length) lines.push('  services '+m.services.join(', '))
    if (m.adapters.length) lines.push('  foreign '+[...new Set(m.adapters.map(a=>a.specifier))].join(', '))
    if (m.exports.length) lines.push('  exports '+m.exports.map(f=>f.name.slice(m.name.length+1)).join(', '))
    lines.push('  checks '+m.checks.length)
  }
  lines.push('', 'Use crk show Module.name or crk explore --json for details. Counts describe source, not executed coverage.')
  return lines.join('\n')
}

export function libraryText({modules,target}) {
  const lines = []
  for (const m of modules) {
    if (!target) {
      lines.push(m.name.padEnd(10)+m.exports.length+' operations · '+m.exports.slice(0,5).map(f=>f.name.split('.').at(-1)).join(', '))
      continue
    }
    lines.push((m.name === 'Prelude' ? 'Prelude · always in scope' : 'import '+m.name)+'\n')
    if (m.types.length) lines.push('Types and interfaces · '+m.types.map(t=>t.name).join(', '))
    for (const f of m.exports) lines.push(f.name+' : '+f.type+
      (f.given.length ? ' given '+f.given.join(', ') : '')+
      (f.needs.length ? ' needs '+f.needs.join(', ') : '')+
      (f.fails.length ? ' fails '+f.fails.join(', ') : ''))
  }
  lines.push('', 'Use crk library Text, crk find "split by whitespace" or crk search "Text -> Bool" --library.')
  return lines.join('\n')
}
