# Language front end

Run these commands from the repository root with Node.js 24. They use only built-in Node modules.

```sh
node lang/checker/cli.mjs check lang/checker/example.crk
node lang/checker/cli.mjs format lang/checker/example.crk
node lang/checker/cli.mjs parse lang/checker/example.crk
node lang/checker/cli.mjs roundtrip lang/checker/example.crk
node lang/checker/cli.mjs prelude
node --test --test-isolation=none lang/checker/*.test.mjs
```

| Command | Output |
|---|---|
| `check` (default) | JSON with inferred body effects, block positions numbered from one, test names and evidence |
| `format` | Canonical source, keeping comments and explicit grouping |
| `parse` | JSON with a lossless source tree and parsed declarations |
| `roundtrip` | Checked source after verifying both the original bytes and a second checked tree |
| `prelude` | Static check of the library definitions |

All output goes to stdout. Files are never rewritten. Each file is checked independently. A failed file produces a location on stderr and exit status 1. Usage errors return 2.

## Short reference

* Put a signature before a definition. `twice : Int -> Int` followed by `twice(x) = x + x` defines a function. Use `() -> Int` for a function with no parameters.
* Use `do` and `end` around steps. Bind a value with `x = expression`. The final expression supplies the result. A conditional is `if condition then yes else no` and takes no `end`.
* Destructure values with `match value do` followed by one `pattern -> expression` per line and `end`. Use `_` to ignore a value and `[x, ..xs]` for a nonempty list.
* A lambda such as `x -> x + 1` is pure in an ordinary callback position. Mark a block parameter with `do` to accept caller effects. In [example.crk](example.crk), removing `fails Missing` from read produces an error even though run declares no failures.
* Declare `error Missing` and raise it with `fail Missing`. A local `attempt do … end` returns a Result whose second parameter is the union of locally catchable errors. See [Sample 9](../SAMPLES.md#9-which-attempt-catches-a).
* Use `given Functor(f)` to require map on a constructor variable. For `Result(Int, Text)`, the inferred constructor fixes Text and leaves the first position open.

See [the grammar](../SPEC.md#23-grammar) and [the prelude](prelude.crk) for full signatures.

## Implementation and scope

`sourceTree` and `printSource` from `parser.mjs` retain UTF-8 spans, comments, line endings and incomplete edits. A failed parse exposes a diagnostic and an Error node covering the unparsed region. `format.mjs` uses this representation. The separate `check(source, { tree: true })` API returns a JSON-serializable checked tree. Pass its `tree` property to `printChecked` from `print.mjs`. This printer expands pipelines, drops comments and reconstructs syntax using binder spellings. The checked representation is an internal format. It still retains names alongside slots and has no versioned binary encoding for §11 caching.

The tests read the actual fenced language examples in SPEC.md and SAMPLES.md. All ten samples parse and format. All ten also type-check and survive checked printing. The [shop project](../examples/shop/) supplies the module files for Samples 2, 3 and 6. Use `./lang/crk check lang/examples/shop/StripeAdapter.crk` to check the whole graph. Each import searches beside its importer, then in each `--path DIR` in order. The CLI also uses source and import directories in the entry file’s nearest `crk.json`. The bundled standard library comes last. In the API, pass `{ filename, paths: [dir], tree: true }` to check. The checked tree retains the entry file's imports and original spellings. Definitions and tests cover the graph. It checks claims as code without executing them.

The prelude declares the always-available §5 operations. Import [standard modules](../stdlib/README.md) for additional functions. The checker verifies 40 public function bodies and one private helper. Thirty-one functions depend on runtime primitives for scheduling, text, numeric conversion or durations. The [compiler and runtime](../compiler/README.md) implement these primitives and run Sample 0. A checker success does not verify law outcomes, scheduling, short-circuit traversal, failure routing or JavaScript representations.

## Explore a checked project

From the repository root, use the target first and the entry file second.

```sh
./lang/crk show cost lang/examples/shop/Shopping.crk
./lang/crk search 'Item -> Int' lang/examples/shop/Shopping.crk
./lang/crk why 'totals include quantity' lang/examples/shop/Shopping.crk
```

To explore a hole, replace `map(cost)` with `map(?calculate)` in a copy named Shopping.crk. Run `./lang/crk hole calculate path/to/Shopping.crk` to see the inferred type, locals and matching pure declarations with locations. A hole is rejected in ordinary checking and builds. Queries report static references. Cache keys additionally include conservative shared dependencies.

Use `crk learn` for the short guide and `crk examples WORD` to search actual release fixtures. With a [project manifest](../README.md#build-a-project), omit the filename to include all entries. `crk explore` summarizes the project. `crk explore --json` also reports signatures, locations, service methods, foreign adapters, direct callers and static relationships to user checks. These relationships exclude calls made outside Crk and cannot demonstrate branch coverage.

Search accepts imported types, qualified type names copied from show, labels, `do`, `needs` and `fails`. Omitted effects impose no filter. A match on a polymorphic declaration still requires its listed evidence at the use site. To inspect just the prelude, run `crk library Prelude`. Use `crk show Text.words --library` or `crk search "Text -> Bool" --library` for the bundled modules. A hole in a block position can suggest named effectful functions. Inspect the candidate's effects and the caller's contract before inserting it.

`crk check --suggest` adds a source excerpt and repair hints. JSON diagnostics include the hash of the offending file, a half-open UTF-8 byte span and a proposed edit where one can be localized. Check that the SHA-256 of the file matches `diagnostic.revision` before replacing `[edit.start, edit.end)` with `edit.text`. Suggestions never modify source. Recheck after applying an edit.

The `./lang/crk` executable accepts `--json` for command results and diagnostics. A failed command still returns a nonzero exit code. Use `--path DIR` to include a dependency directory.

## Review and apply one edit

`crk context` maps a project. Give it a module name to see a local index or a qualified declaration to get its signature, exact source productions, types, references, callers and related checks. The links are static. Typed holes add candidate expressions. Use `--library` for installed sources, `--project DIR` for another project or a final FILE to follow one import graph. The UTF-8 budget applies to `content`, including its omission notice, and defaults to 8192 bytes. With `--json`, `bytes` and `omitted` describe that excerpt. The envelope and edit metadata are extra.

Try this in the directory created by `crk init` with the local compiler on PATH.

```sh
crk context Main.twice --json > focus.json
node -e '
  const { revision, paths } = require("./focus.json").focus
  const path = paths.find(p => p.kind === "eq").path
  console.log(JSON.stringify({revision, edit: {path, text: "twice(n) = n + n"}}))
' > patch.json
crk edit src/Main.crk --patch patch.json
crk edit src/Main.crk --patch patch.json --write
crk verify --all --fresh
```

The request carries a **file** revision and either one `edit` or an array `edits`. `focus.revision` hashes original UTF-8 file bytes including trivia. The top-level context revision covers the graph. Use each edit's zero-based `path` through lossless `children`, counting trivia and punctuation. The replacement must occupy one node at the same path. Context returns up to 16 paths to enclosing declarations. Use `crk parse FILE --json` to address deeper nodes. For a unique phrase use `{"match":"n * 2","text":"n + n"}`. Matches are literal and count occurrences in comments and strings. For arbitrary byte replacements use `{start, end, text}` with half-open UTF-8 offsets. Every range is relative to the same original buffer. Overlapping ranges, split scalars and stale requests fail.

You can also pass a single diagnostic or a whole `crk check --suggest --json` response containing exactly one suggested edit. Set the explicit target FILE to the diagnostic's file. Omit `--patch` to feed JSON on stdin. Review suggested signature changes before committing. For example, introducing a new failure may require a caller to handle it.

The preview and write commands type-check the nearest manifest project, an explicit `--project DIR`, or the file and its imports in standalone mode. They never run claims or load foreign JavaScript. The write holds a per-file lock, checks input bytes again and renames a staged file into place. Avoid concurrent writes by other programs, which do not observe Crk's lock. No multi-file edit transaction is provided.

`crk check --stdin path/to/Module.crk --json` accepts Crk source on stdin without touching disk. The filename sets the module name and sibling import directory. Add `--project DIR` to use configured import paths. This checks the buffer and its imports. For dependent checks use the edit preview or [coordinated drafts](../agent/README.md#check-a-change-across-modules). The command `crk check --drafts changes.json --json` accepts [compact edits](../agent/README.md#send-only-the-changing-text) and full replacements for several existing files and returns diagnostics on that project snapshot.

### Tests with the same name as a declaration

A test titled `"price"` can sit next to a function named `price`. In that case `crk context Shopping.price` selects the function and `crk why 'Shopping.test "price"'` selects the test. Use the exact check identifiers returned by `crk explore --json` or `crk show Shopping.price --json` when generating follow-up queries. The runner still displays the original title.
