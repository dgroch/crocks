# JavaScript compiler and runtime

From the repository root, use Node.js 24. The CLI has no npm dependencies.

```sh
./lang/crk run lang/examples/first.crk
./lang/crk build lang/examples/first.crk --out /tmp/crk-example
node --input-type=module -e 'import { main } from "/tmp/crk-example/first.js"; console.log(main())'
./lang/crk build lang/examples/shop/Orders.crk --out /tmp/crk-shop
node --test --test-isolation=none lang/checker/*.test.mjs lang/compiler/*.test.mjs lang/verify/*.test.mjs
```

The first command prints `42`. Calling the generated function directly returns the JavaScript bigint `42n`. The example is checked against [Sample 0](../SAMPLES.md#0-first-program-to-run) in the test suite.

See [project builds](../README.md#build-a-project) for multi-entry projects, output ownership and manifest discovery.

## Commands

* `crk build FILE` checks the file and emits the module and its declarations alongside `crk_runtime.js` and `crk_runtime.d.ts`. The destination defaults to an `out` directory beside FILE. A named module must match its file stem. Keep the generated files together and load the JavaScript as ES modules.
* `crk run FILE` builds in a temporary directory, imports the generated module, runs nullary main and removes that directory. With `--out DIR` it keeps the output there. A named module must export main. The CLI supplies Console and a real Clock. The result goes to stdout. An uncaught typed error goes to stderr with status 1. Build errors, defects and frame-limit failures use status 2.
* Both commands accept `--max-frames N`. The default is 1,000,000. Try `--max-frames 1` on the example. The tail call to double reuses main's frame.
* The same executable accepts the [front-end commands](../checker/README.md).

## How execution works

`build.mjs` consumes the checked module graph and writes the artifacts. `emit.mjs` generates JavaScript generator functions from checked equations. Language calls yield requests to the runtime. The scheduler holds the suspended generators in explicit frames and resumes each task until a wait or completion. It uses one event loop for simulated and real time. Built-in collection operations run callbacks through the same frame machinery.

The generated runtime combines `scheduler.mjs`, `values.mjs`, `boundary.mjs` and the compiled language prelude. The fragments share a module scope in the output. Synchronous public wrappers copy supported monomorphic data across the boundary. Functions with declared failures return a tagged Result. The `__crk` export is an internal launcher for the CLI and tests. It accepts trusted language values and bypasses wrapper validation. Do not expose that launcher to untrusted callers.

## Scope

Build and run follow imports from the entry file. Add `--path DIR` once per extra source directory. Each import searches its own directory first. The shop build emits Orders and Shopping, each with JavaScript and declarations, and one shared runtime. Generated modules import dependencies by relative path. The internal `__install` hook links definitions and providers once per graph, including dependencies reached through multiple paths.

Ordinary builds omit tests, laws and contracts. The [verification runner](../verify/README.md) compiles them in a temporary build. Application scopes are available through the generated start function. Foreign imports require a trusted JavaScript adapter, as described below.

## Services and time

A supply installs its providers together. Their methods retain the provider map of that supply, so nested calls cannot redirect dependencies. Each entry gets fresh state. Child tasks share it until they finish cleanup. The scheduler uses integer milliseconds for simulated time and monotonic deadlines for real waits. Defects cancel siblings before unwinding and the first defect remains the host result even if a cleanup fails. See [the stock example](../examples/stock.crk) and [decision 15](../DECISIONS.md#15-services-contracts-and-scheduled-cleanup).

## Run the Sample 8 page

```sh
./lang/crk verify lang/examples/todos/Todos.crk
./lang/crk build lang/examples/todos/Todos.crk
python3 -m http.server 8000 --bind 127.0.0.1 --directory lang/examples/todos
```

Visit http://127.0.0.1:8000/ to see `1 of 2 done`. The page creates a Store application, adds two items, toggles the first, reads the status and stops the application. Each start creates fresh state. Pass host service tokens from the runtime beside the generated module. Use the service name as a supply key or the module-qualified name for ambiguous services.

Effectful wrappers resolve to Ok or Err. Invalid inputs reject with TypeError. Stop cancels active calls and waits for cleanup. Calls reject with CrkCancelled on cancellation, CrkDefect on a runtime fault and CrkStopped after shutdown. For exported concrete transparent data, encodeTodo and decodeTodo illustrate the JSON helpers. The encoder returns text and the decoder returns a copied value or throws on invalid input.

## Foreign imports

Build only trusted projects. Build and verification load the declared adapter modules in a Node process to inspect their named exports. Module initialization runs at this point. Keep external effects inside the exported functions. The checker alone does not load JavaScript.

Resolve relative imports beside the declaring source and installed package subpaths through Node's ESM resolver. The generated Node module uses the resolved path relative to the output directory. Browser packages need an import map. Startup repeats the named export checks. Supply `Js: real_js` for an application that reaches a foreign declaration.

A function receives copied arguments followed by an AbortSignal. It can return data or a Promise. Calls translate throws and rejections to JsError and malformed data to BadData. On cancellation the host signals abort, waits for settlement and discards the result. Use acquiring ensure for resources requiring release. An adapter that never settles can block stop indefinitely.

Run `node --test --test-isolation=none lang/compiler/foreign.test.mjs` for the Sample 6 integration fixture. It creates a temporary adapter and uses no real account.
