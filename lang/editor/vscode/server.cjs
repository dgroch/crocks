const { existsSync } = require('node:fs')
const { join, resolve } = require('node:path')

exports.serverFor = (cwd,configured,node = 'node')=>{
  const script = configured ? resolve(cwd || '.',configured) : cwd &&
    [join(cwd,'node_modules','crocks','lang','crk'),join(cwd,'lang','crk')].find(existsSync)
  const args = ['lsp','--stdio']
  return script ? {command:node,args:[script,...args],options:{cwd}} :
    {command:'crk',args,options:{cwd}}
}
