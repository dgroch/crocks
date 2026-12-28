import { findEntries } from '../checker/keywords.mjs'

const $ = id=>document.getElementById(id)
const data = JSON.parse($('data').textContent)
const {entries,samples} = data
const source = $('code'), choices = $('choices'), results = $('results')
const main = document.querySelector('main')
const compact = matchMedia('(max-width:800px)')
const theme = matchMedia('(prefers-color-scheme:dark)')
const work = URL.createObjectURL(new Blob([data.worker],{type:'text/javascript'}))
const programs = new Map([...samples,...entries].map(row=>[row.name,row]))
const drafts = new Map()
const owner = row=>row.name.split('.')[0]
const modules = [...new Set(entries.map(owner))].sort()
const glyphs = ['mail','braces','clock']
const byName = (a,b)=>a.name.localeCompare(b.name)
const ordered = entries.slice().sort(byName)
let current, active, timer, noticeTimer, cursor = -1

function node(tag,text,kind) {
  const el = document.createElement(tag)
  if (text!==undefined) el.textContent = text
  if (kind) el.className = kind
  return el
}
function icon(name) {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns,'svg'), use = document.createElementNS(ns,'use')
  use.setAttribute('href','#'+name)
  svg.setAttribute('aria-hidden','true')
  svg.append(use)
  return svg
}
function notify(text) {
  clearTimeout(noticeTimer)
  $('notice').textContent = text
  $('notice').hidden = false
  noticeTimer = setTimeout(()=>$('notice').hidden = true,2300)
}
function setTheme(dark) {
  document.documentElement.classList.toggle('dark',dark)
  $('theme').replaceChildren(icon(dark?'sun':'moon'))
  $('theme').setAttribute('aria-pressed',String(dark))
}
setTheme(theme.matches)
$('theme').onclick = ()=>setTheme(!document.documentElement.classList.contains('dark'))
$('guide').onclick = ()=>$('about').showModal()
$('dismiss').onclick = ()=>$('about').close()
$('version').textContent = 'Crk · compiler '+data.compiler.slice(0,12)+' · reference '+data.revision.slice(0,12)
$('stats').textContent = entries.length+' operations · '+modules.length+' modules including Prelude'
for (const name of modules) $('modules').add(new Option(name+' ('+entries.filter(e=>owner(e)===name).length+')',name))

function drawer(open) {
  const visible = open && compact.matches
  $('catalog').classList.toggle('open',visible)
  $('shade').hidden = !visible
  main.inert = document.querySelector('header').inert = visible
  $('browse').setAttribute('aria-expanded',String(visible))
  if (open) { $('term').focus(); $('term').select() }
  else if (compact.matches) $('browse').focus()
}
compact.addEventListener('change',()=>drawer(false))
$('browse').onclick = ()=>drawer(true)
$('hide').onclick = $('shade').onclick = ()=>drawer(false)

