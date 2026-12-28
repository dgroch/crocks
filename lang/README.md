# Crk

Crk compiles typed modules to JavaScript and TypeScript declarations. The CLI needs Node.js 24 and runs directly from this repository. Start with the [agent guide](SKILL.md), [examples](SAMPLES.md), [library signatures](checker/prelude.crk) or [language specification](SPEC.md).

For a short in-terminal introduction run `./lang/crk learn`. Use `crk examples checkout` to find a sample, `crk explore` to see a project's public API, and `crk check --suggest --json` for [machine-readable repairs](checker/README.md#explore-a-checked-project).

Try the [offline playground](playground/README.md) to edit, type-check and run the greeting card example, or browse all 267 operations in the browser. Its downloadable HTML contains the compiler and examples.

## Find a command

Use `crk help` for the index. `crk help verify` and `crk verify --help` give the same examples, options and notes. These help queries never initialize an adapter or run the requested command. Try `crk learn verification` to interpret results.

With `--json`, the index contains `commands`. Details for one command appear under `topic`. The `execution` field distinguishes static operations, adapter loading, program execution, mode-dependent watch tasks and stdio servers. A static command such as format can still write when given `--write`. Check the options before applying changes.

## First program

```sh
./lang/crk init /tmp/my-crk-app
./lang/crk check /tmp/my-crk-app
./lang/crk run /tmp/my-crk-app
./lang/crk verify /tmp/my-crk-app --cases 20
./lang/crk build /tmp/my-crk-app
```

The first run prints `42`. A JavaScript client can import `main` from `generated/Main.js` and receives `42n`. Use `npx --no-install crk` or an npm script in an application that has installed this repository as a dependency. Run `crk --help` for the command list.

## Install in an application

Install from a trusted commit of this fork. The upstream npm registry package with the same name contains the JavaScript ADTs. Copy the commit ID with `git rev-parse HEAD` in a clean checkout or use a commit from GitHub. In your application directory with a package.json, replace COMMIT with that full ID.

```sh
npm install --save-dev https://codeload.github.com/dgroch/crocks/tar.gz/COMMIT
npx --no-install crk --version
npx --no-install crk init demo --template host --agent
npx --no-install crk build demo
node demo/shop.mts
```

Commit package.json and the lockfile together. A fresh install can use `npm ci --include=dev`. Keep the compiler available during the build. A deployed host can use the generated ESM and runtime files without installing the compiler. For an offline installation use a tarball produced by `npm pack --ignore-scripts` at the root of this fork.

## Start from a working example

| Command | Run from the created directory after `crk build` |
|---|---|
| `crk init app` | `crk run` prints 42 |
| `crk init tags --template library` | `node report.mjs` calls a Crk library from JavaScript |
| `crk init shop --template host` | `node shop.mts` on Node.js 24 supplies a typed callback and overrides it for one call |

Add `--agent` to create a short AGENTS.md with the local development workflow. Init checks for collisions with existing files before writing the starter. An existing .gitignore is left alone.

Use `crk --version` to identify the compiler by its source digest and find the active Node.js version. `crk doctor` reports paths, checks the project, lists foreign callbacks and compares output with the last inventory without executing JavaScript. Run `crk build --check` to compare current compiler output with disk. It returns status 1 for stale output. This command can load adapters like a normal build. Use `--json` to read `current`, `pending.write`, `pending.remove` and `pending.inventory`.

## Standard library

Find a function by task with `crk find "round money"` or `crk find "split by whitespace"`. Each match includes its actual signature, a short explanation and a runnable test. Use `crk find Number.to_cents --source` for just the Crk source. See [all the examples](examples/reference).

