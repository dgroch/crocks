# Crk Playground

Open `crk-playground.html` in a modern browser that supports module workers and Blob modules. The file includes the compiler, runtime, search index, example programs, prelude and all eleven standard modules. There are no remote assets, analytics or API calls. No install is needed to use the built file.

## Try three changes

1. Change Ada to your own name under **Greeting card** and choose **Run**. The output includes the greeting and a passing test. Replace `Text.trim(name)` with `name` and run again. Read the values on each side of `==`. Choose **Go to line** to select the failed `expect`, then reset the example.
2. Search for `round money` and press Enter. Run `Number.to_cents` and change the expected cents. Restore the example, then download its source with the arrow button.
3. Open **Stock rollback**. A simulated clock lets the program test a deadline without a real wait. The output distinguishes example tests from sampled laws. For a smaller program open **First program**.

Use **Check** to get type and effect diagnostics without running the program. Try misspelling the name of a function. An available repair applies to the current buffer and checks it again. **Format** verifies that the formatted source preserves the syntax tree and comments. Press `/` to search or Control/Command + Enter to run or stop.

Edits stay in memory while you switch examples. The fragment of the page URL selects a named example. It does not contain your edits. Download the .crk source before reloading or closing the tab.

## Build the page

Run these commands from this directory using Node.js 24.

```sh
npm ci --ignore-scripts
npm test
npm run build
```

The output is `build/crk-playground.html`. If the browser blocks local files, use a local web server when permitted.

```sh
python3 -m http.server 8000 --bind 127.0.0.1 --directory build
```

Then visit [the local playground](http://127.0.0.1:8000/crk-playground.html). Only the generated directory is served. Stop the server with Control + C. The page can run without network access after it loads.

For an optional browser regression test, point the Playwright driver at a local Chromium executable.

```sh
CHROMIUM=/usr/bin/chromium npm run test:browser -- build/crk-playground.html
```

This passes the document bytes to an offline browser context in memory, tries all the examples through the UI and exercises phone and desktop layouts. Leave out the file argument to test an in-memory build. The tool dependencies are confined to this package.

## What runs

The editor accepts one file with imports of bundled modules. Every action gets a new worker. Run uses the same checker, JavaScript emitter, runtime, law planning and counterexample shrinking as the CLI. It calls an exported, zero-argument `main` if present, then runs this file's explicit tests, laws and contracts. Console output and the return value appear in the output panel. Clock time is simulated.

Use trusted code. Workers keep the page responsive but do not bound total memory. An action stops after five seconds. Inputs are capped at 100,000 UTF-16 code units. The console allows 100 lines. Each sampled law seeks 20 accepted cases within 2,000 draws and attempts up to 100 shrinks on failure. A small finite domain can be checked exhaustively. See the help dialog for the compiler and reference identifiers.

For multiple files, adapters, integrations, automatic laws, replay or release checks, use the [CLI](../README.md). For example, run `crk verify Main.crk --all --fresh` on a downloaded program. Use the file's actual name for a named module.