function markChoice(scroll) {
  for (const option of choices.querySelectorAll('button')) {
    const selected = option.dataset.name===current.name
    option.classList.toggle('current',selected)
    if (selected) option.setAttribute('aria-current','true')
    else option.removeAttribute('aria-current')
    if (selected && scroll) option.scrollIntoView({block:'nearest'})
  }
}
function renderChoices() {
  const query = $('term').value.trim()
  const group = $('modules').value
  const rows = group ? ordered.filter(row=>owner(row)===group) : ordered
  const fragment = document.createDocumentFragment()
  const heading = text=>fragment.append(node('p',text,'group'))
  const append = row=>{
    const button = node('button')
    button.dataset.name = row.name
    button.title = row.summary
    if (row.signature) {
      const code = node('code')
      const prefix = owner(row)+'.'
      code.append(node('span',prefix),row.name.slice(prefix.length))
      button.append(code)
    } else button.append(icon(glyphs[samples.indexOf(row)]),row.name)
    button.onclick = ()=>select(row)
    fragment.append(button)
  }
  if (!group && !query) {
    heading('Examples')
    samples.forEach(append)
  }
  const found = query ? findEntries(rows,query) : rows
  heading(query ? found.length+' match'+(found.length===1?'':'es') : 'Library · '+(group || 'All'))
  if (!found.length) fragment.append(node('p','No matches. Try fewer words or another module.'))
  found.forEach(append)
  choices.replaceChildren(fragment)
  choices.scrollTop = 0
  cursor = -1
  markChoice(false)
}
$('term').oninput = $('modules').onchange = renderChoices
$('term').onkeydown = e=>{
  if (e.key==='Enter') {
    e.preventDefault()
    choices.querySelector('button')?.click()
  }
  if (e.key==='ArrowDown') { e.preventDefault(); choices.querySelector('button')?.focus() }
}
choices.onkeydown = e=>{
  if (!['ArrowDown','ArrowUp'].includes(e.key)) return
  e.preventDefault()
  const buttons = [...choices.querySelectorAll('button')]
  const at = buttons.indexOf(document.activeElement)
  cursor = Math.min(buttons.length-1,at+(e.key==='ArrowDown'?1:-1))
  if (cursor<0) $('term').focus()
  else buttons[cursor].focus()
}
function related(row) {
  const next = $('next')
  next.replaceChildren(node('small',row.signature?'Related':'Try next'))
  const others = row.signature ? entries.filter(x=>owner(x)===owner(row)) : []
  const index = others.indexOf(row)
  const candidates = row.signature ? [...others.slice(index+1),...others.slice(0,index)] :
    [...samples.filter(x=>x!==row),programs.get('Text.trim')]
  for (const link of candidates.slice(0,3)) {
    const button = node('button',link.name)
    button.onclick = ()=>{
      $('term').value = $('modules').value = ''
      select(link,true)
    }
    next.append(button)
  }
}
function select(row,refresh=false) {
  stop()
  const mobile = $('catalog').classList.contains('open')
  if (mobile) drawer(false)
  current = row
  const sample = !row.signature
  document.title = row.name+' · Crk Playground'
  $('title').textContent = row.name
  $('title').className = sample ? '' : 'api'
  $('intro').textContent = row.summary
  $('category').textContent = sample ? 'Example '+(samples.indexOf(row)+1)+' of '+samples.length : 'Library  /  '+owner(row)
  $('signature').hidden = sample
  $('signature').textContent = row.signature || ''
  if (refresh) renderChoices()
  markChoice(refresh)
  source.value = drafts.get(row.name) ?? row.source
  source.scrollTop = source.scrollLeft = 0
  source.setSelectionRange(0,0)
  renderCode()
  ready()
  related(row)
  main.scrollTop = 0
  if (decodeHash()!==row.name) location.hash = encodeURIComponent(row.name)
}
function decodeHash() {
  try { return decodeURIComponent(location.hash.slice(1)) } catch { return '' }
}
window.onhashchange = ()=>{
  const row = programs.get(decodeHash()) || samples[0]
  if (row!==current) {
    $('term').value = $('modules').value = ''
    select(row,true)
  }
}

