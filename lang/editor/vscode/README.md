# Crk for VS Code

The extension adds syntax highlighting, on-save and live diagnostics, quick fixes, hover, signature help, typed-hole completion, definitions, references, symbols and formatting. It runs the [Crk language server](../README.md) over stdio with Node.js 24. The editor sends the current buffers to the local compiler. Checking does not load project adapters.

## Install locally

Build a VSIX in this directory with Node 24.

```sh
npm ci --ignore-scripts
npm test
npx --yes @vscode/vsce@3.6.2 package
code --install-extension crk-language-0.1.0.vsix
```

You can also choose **Extensions → Install from VSIX** and select the package. Open a trusted project folder containing a `.crk` file. The extension looks for `node_modules/crocks/lang/crk`, then `lang/crk` in that folder. Otherwise it invokes `crk` on PATH. Set `crk.serverPath` to a compiler script and `crk.nodePath` to a Node executable for a different installation. Reload the window after changing the executable or workspace folders.

Open a `.crk` file and type `import Text`. Inside a function type `Text.` for public operations. Try `?transform` where a function should go, then request a completion or a quick fix. A change to an exported signature can update diagnostics in other open files.

The package is for local installation. It does not include a compiler or update one automatically.
