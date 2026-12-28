const vscode = require('vscode')
const { LanguageClient } = require('vscode-languageclient/node')
const { serverFor } = require('./server.cjs')

const clients = []

async function activate(context) {
  if (!vscode.workspace.isTrusted) return
  const folders = vscode.workspace.workspaceFolders || [undefined]
  for (const folder of folders) {
    if (folder && folder.uri.scheme !== 'file') continue
    const config = vscode.workspace.getConfiguration('crk',folder?.uri)
    const launch = serverFor(folder?.uri.fsPath,config.get('serverPath'),config.get('nodePath'))
    const relative = glob => folder ? new vscode.RelativePattern(folder,glob) : glob
    const watchers = ['**/*.crk','**/crk.json'].map(glob=>vscode.workspace.createFileSystemWatcher(relative(glob)))
    context.subscriptions.push(...watchers)
    const selector = {scheme:'file',language:'crk'}
    if (folder) selector.pattern = relative('**/*.crk')
    const name = folder ? 'Crk · '+folder.name : 'Crk'
    const client = new LanguageClient('crk',name,launch,{
      documentSelector:[selector],
      workspaceFolder:folder,
      synchronize:{fileEvents:watchers}
    })
    await client.start()
    clients.push(client)
  }
}
async function deactivate() {
  await Promise.all(clients.splice(0).map(client=>client.stop()))
}
module.exports = {activate,deactivate}