function position() {
  const lines = source.value.slice(0,source.selectionEnd).split('\n')
  $('location').textContent = 'Ln '+lines.length+', Col '+([...lines.at(-1)].length+1)
}
function syncScroll() {
  $('colours').style.transform = 'translate('+(-source.scrollLeft)+'px,'+(-source.scrollTop)+'px)'
}
const token = /"(?:[^"\\\n]|\\.)*"|#[^\n]*|\b(?:module|export|import|type|error|if|then|else|do|end|match|test|law|for|when|given|needs|fails|fail|true|false|service|provider|state|contract|with|expect|parallel|race|retry|attempt|cleanup|ensure|and|or|not)\b|\b[A-Z]\w*|\b\d+(?:\.\d+)?d?|\b[a-z]\w*(?=\()/g
function renderCode() {
  const text = source.value
  if (current.source!==text) drafts.set(current.name,text)
  else drafts.delete(current.name)
  $('edited').hidden = $('resetCode').disabled = !drafts.has(current.name)
  const name = text.match(/^\s*module\s+([A-Z]\w*)/m)?.[1] || 'Main'
  $('filename').textContent = name+'.crk'
  $('command').textContent = 'crk verify '+name+'.crk --all --fresh'
  const paint = document.createDocumentFragment()
  // One gutter number per logical line, even when text wraps on a narrow screen.
  // Highlight with text nodes so strings and comments never become HTML.
  const lines = text.split('\n')
  if (lines.length>2000) paint.append(text+'\n')
  else for (const [i,line] of lines.entries()) {
    const row = node('span',undefined,'line')
    row.dataset.line = i+1
    let last = 0
    for (const m of line.matchAll(token)) {
      const [part] = m
      const colour = part[0]==='"' ? 'lit' : part[0]==='#' ? 'comment' : /^[A-Z]/.test(part) ? 'type' :
        /^\d/.test(part) ? 'num' : line[m.index+part.length]==='(' ? 'fn' : 'kw'
      row.append(line.slice(last,m.index),node('span',part,colour))
      last = m.index+part.length
    }
    row.append(line.slice(last))
    paint.append(row)
  }
  $('colours').replaceChildren(paint)
  position()
  syncScroll()
}
function ready() {
  $('timing').textContent = ''
  results.replaceChildren(node('p','Run the code to see results here.'))
}
function change() {
  stop()
  renderCode()
  ready()
}
source.maxLength = 100000
source.oninput = change
source.onscroll = syncScroll
source.addEventListener('selectionchange',position)
source.onkeyup = source.onclick = position
// Match the textarea's available line width, including on systems with scrollbars.
new ResizeObserver(()=>{
  $('colours').style.width = source.clientWidth+'px'
  syncScroll()
}).observe(source)
$('resetCode').onclick = ()=>{
  source.value = current.source
  source.scrollTop = source.scrollLeft = 0
  source.setSelectionRange(0,0)
  change()
}
$('copyCode').onclick = async ()=>{
  try {
    await navigator.clipboard.writeText(source.value)
    notify('Copied Crk source')
  } catch {
    source.focus()
    source.select()
    notify('Source selected. Use Copy to copy it.')
  }
}
$('downloadCode').onclick = ()=>{
  const url = URL.createObjectURL(new Blob([source.value],{type:'text/plain;charset=utf-8'}))
  const link = node('a')
  link.href = url
  link.download = $('filename').textContent
  link.click()
  setTimeout(()=>URL.revokeObjectURL(url),1000)
}

