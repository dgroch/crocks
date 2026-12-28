// VS Code --extensionTestsPath, run only with a disposable 'crk init' project.
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const vscode = require('vscode')

async function eventually(description, probe) {
  const end = Date.now() + 15000
  do {
    const value = await probe()
    if (value) return value
    await new Promise(resolve=>setTimeout(resolve,80))
  } while (Date.now() < end)
  throw new Error('Timed out waiting for '+description)
}

exports.run = async function run() {
  const { workspace, window, commands, languages } = vscode
  const extension = vscode.extensions.getExtension('dgroch.crk-language')
  assert.ok(extension)
  const uri = vscode.Uri.joinPath(workspace.workspaceFolders[0].uri,'src','Main.crk')
  const saved = readFileSync(uri.fsPath,'utf8')
  const doc = await workspace.openTextDocument(uri)
  assert.equal(doc.languageId,'crk')
  assert.equal(doc.isDirty,false)
  assert.match(saved,/twice\(21\)/,'Use a fresh crk init project')
  assert.equal(workspace.getConfiguration('files',uri).get('autoSave'),'off')
  await window.showTextDocument(doc)
  await extension.activate()
  const ask = (method,...args)=>commands.executeCommand('vscode.execute'+method+'Provider',uri,...args)
  const replace = async text=>{
    const edit = new vscode.WorkspaceEdit()
    edit.replace(uri,new vscode.Range(doc.positionAt(0),doc.positionAt(doc.getText().length)),text)
    assert.ok(await workspace.applyEdit(edit))
    assert.ok(doc.isDirty)
  }
  const waitFor = code=>eventually(code,()=>languages.getDiagnostics(uri).find(d=>d.code===code))
  const noErrors = ()=>eventually('a clean buffer',()=>!languages.getDiagnostics(uri).length)
  try {
    const draft = 'module Main export (main)\nimport Text\nmain : () -> Text\nmain() = Text.upper("🎁 " <> show(lenght([" x "])))\n'
    await replace(draft)
    const problem = await waitFor('UNKNOWN_NAME')
    assert.equal(doc.getText(problem.range),'lenght')
    const fixes = await ask('CodeAction',problem.range)
    const fix = fixes.find(a=>a.edit && a.kind?.contains(vscode.CodeActionKind.QuickFix))
    assert.ok(fix,JSON.stringify(fixes))
    assert.ok(await workspace.applyEdit(fix.edit))
    assert.equal(doc.getText(),draft.replace('lenght','length'))
    await noErrors()
    const cursor = doc.positionAt(draft.indexOf('upper')+2)
    const hover = await ask('Hover',cursor)
    assert.match(hover.flatMap(h=>h.contents.map(m=>m.value)).join('\n'),/Text\.upper/)
    assert.match(hover.flatMap(h=>h.contents.map(m=>m.value)).join('\n'),/test "Text.upper"/)
    const links = await ask('Definition',cursor)
    assert.ok(links.some(link=>/\/stdlib\/Text\.crk$/.test((link.targetUri || link.uri).path)))
    await replace('module Main export (main)\nimport Text\nmain : () -> List(Text)\nmain() = map(["hello"], ?transform)\n')
    const hole = await waitFor('UNFILLED_HOLE')
    const completions = await ask('CompletionItem',hole.range.end)
    const pick = completions.items.find(c=>c.label==='Text.upper')
    assert.ok(pick)
    assert.equal(doc.getText(pick.range.replacing || pick.range),'?transform')
    assert.equal(pick.insertText,'Text.upper')
    assert.match(pick.documentation.value,/STRASSE/)
    assert.ok(doc.isDirty)
    assert.equal(readFileSync(uri.fsPath,'utf8'),saved)
    console.log('Crk extension host passed on VS Code '+vscode.version)
  } finally {
    await commands.executeCommand('workbench.action.revertAndCloseActiveEditor')
  }
}
