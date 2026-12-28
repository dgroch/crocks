# Crk language server

Use Node.js 24. The server has no npm dependencies. It reads standard Language Server Protocol requests on stdin, returns framed JSON-RPC messages on stdout and exits on the normal shutdown and exit sequence.

* In a source checkout run `./lang/crk lsp`. In an application use `node_modules/.bin/crk lsp`.
* The [optional VS Code client](vscode/README.md) includes highlighting, checked snippets, manifest completion and explicit project build and verification commands. It uses the workspace compiler. Its own dependencies are separate from the server.
* Any stdio LSP client can associate `*.crk` with the language ID `crk`. Use a folder containing `crk.json` as the project root. With a standalone file the server can resolve sibling modules and the standard library.

For Neovim 0.11 or later, put the compiler on PATH and add this to your Lua configuration.

```lua
vim.filetype.add({ extension = { crk = 'crk' } })
vim.lsp.config('crk', {
  cmd = { 'crk', 'lsp' },
  filetypes = { 'crk' },
  root_markers = { 'crk.json', '.git' },
})
vim.lsp.enable('crk')
```

## Features

| Action | Behaviour |
|---|---|
| Check while editing | A new or changed buffer replaces its on-disk text, including for callers. Incremental UTF-16 changes, CRLF and non-BMP text are supported. The checker reports the first blocking error for each open graph. |
| Quick fix | Source edits from the checker replace names, fields and labels or add missing effects. The server rejects stale diagnostic revisions and sends versioned edits when supported. Review signature changes before applying. |
| Hover and navigation | Inspect signatures and local types. Library operations include a summary and runnable example on hover and completion. Follow symbols to their definitions or find references in the checked project. Document and workspace symbols provide an outline. |
| Completion | Browse imported modules and exposed record fields, or put a hole such as `?transform` in an otherwise valid expression for type-directed local and named suggestions. Hole suggestions replace the question mark too. |
| Signature help | Check labels, effects and active parameters while typing an application. A pipeline supplies the first argument. Incomplete syntax limits what can be inferred for local functions. |
| Format document | Propose a whole-buffer edit only when syntax and comments survive formatting. The client controls whether to apply it. |

The server performs static checks. It never imports a foreign adapter, executes application code, runs integration tests or writes a project file. File notifications refresh dependencies and the project configuration. Restart after changing the compiler or library installation. Use `crk verify --changed` for local execution feedback and `crk verify --all --fresh` for a full run.

## Tests

`node --test --test-isolation=none lang/editor/*.test.mjs` includes a real stdio subprocess, unsaved multi-file checks, Unicode edits, typed-hole suggestions and local and imported navigation. The optional client has a separate protocol smoke test described in its README.

### Run an extension host check

Use a disposable starter and profile in a local VS Code installation. This exercises the editor's own API, including its conversion of diagnostics, ranges and suggested fixes. Run the following from a checkout on a machine with the VS Code desktop client on PATH. Install the extension's dependencies as in [its README](vscode/README.md) first.

```sh
trial=$(mktemp -d)
./lang/crk init "$trial/project"
mkdir -p "$trial/project/node_modules"
ln -s "$PWD" "$trial/project/node_modules/crocks"
code --user-data-dir="$trial/profile" --extensions-dir="$trial/extensions" \
  --disable-extensions --disable-workspace-trust \
  --extensionDevelopmentPath="$PWD/lang/editor/vscode" \
  --extensionTestsPath="$PWD/lang/editor/host-test.cjs" "$trial/project"
```

To check a packaged VSIX instead, extract it with unzip and use its absolute `extension` directory as the development path. Use only a fresh, trusted test project created by this command. The test leaves auto-save off. It runs the three project commands on the disposable starter and checks their exit statuses. These commands write build output and local selection data. It then introduces an error after an emoji, applies the quick fix, requests hover and definition information and checks a typed-hole completion. It verifies that the build command declines to run with unsaved changes and tests snippet and manifest completions. The original source and manifest stay unchanged.