function stop() {
  clearTimeout(timer)
  active?.terminate()
  active = undefined
  $('format').disabled = $('checkCode').disabled = false
  $('run').replaceChildren(icon('play'),node('span','Run'),node('kbd',/Mac/.test(navigator.platform)?'⌘ ↵':'Ctrl ↵'))
  $('run').classList.remove('busy')
}
function problem(text) { results.append(node('p',text,'problem')) }
function message(text,ok) {
  const row = node('p',undefined,ok?'pass':'problem')
  row.append(icon(ok?'check':'close'),text)
  results.append(row)
}
function range(snapshot,span) {
  const bytes = new TextEncoder().encode(snapshot)
  const offset = index=>new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes.subarray(0,index)).length
  return [offset(span.start),offset(span.end)]
}
function goTo(snapshot,location) {
  const button = node('button','Go to line '+location.line)
  button.onclick = ()=>{
    if (source.value!==snapshot) return
    const [start,end] = range(snapshot,location.span)
    source.focus()
    source.setSelectionRange(start,end)
    const row = $('colours').children[location.line-1]
    if (row) source.scrollTop = row.offsetTop - source.clientHeight/2
    source.scrollIntoView({block:'nearest'})
    syncScroll()
    position()
  }
  results.append(button)
}
function show(data,snapshot) {
  results.replaceChildren()
  if (data.formatted!==undefined) {
    if (data.formatted!==snapshot) {
      source.value = data.formatted
      renderCode()
      message('Formatted',true)
    } else message('Already formatted',true)
  } else if (data.error) {
    problem((data.line ? 'Line '+data.line+', column '+data.column+' · ' : '')+data.error)
    if (data.hint) results.append(node('p',data.hint))
    if (data.edit) {
      const {text} = data.edit
      const fix = node('button',text ? 'Apply “'+text+'”' : 'Remove label')
      fix.onclick = ()=>{
        if (source.value!==snapshot) return
        source.setRangeText(text,...range(snapshot,data.edit),'end')
        change()
        run('check')
      }
      results.append(fix)
    }
  } else if (data.checked) message('Type-check passed',true)
  else {
    for (const line of data.console) results.append(node('pre',line))
    if (data.value!==undefined) results.append(node('pre',data.value))
    if (data.note) results.append(node('p',data.note))
    for (const c of data.checks) {
      const passed = ['Passed','Sampled','Exhaustive'].includes(c.status)
      const count = ['Sampled','Exhaustive'].includes(c.status) ? ' · '+c.accepted+' cases' : ''
      message(c.status+' · '+c.name+count,passed)
      if (c.reason) results.append(node('p',(c.claim ? 'Claim '+c.claim+' · ' : '')+c.reason))
      if (c.comparison) {
        const {left,operator,right} = c.comparison
        results.append(node('pre','Left  '+left+'\n'+operator+'\nRight '+right))
      }
      if (c.counterexample) results.append(node('pre','Counterexample · '+c.counterexample))
      if (c.location) goTo(snapshot,c.location)
    }
  }
  const out = document.querySelector('.console')
  if (out.getBoundingClientRect().bottom>innerHeight) out.scrollIntoView({block:'nearest'})
}

function run(action) {
  if (active) {
    stop()
    results.replaceChildren(node('p','Stopped.'))
    return
  }
  const snapshot = source.value
  const start = performance.now()
  let worker
  try { worker = active = new Worker(work,{type:'module'}) }
  catch {
    results.replaceChildren()
    problem('This browser cannot start a local worker. Open the downloaded HTML in a modern browser.')
    return
  }
  $('run').replaceChildren(icon('square'),node('span','Stop'))
  $('run').classList.add('busy')
  $('format').disabled = $('checkCode').disabled = true
  $('timing').textContent = ''
  results.replaceChildren(node('p','Working…'))
  const finish = response=>{
    if (worker!==active || source.value!==snapshot) return
    stop()
    $('timing').textContent = Math.round(performance.now()-start)+' ms'
    show(response,snapshot)
  }
  worker.onmessage = event=>finish(event.data)
  worker.onerror = e=>finish({error:e.message || 'The browser could not run the isolated compiler.'})
  timer = setTimeout(()=>finish({error:'Stopped after 5 seconds. Check for an infinite loop or use the CLI.'}),5000)
  worker.postMessage({source:snapshot,action})
}
$('run').onclick = ()=>run('run')
$('checkCode').onclick = ()=>run('check')
$('format').onclick = ()=>run('format')
document.addEventListener('keydown',e=>{
  if ($('about').open) return
  if (e.key==='Escape' && $('catalog').classList.contains('open')) drawer(false)
  if (e.key==='/' && !['INPUT','TEXTAREA','SELECT'].includes(e.target.tagName)) {
    e.preventDefault()
    drawer(true)
  }
  if ((e.ctrlKey || e.metaKey) && e.key==='Enter' && !$('catalog').classList.contains('open')) {
    e.preventDefault()
    run('run')
  }
})
select(programs.get(decodeHash()) || samples[0],true)
