// Optional full browser pass. Point CHROMIUM at a local Chromium executable.
// Fulfil the one document from memory so no HTTP server, file permission or
// network connection is required. Leave the page's content policy in force.
import { chromium } from 'playwright-core'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { page as build } from './build.mjs'

const html = process.argv[2] ? await readFile(process.argv[2],'utf8') : await build()
const url = 'http://127.0.0.1/crk-playground.html'
const browser = await chromium.launch({executablePath:process.env.CHROMIUM})
try {
  console.log('Chromium',browser.version())
  for (const [width,height] of [[1360,920],[390,844],[320,660],[850,766]]) {
    const mobile = width<=800
    const context = await browser.newContext({viewport:{width,height},isMobile:mobile,hasTouch:mobile,offline:true})
    const page = await context.newPage()
    const issues = []
    page.on('pageerror',e=>issues.push(e.message))
    page.on('request',r=>{ if (r.url()!==url && !r.url().startsWith('blob:')) issues.push(r.url()) })
    page.setDefaultTimeout(10000)
    await page.route(url,route=>route.fulfill({body:html,contentType:'text/html;charset=utf-8'}))
    await page.goto(url)
    const $ = id=>page.locator('#'+id)
    const source = $('code'), output = $('results')
    const browse = async term=>{
      if (mobile) await $('browse').click()
      await $('term').fill(term)
      await $('term').press('Enter')
    }
    const run = async (expected,button='run')=>{
      await $(button).click()
      await $('timing').filter({hasText:/\d+ ms/}).waitFor()
      const result = await output.innerText()
      assert.match(result,expected)
      return result
    }
    const layout = async ()=>{
      const overflow = await page.evaluate(()=>['html','body','main','.page','.card','#code','#results']
        .filter(s=>{ const e=document.querySelector(s);return e.scrollWidth>e.clientWidth+1 }))
      assert.deepEqual(overflow,[])
    }
    await layout()
    assert.match(await run(/Passed/),/Dear Ada,/)
    const original = await source.inputValue()
    await source.fill(original.replace('Ada','Lee'))
    assert.match(await run(/Passed/),/Dear Lee,/)
    const pending = page.waitForEvent('download')
    await $('downloadCode').click()
    const download = await pending
    assert.equal(download.suggestedFilename(),'Main.crk')
    assert.equal(await readFile(await download.path(),'utf8'),await source.inputValue())
    await browse('round money')
    await run(/Passed.*Number\.to_cents/)
    await layout()
    await source.fill('# 🍐\n'+(await source.inputValue()).replace('402','403'))
    const failure = await run(/Failed/)
    assert.match(failure,/Claim 1/)
    assert.match(failure,/Left\s+402\s+==\s+Right\s+403/)
    await output.locator('button',{hasText:'Go to line'}).click()
    assert.equal(await source.evaluate(e=>e.value.slice(e.selectionStart,e.selectionEnd)),'expect')
    await $('resetCode').click()
    await run(/Passed/)
    await page.goBack()
    await $('title').filter({hasText:'Greeting card'}).waitFor()
    assert.equal(await source.inputValue(),original.replace('Ada','Lee'))
    await source.fill('main : () -> Text\nmain() = "🍏" <> trmi("apple")')
    await run(/unknown name/,'checkCode')
    await output.locator('button').click()
    await output.locator('.pass').waitFor()
    await run(/🍏apple/)
    await source.fill('main:()->Int\nmain()=42')
    await run(/Formatted/,'format')
    assert.match(await source.inputValue(),/main\(\) = 42/)
    await source.fill('main : () -> Text\nmain() = "<b>value</b>"')
    await run(/<b>value<\/b>/)
    assert.equal(await output.locator('b').count(),0)
    await source.fill('main : () -> Int\nmain() = main()')
    // Exercise Stop on the same task as the first click so a fast machine
    // cannot finish an execution between the two events.
    await $('run').evaluate(b=>{ b.click(); b.click() })
    assert.match(await output.innerText(),/Stopped/)
    await $('resetCode').click()
    await run(/Passed/)
    await page.locator('#next button',{hasText:'Stock rollback'}).click()
    await run(/Sampled.*20 cases/)
    await layout()
    await browse('Json.get')
    await run(/Passed.*Json\.get/)
    await $('theme').click()
    await $('guide').click()
    await page.locator('dialog[open]').waitFor()
    await $('dismiss').click()
    await layout()
    if (width===1360) {
      // Use the actual selection, editor and Run button for every snippet.
      const names = await page.evaluate(()=>JSON.parse(document.getElementById('data').textContent).entries.map(e=>e.name))
      assert.ok(names.length)
      for (const name of names) {
        await browse(name)
        assert.equal(await $('title').innerText(),name)
        const result = await run(/Passed/)
        assert.ok(result.includes(name),name+' · '+result)
      }
      console.log('Passed all',names.length,'examples')
    }
    assert.deepEqual(issues,[])
    console.log('Passed',width,height)
    await context.close()
  }
} finally { await browser.close() }
