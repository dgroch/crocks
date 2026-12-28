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

## Debug generated JavaScript

Use `--source-map` for local builds. Run this example from the repository root.

```sh
./lang/crk init /tmp/crk-debug --template library
./lang/crk build /tmp/crk-debug --source-map
node --enable-source-maps /tmp/crk-debug/report.mjs
./lang/crk build /tmp/crk-debug --source-map --check
```

Open the generated JavaScript in a debugger that understands source maps, or launch the JS client in the VS Code Node debugger. Set a breakpoint in a Crk equation. The map points from executable JavaScript back to expressions, bindings and patterns. Use `crk watch build --source-map` to keep positions current as you edit.

The switch works with single-file and project builds. Each compiled module includes a version 3 inline map with a relative URL for the .crk file. The original file must be available to see source text. Debug maps can reveal directory names. Leave the flag off for a production build. A normal project build replaces previously generated debug output. The runtime and declarations have no mappings.

The JavaScript debugger sees the active generator and scheduler. The scheduler stores suspended Crk calls in its own frames, so JavaScript stack traces can omit Crk callers. Use [failed claim positions](../verify/README.md#locate-a-failed-claim) when debugging a test.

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

## Application-supplied callbacks

Read [the Crk module](../examples/host/Prices.crk) and [the TypeScript client](../examples/host/shop.mts) together. Run the example from the repository root with Node 24.

```sh
./lang/crk interop lang/examples/host/Prices.crk
./lang/crk build lang/examples/host/Prices.crk
node lang/examples/host/shop.mts
```

The expected prices are `598n 500n`. A `foreign "host:shop"` declaration binds `shop.lookup` to JavaScript supplied by the caller. The build reads no external module for this declaration. Use the generated type to check both the input and return shape.

```ts
import { start, type $Host } from './out/Prices.js'
import { real_js, some, none, withApp, unwrap } from './out/crk_runtime.js'

const host = {
  shop: {
    lookup: (sku, signal) => {
      signal.throwIfAborted()
      return some({ title: sku, price: 299, note: none })
    }
  }
} satisfies $Host

const price = await withApp(start({ Js: real_js }, {host}), async app =>
  unwrap(await app.quote('tea', 2)))
```

* Pass a complete host in the second argument to `start` for startup validation. TypeScript checks callbacks in the program and callbacks introduced by supplied providers. Pass ordinary own data properties holding functions, without getters. Copying the binding table leaves closures and any captured host state under your control.
* For concurrent requests with different callbacks, call `app.withHost({shop: {lookup}})`. The view inherits startup callbacks for omitted methods. Supplying only some callbacks is supported, including starting with no host. Reaching a missing callback rejects with CrkDefect. The view shares provider state and shutdown with its parent. Use a new application for a fresh provider state.
* Await work within `withApp`. It stops the application even when the body throws. Stop signals cancellation and joins in-flight work, including calls on views.
* Callbacks receive bigints for Int and Duration and may return safe integer numbers. Duration cannot be negative. Every callback receives a final AbortSignal. Use a native Promise for asynchronous work and settle only after all work finishes.
* `some`, `none`, `fromNullable`, `toNullable`, `ok` and `err` bridge common data. `unwrap` returns the success value or throws CrkFailure with the typed error on `.value`. An original JavaScript error propagated unchanged through JsError is rethrown by identity. Inspect Result directly when recovery depends on the failure tag.
* `decimalFromString` and `decimalToString` preserve all six fractional places. `toSafeNumber` refuses to round large bigints. Boundary mismatches identify the argument or callback result and the path to the failed check.

## Construct and match data from JavaScript

An explicitly exported, concrete type with a visible representation gets a JavaScript value under its type name. TypeScript can import the type and the methods together. For example, after `./lang/crk build lang/examples/wire`, a client next to Order.crk can use these methods.

```ts
import { Step } from './out/Json.js'
import { Line } from './out/Order.js'

const path: Step[] = [Step.Key('items'), Step.Index(1), Step.Key('price')]
const parts = path.map(step => Step.match(step, {
  Key: key => key,
  Index: i => '[' + i.toString() + ']'
}))
const line: Line = Line.from({ id: 7, price: { units: 12000000n } })
const checked = Line.tryFrom({ id: 'seven', price: { units: 0n } })
```

* Each variant has a constructor method. Call a nullary constructor with parentheses, for example `Value.Null()`. The result uses the same tagged object accepted by existing wrappers. For a declared error, use `NotFound.create(id)` to build the single-error shape. A union of errors with colliding names still requires qualified tags.
* `from` accepts the generated input type and returns a normalized copy, including bigint values for Int fields. Invalid input throws TypeError. `tryFrom` accepts unknown data and returns a Result containing the normalized copy or a message with a field path. In the example `line.id` is `7n` and `checked` contains an error at `Line.id`.
* `match` requires a handler for every variant. Each handler receives the normalized arguments in order. Only the selected handler is called. An incomplete handler table fails TypeScript checking and throws from JavaScript. Use plain objects with own methods.
* These convenience methods validate and copy data at the host boundary. For code operating on large values already returned by Crk, switching directly on `value.tag` avoids another copy.

## Inspect exports and scaffold adapters

`crk interop [FILE | DIR] [--json]` lists direct exports, fallible wrappers, application methods, providers, codecs, data helpers, constructor names and callback signatures. It explains restrictions such as generic parameters, function arguments and hidden representations. Wrap these in a concrete Crk function over transparent data when exposing them to JS.

`crk interop lang/examples/shop/StripeAdapter.crk --stub ./stripe.js` prints an ESM starter with JSDoc references to the generated module's `$Adapters` type. It works before the adapter exists and writes nothing. Review the template and replace throwing bodies with implementations. For a relative adapter, the imports assume the declared file location. For host or package templates, place the output beside the declaring source. Pass `--out DIR` to match a nondefault build directory. Generated `$Host` includes host groups across the current module's imports. Generated `$Adapters` includes only declarations in the current file.

Run `CRK_TSC="$(command -v tsc)" node lang/validate.mjs` with TypeScript installed to include strict checks of the example client, rejected calls and provider inference. The ordinary Node-only release suite still runs the example and its runtime assertions.