Run `crk library` to find bundled modules and `crk library Text` for their public signatures. [The library guide](stdlib/README.md) includes a runnable example for counting words, collection behaviour, decimal and calendar rules, and CSV, URL and JSON formats. [Decode API responses](stdlib/README.md#read-a-json-api-response) with exact integers and typed error paths.

## Build a project

Put a `crk.json` in the application root. The [VS Code client](editor/vscode/README.md) includes a [local schema](editor/vscode/crk.schema.json) for completion and validation. For example, the following builds a library of modules under `printer/`.

```json
{
  "version": 1,
  "source": "printer",
  "out": "src/generated",
  "paths": []
}
```

| Field | Meaning |
|---|---|
| `version` | Required, currently 1 |
| `source` | Directory of Crk source files, defaults to `src` |
| `out` | Dedicated generated directory, defaults to `generated` |
| `paths` | Extra import directories in search order |
| `main` | Optional entry file for `crk run`, for example `src/Main.crk` |

All manifest paths resolve from the manifest directory. Each import looks beside its importer, in command-line `--path` directories, the source root then manifest paths and finally the bundled standard library. Source discovery descends into ordinary directories and skips hidden entries, symlinks, node_modules and the output directory. Keep a unique module name and output stem across the build. Only one headerless file can supply the implicit Main module.

Run `crk check`, `crk roundtrip`, `crk build` or `crk verify` from any subdirectory. Use `--project path/to/crk.json` for an explicit manifest or pass a directory. A directory without a manifest uses itself as the source and defaults to an `out` subdirectory. Commands on an explicit `.crk` file use its nearest manifest for import paths and check only the file and its imports. `crk edit` also checks callers in the project. Prefer a project build when multiple entries share an output directory.

The builder discovers all sources and finds entries by following imports. It checks every independent entry and requires identical code for a shared dependency. The output includes one pair of files per module, one shared runtime, a private ES module package marker and a `.crk-build.json` inventory. A user-provided `package.json` with `"type": "module"` is preserved. Keep the inventory alongside generated files. The builder skips unchanged writes and removes only stale files whose content matches its inventory. If you already have a manually generated directory, choose a fresh output directory for the first project build. Keep handwritten code elsewhere.

`crk check` and `crk roundtrip` never load JavaScript adapters. Build, run and verification inspect foreign exports and can run adapter initialization code. Use trusted adapters and keep real external calls inside functions. See [interop](compiler/README.md) and [verification](verify/README.md).

## Edit, check and verify

For coding agents, [connect the read-only MCP server](agent/README.md) with `crk mcp DIR`. It can check drafts against callers before the agent saves any files. Use [coordinated drafts](agent/README.md#check-a-change-across-modules) or `crk check --drafts changes.json --json` to check a signature change and its callers together. Send only [the text that changes](agent/README.md#send-only-the-changing-text) using a unique phrase and the saved revision of each file. An MCP client is optional. The same static tools are available from the CLI.

Connect [the language server](editor/README.md) to VS Code, Neovim or another stdio LSP client for diagnostics in unsaved buffers, navigation and typed suggestions.

* `crk context Module.name` packs source, types, dependencies, callers and related checks into a bounded excerpt. `crk check --stdin FILE` checks a proposed source buffer. Use [`crk edit FILE`](checker/README.md#review-and-apply-one-edit) for revision-checked replacements.
* `crk watch` repeats project checking on save, including suggested repairs. `crk watch build` rebuilds generated files. `crk watch verify --cases 20` runs the fast local selection. Add `--json` for one JSON object per cycle. Stop with Ctrl+C. The watcher polls Crk sources, configured import directories and the manifest. Restart after changing adapters or the compiler.
* `crk format FILE` prints formatted source. `crk format --check` checks a project without changing it. `crk format --write` updates the discovered source files after checking that formatting preserves syntax and comments. Pass a file for a single module.
* `crk verify --changed` type-checks the entire project and selects checks affected since the last successful local selection. An unchanged check appears under `selection.skipped`, outside the executed checks. This is editor feedback. Run `crk verify --all --fresh` for [release evidence](verify/README.md#local-change-selection).

## Connect a JavaScript or TypeScript host

Use `crk build --source-map` for a local [debug build](compiler/README.md#debug-generated-javascript) that maps generated JavaScript locations to Crk source files.

Use `crk interop` to list the generated API and see why an export may be available only in Crk. [The host example](compiler/README.md#application-supplied-callbacks) builds and runs without external accounts. It keeps callbacks in JavaScript, checks their signatures and supplies them to individual calls without global state.

## Develop the compiler

Run `node lang/validate.mjs` to run the release tests, the numbered samples, stock contracts, the guide examples and the [40 end-to-end workflows](evaluation/README.md). Use `node lang/evaluate.mjs --json` for the standalone workflow report. The [implementation decisions](DECISIONS.md) describe tradeoffs and limitations.
