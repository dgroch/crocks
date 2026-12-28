import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const example = path=>readFileSync(new URL('../'+path,import.meta.url),'utf8')
const present = file=>lstatSync(file,{throwIfNoEntry:false})
const main = `module Main export (main)

twice : Int -> Int
twice(n) = n * 2

main : () -> Int
main() = twice(21)

test "twice doubles an input" do
  expect twice(21) == 42
end
`

export function init(dir = '.',{template = 'main',agent = false} = {}) {
  const root = resolve(dir)
  const src = join(root,'src')
  const files = new Map()
  const manifest = join(root,'crk.json')
  const config = {version:1,source:'src',out:'generated'}
  const commands = ['crk check','crk verify --all --fresh','crk build']
  if (template === 'main') {
    config.main = 'src/Main.crk'
    files.set(join(src,'Main.crk'),main)
    commands.push('crk run')
  } else if (template === 'library') {
    files.set(join(src,'Tags.crk'),example('examples/library/Tags.crk'))
    files.set(join(root,'report.mjs'),example('examples/library/report.mjs'))
    commands.push('node report.mjs')
  } else if (template === 'host') {
    config.out = 'out'
    files.set(join(src,'Prices.crk'),example('examples/host/Prices.crk'))
    files.set(join(root,'shop.mts'),example('examples/host/shop.mts'))
    commands.push('node shop.mts')
  } else throw new Error('expected --template main, library or host')
  if (agent) files.set(join(root,'AGENTS.md'),example('project/agent.md'))
  files.set(manifest,JSON.stringify(config,null,2)+'\n')
  const ignore = join(root,'.gitignore')
  if (!present(ignore)) files.set(ignore,'/'+config.out+'/\n.crk-cache/\nnode_modules/\n')
  // Check all paths before we create even the source directory.
  const existing = present(src)
  if (existing && !existing.isDirectory()) throw new Error('expected a source directory at '+src)
  for (const file of files.keys()) if (present(file)) throw new Error('crk init would overwrite '+file)
  mkdirSync(src,{recursive:true})
  for (const [file,content] of files) writeFileSync(file,content,{flag:'wx'})
  return {root,template,manifest,files:[...files.keys()],commands,main:config.main && join(root,config.main)}
}
