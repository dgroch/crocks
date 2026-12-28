const vscode = require('vscode')
const { LanguageClient } = require('vscode-languageclient/node')
const { basename } = require('node:path')
const { serverFor, taskFor, commands } = require('./server.cjs')

const clients = []

const relevant = uri=>uri?.scheme==='file' && (uri.fsPath.endsWith('.crk') || basename(uri.fsPath)==='crk.json')

// Running the compiler is an explicit workspace action. Keep language-server
// traffic, draft buffers and command execution separate.
async function run(id) {
  const {workspace,window} = vscode
  if (!workspace.isTrusted) return
  const uri = window.activeTextEditor?.document.uri
  const folder = relevant(uri) && workspace.getWorkspaceFolder(uri)
  if (!folder) {
    void window.showWarningMessage('Open a Crk source file or crk.json in a workspace folder.')
    return
  }
  if (workspace.textDocuments.some(doc=>doc.isDirty && relevant(doc.uri) && workspace.getWorkspaceFolder(doc.uri)===folder)) {
    void window.showWarningMessage('Save the edited Crk files and crk.json in this workspace folder before running a project task.')
    return
  }
  const config = workspace.getConfiguration('crk',folder.uri)
  const spec = taskFor(id,folder.uri.fsPath,uri.fsPath,config.get('serverPath'),config.get('nodePath'))
  if (!spec) {
    void window.showWarningMessage('No crk.json found between this file and the workspace folder.')
    return
  }
  const process = new vscode.ProcessExecution(spec.command,spec.args,spec.options)
  const task = new vscode.Task({type:'crk',id},folder,spec.label,'Crk',process,[])
  task.group = id==='crk.build' ? vscode.TaskGroup.Build : vscode.TaskGroup.Test
  task.presentationOptions = {reveal:vscode.TaskRevealKind.Always,panel:vscode.TaskPanelKind.Dedicated,clear:true}
  await vscode.tasks.executeTask(task)
  return true
}

async function activate(context) {
  if (!vscode.workspace.isTrusted) return
  for (const id of commands.keys()) context.subscriptions.push(vscode.commands.registerCommand(id,()=>run(id)))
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
