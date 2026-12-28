const { existsSync } = require('node:fs')
const { dirname, isAbsolute, join, relative, resolve, sep } = require('node:path')

function launch(cwd,configured,node = 'node',args) {
  const script = configured ? resolve(cwd || '.',configured) : cwd &&
    [join(cwd,'node_modules','crocks','lang','crk'),join(cwd,'lang','crk')].find(existsSync)
  return script ? {command:node,args:[script,...args],options:{cwd}} :
    {command:'crk',args,options:{cwd}}
}
exports.serverFor = (cwd,configured,node)=>launch(cwd,configured,node,['lsp','--stdio'])

const commands = new Map([
  ['crk.build', {label:'Build project',args:['build']}],
  ['crk.quick', {label:'Verify changed checks',args:['verify','--changed','--cases','20']}],
  ['crk.verify',{label:'Verify project (fresh)',args:['verify','--all','--fresh']}]
])
exports.commands = commands

function manifestFor(root,file) {
  let dir = dirname(file)
  const path = relative(root,dir)
  if (isAbsolute(path) || path==='..' || path.startsWith('..'+sep)) return
  while (true) {
    const manifest = join(dir,'crk.json')
    if (existsSync(manifest)) return manifest
    if (dir===root || dir===dirname(dir)) return
    dir = dirname(dir)
  }
}

exports.taskFor = (id,root,file,configured,node)=>{
  const entry = commands.get(id)
  const manifest = manifestFor(root,file)
  if (!entry || !manifest) return
  const spec = launch(root,configured,node,[...entry.args,'--project',manifest])
  return {...spec,label:entry.label}
}
