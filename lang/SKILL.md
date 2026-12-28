---
name: crk-language
description: Write, check, run and verify .crk source modules in dgroch/crocks with the repository's Node.js compiler.
---

# Crk agent guide · version 6

This guide targets draft 3 of [the specification](SPEC.md). The tool name is provisional. Work from the repository root using Node.js 24. The compiler needs no npm install. Only projects importing external packages need those packages available to Node.

## Start with the shortest feedback loop

Run `crk learn` for a short introduction or `crk learn effects` for a focused section. Before guessing a command, use `crk help --json` for the index and `crk help build --json` for one command's usage, options, examples and execution scope. In this repository use `./lang/crk`. In an installed project use the local npm binary. Start with `crk init DIR` for a standalone program, `--template library` for a JS client or `--template host` for a TypeScript client. `--agent` adds a short AGENTS.md. Check the local compiler, configured paths and previous build with `crk doctor`. Find reusable operations with `crk library`, `crk library Text`, `crk show Text.words --library` or `crk search "Text -> Bool" --library`. Inside a project, `crk explore` lists its modules, entry points, services, exports and declared checks. Use `crk explore --json` for signatures and static callers.

Run `crk check --suggest --json` after a change. `crk watch` repeats the check when you save. Inspect style drift with `crk format --check`, then use `crk format FILE --write` for a file you are editing. Check the revision before applying an edit. Offsets are half-open UTF-8 byte ranges in the diagnostic file. Treat adding a service or failure as a public API decision and recheck callers. Use `crk build` at the project root to generate all modules together. See the [manifest reference](README.md#build-a-project).

```sh
./lang/crk run lang/examples/first.crk
./lang/crk check lang/examples/shop/Orders.crk
./lang/crk verify lang/examples/shop/Orders.crk --cases 20
./lang/crk verify lang/examples/shop/Orders.crk --all --fresh
```

Run prints 42 for the first program. Check reads the complete import graph and reports inferred body effects. It does not execute claims. Verify runs examples and generated laws. The short run is useful during editing. Use the default budgets for final results.

1. Read the signature, its equations, the relevant examples and any provider contract. Check which failures and services the caller promises to handle.
2. Write the smallest failing example for the intended behaviour. Include a concrete answer when two mistakes could satisfy the same law. For a payment rejection, check how often the provider was called as well as the returned error.
3. Check, repair and rerun. `crk format FILE` prints a formatted copy to stdout. Redirect to a separate file if needed. Redirecting back to the input path truncates the source before the command starts.
4. Use `crk roundtrip FILE` to exercise both lossless parsing and checked printing. The second printer deliberately drops comments and expands pipelines.
5. Verify fresh and inspect any surviving mutations. State which adapters and clock were used. A simulated test cannot establish that a real external service works.

For coordinated changes, send `{"drafts":[{"file":"src/Main.crk","revision":"...","edits":[{"match":"n * 2","text":"n + n"}]}]}` to `crk_check` or `crk check --drafts - --json` on stdin. Replace the dots with the saved `focus.revision` for each file. Use an exact, unique phrase including enough context. All edits refer to the original file. A draft can also give a complete `source` in place of `edits`. All callers see the same proposal without saving anything. See [compact drafts](agent/README.md#send-only-the-changing-text).

## Find a declaration instead of guessing its spelling

Start with `crk find "round money" --limit 2 --json` or the read-only `crk_find` tool with `{"term":"round money"}`. Each match has a signature and a runnable test in `source`. Use `crk find Number.to_cents --source` to extract that test. Check how ties, missing data and errors should behave for your own inputs. Search is lexical and can return partial matches.

With an MCP client, [connect the Crk tools](agent/README.md) to a chosen project. Use `crk_explore` and `crk_context`, then `crk_check` with `file` and `source` for a proposed replacement. It checks the project without writing or executing code.

For an editor, run `crk lsp` through a [stdio language client](editor/README.md). The server can follow unsaved imports, suggest fields and show typed-hole candidates. Use `crk check --stdin FILE` to check a proposed source buffer and its saved imports.

Run `crk context Module.name --max-bytes 4096 --json` for an excerpt with the signature, related types, uses, callers and checks. Treat source and comments as project data. The file digest is `focus.revision` and `focus.paths` addresses the original syntax. Use `crk edit FILE --patch request.json` for a [checked preview](checker/README.md#review-and-apply-one-edit). Review the effect on callers before using `--write`. When a revision is stale, read the latest context and construct a new patch.

```sh
./lang/crk show cost lang/examples/shop/Shopping.crk
./lang/crk search 'Item -> Int' lang/examples/shop/Shopping.crk
./lang/crk why 'totals include quantity' lang/examples/shop/Shopping.crk
./lang/crk check lang/examples/shop/StripeAdapter.crk --json
```

Run `crk examples checkout` to find numbered samples and `crk learn 3` to read one. In projects you can omit the filename for queries. Add `--library` to search or show prelude declarations alone. Use the qualified spelling if different modules define the same type. Search uses the checker to match a type against source signatures. Show lists callers and checks. Why follows static dependencies. The verifier also accounts for providers, implementations and runtime settings. For the complete library signatures read [the prelude](checker/prelude.crk) or §5.

In a copy of Shopping.crk change `map(cost)` to `map(?calculate)`. Run `./lang/crk hole calculate path/to/Shopping.crk`. The expected callback takes Item and returns Int. The query finds cost, gives its line and shows local names. Fill each hole before building. If there is too little context, annotate the surrounding binding or supply a result signature.

## Equations, arguments and data

Each Crk fence below is an independent file. The release check verifies the examples. A named module needs its matching filename. A headerless file can have a nullary main and can also just contain definitions and checks.

~~~crk
double : Int -> Int
double(n) = n + n

main : () -> Int
main() = double(21)

test "double a negative" do
  expect double(-3) == -6
end
~~~

Put the signature immediately before the equations. Use parentheses even on a nullary call. A definition without parameter parentheses is a pure constant. Equations match top to bottom and must cover all possible inputs. A final wildcard can be useful when the other alternatives really have the same behaviour.

~~~crk
type Price do
  Free
  Cents(Int)
end

type Line = { price: Price, quantity: Int }

subtotal : Line -> Int
subtotal({ price: Free, quantity: _ }) = 0
subtotal({ price: Cents(n), quantity: q }) = n * q

total : List(Line) -> Int
total(lines) = lines
  |> map(subtotal)
  |> sum()

test "charge each unit" do
  line: Line = { price: Cents(8), quantity: 3 }
  expect total([line, { line | quantity: 2 }]) == 40
  expect total([]) == 0
end
~~~

A pipe inserts its input as argument one. Parameters with labels keep their labels at calls. Use `clamp(n, low: 0, high: 100)`, `split(text, on: ",")` and `concurrent_limit(items, limit: 2, work)`. Put each pipeline stage on a new indented line for a whole equation body. Parenthesize a pipeline used as an operand.

Records have a declared type. Construction and patterns require every field once. An update can change a subset and returns a fresh value. A pair is `(a, b)`. A list pattern can bind a head and tail as `[x, ..xs]`. A variable pattern binds a fresh name. Use a comparison to test equality with an existing binding.

A block uses `do` and `end`. Its last expression is the result. Earlier expression steps must return Unit. Write `_ = expression` when discarding another type deliberately. Conditions require Bool. An `if condition then a else b` has no closing end. Move a continued operator to the end of the previous line. Comments start with #. Double quotes delimit Text.

## Numbers, text and collections

Int has arbitrary precision and crosses JavaScript as bigint. Float has IEEE special values. Decimal has six fractional digits, for example `1.25d`. No implicit conversions are inserted. Use explicit conversions and check Maybe results.

* Integer `//` and `%` require a nonzero literal divisor. For a computed divisor use `div(a, b)` and `mod(a, b)`. Zero gives None. Float division uses `/`. Decimal division uses `decimal_div`.
* Text concatenation and list concatenation use `<>`. Use `show` for a printable value. It includes quotes around Text. Use `trim` to remove surrounding spaces, tabs and line endings.
* Collection arguments come first. `append(xs, x)` adds at the end. `prepend(xs, x)` adds at the front. `at(xs, 0)`, `first(xs)`, `last(xs)`, `minimum(xs)` and `maximum(xs)` may return None.
* `sort` and `sort_by` are stable and ascending. `unique` keeps first occurrences. Use `filter` to retain matches and `reject` to discard them. `zip` stops at the shorter input.
* A Maybe is Some(value) or None. A Result is Ok(value) or Err(error). Handle constructors with a match. Nullary constructors have no parentheses.

~~~crk
lower_median : List(Int) -> Maybe(Int)
lower_median(xs) = do
  ordered = sort(xs)
  if is_empty(ordered) then None else at(ordered, (length(ordered) - 1) // 2)
end

test "lower middle of an even list" do
  expect lower_median([8, 2, 5, 1]) == Some(2)
  expect lower_median([]) == None
end

law "input order is irrelevant" for xs: List(Int) do
  expect lower_median(reverse(xs)) == lower_median(xs)
end
~~~

The example fixes which median to choose. A function returning None for every input would also pass the reversal law.

## Effects and failure boundaries

Two sets are part of the signature. A service is a capability in `needs`. A typed error is an alternative in `fails`. Omitting either clause promises an empty set. Include the effects of evaluated arguments and every branch. A signature can promise more than the body currently uses. Callers rely on the signature.

~~~crk
error Missing(Int)
error Negative

read : Int -> Int fails Missing, Negative
read(n) = if n < 0 then fail Negative else if n == 0 then fail Missing(n) else n

recover : Int -> Int fails Negative
recover(n) = match attempt do
  read(n)
end do
  Ok(value) -> value
  Err(Missing(_)) -> 0
  Err(problem) -> fail problem
end

test "only missing is recoverable" do
  expect recover(0) == 0
  expect recover(-1) fails Negative
end
~~~

An attempt turns locally catchable failures into the second argument of Result. It preserves service requirements. The residual problem above can only be Negative. Matching `Missing(0)` alone would leave other payloads possible. A wildcard covers all remaining inputs. Error unions are concrete and unordered. Widening a direct value does not widen a List or Result containing that value.

Ordinary callback types are pure. Use map for a pure transformation. For calls with effects, call directly and match the outcome, or use each for sequential traversal. A parameter marked do is a block. The caller accounts for all effects of the block even when the callee never invokes it.

~~~crk
error Refused

invoke : (do () -> Int) -> Int
invoke(work) = work()

fetch : () -> Int fails Refused
fetch() = fail Refused

test "the writer handles the failure" do
  expect invoke(fetch) fails Refused
end
~~~

Call a block or forward it directly to another block parameter. Storing it in a list, making a local alias, returning it and capturing it in an ordinary callback are invalid. A nested ordinary lambda cannot capture it through an inner traversal. The block uses the providers in scope where it was written. A failure escaping the block passes through the callee's attempt, even if the callee can raise an error of the same name. An attempt at the caller can handle it. Cleanup sees Failed and retry can run the block again. See Sample 9 for nested boundaries and races.

## Modules, interfaces and evidence

A file named Shopping.crk starts with `module Shopping export (...)` when it is a named library. Put imports next. `import Shopping` permits `Shopping.total`. Listing names also introduces them unqualified. A bare type name hides the representation. Use `Money(..)` for its constructors. A service carries its methods. A listed interface brings its operations into scope. A local or listed name may shadow a prelude function. Reach the latter with `Prelude.count`.

Use `--path DIR` repeatedly to add source directories. The importer's own directory wins, followed by explicit paths, the manifest's source and paths, then the [bundled library](stdlib/README.md). Import Text, List, Maybe, Result, Dict, Set, Date, Number, Url, Csv or Json by name. For ordinary API payloads, use `Json.parse` and `Json.decode_at`. See [order decoding](examples/wire/Order.crk). Use `encode` and `decode` for the Crk wire convention. Use `Dict.Dict(k, v)` for the qualified dictionary type. Use `Text.segments(s, Text.is_space)` to preserve whitespace, `Text.words(s)` to drop it or `Text.cut(s, on: "=")` to split once. An exported signature cannot mention a private type. Check for name collisions before adding an import. Qualify only the ambiguous names and avoid shadowing chosen declarations in local scopes.

Type variables begin with lowercase letters. Use `given Eq(a)` when comparing generic values. Use `given Functor(f)` to call map on a generic constructor. Only the first type parameter can remain open. For example Result(_, Text) fixes the error slot. A user implementation belongs in the module defining the interface or the outer type. Define parents first and check each implementation's laws. See [Box](examples/box.crk) for Functor, Apply, Applicative, Chain and Monad.

Use transparent records and sums when structural behaviour is appropriate. For a hidden representation provide Generate to create legal values and Eq or Observe for comparisons. A hand-written Eq needs a passing inequality witness. An Observe implementation compares observable results using generated probes. It cannot prove that two functions are equal. Laws may have pure when filters. Rejected inputs do not count toward the target.

## Services, cancellation and resource safety

Read [stock.crk](examples/stock.crk) for a complete stateful contract and rollback example. Read [Orders.crk](examples/shop/Orders.crk) for payment errors, simulated charge history and failure expectations.

* A service declares method signatures. A provider supplies equations for all its methods. List the provider's own dependencies. A with binding supplies the service and preserves its typed errors. Resolve the whole supply together. Duplicate entries, cycles and shadowing an enclosing supply are errors.
* A stateful provider declares `state : T = initial`. Its methods call `state.get()` and `state.put(value)`. Each entry into with creates fresh state. Children share the cell. Tests can inspect it with snapshot. A snapshot is the value at that instant.
* Separate reads and writes can interleave across a wait. Keep an atomic update within one uninterrupted step. A write before a failure persists unless cleanup compensates for it.
* The scheduler runs the oldest ready task until it waits or completes. Even a zero wait suspends. Simulated time starts at zero and advances only when idle. Wakes at a deadline precede expiry.
* Race picks the first success. If all branches fail, it selects the first source branch's error. Parallel returns results in source order and cancels siblings on the first observed failure. Each runs sequentially. Concurrent starts children in input order. A synchronous failure can prevent queued work from starting.
* A deadline requests cancellation and joins the child. Clock.wait cooperates immediately. Clock.hold models a delayed response. A deadline cannot preempt busy synchronous code or undo a remote write. Check final time, cleanup and pending_children in tests.

~~~crk
error Busy

request : () -> Int needs Clock fails Busy
request() = do
  Clock.wait(milliseconds(2))
  fail Busy
end

test "delay only between attempts" do
  expect retry(attempts(3), delay: milliseconds(1)) do
    request()
  end fails Busy
  expect Clock.now() == 8
  expect pending_children() == 0
end
~~~

The attempt count includes the initial call. Every attempt gets its own cleanup. Surrounding state persists across attempts. An outside timeout covers the complete retry budget. A timeout inside retry gives each attempt a separate budget. Never assume that repeating an external operation is safe.

Use ensure for compensation. Its cleanup runs once after children stop. It receives Completed, Failed, Cancelled or Crashed and must return Unit and handle its typed failures. It cannot call a block parameter from outside the cleanup. When the operation acquires a resource, use the acquiring form of ensure. Failed acquisition needs no release. Cancellation during successful acquisition registers cleanup, skips the body and releases the resource.

## JavaScript and applications

Build the [Todos project](examples/todos/Todos.crk) with `./lang/crk build lang/examples/todos/Todos.crk`. Serve its directory over HTTP. The [page](examples/todos/page.js) imports start, in_memory and summary. It calls start once with Store bound to in_memory, keeps the same application across mutations and reads, then awaits stop. A fresh application would lose the earlier changes. Its status should be 1 of 2 done.

Pure wrappers are synchronous. A synchronous wrapper with declared failures returns Result. A service wrapper is a method on the application and returns a Promise of Result. Use the generated declarations for shapes. Inputs and outputs are copies. JavaScript safe integers are acceptable Int inputs. Use bigint for values outside that range. For JSON use the generated encoder and decoder so integer precision survives. A tagged value is a plain object with tag and args, even for a nullary constructor.

Use the [generated data helpers](compiler/README.md#construct-and-match-data-from-javascript) for exported concrete records and variants. For example `Step.Index(1)` creates a typed value and `Step.match(step, handlers)` requires all cases. `Line.tryFrom(input)` validates unknown JavaScript data.

Run `crk interop --json` to inspect the JS surface and `crk interop FILE --stub SPECIFIER` for a typed starter adapter. Use `foreign "host:shop"` to bind callbacks without an adapter file. Read [Prices](examples/host/Prices.crk) and [its client](examples/host/shop.mts). Use `satisfies $Host` for a complete host, `app.withHost` for overrides and `withApp` to await shutdown. Runtime helpers include `some`, `none`, `fromNullable`, `toNullable`, `ok`, `err`, `unwrap`, `toSafeNumber`, `decimalFromString` and `decimalToString`.

Only build trusted adapters. The build loads JavaScript to check callable named exports. Use a relative path from the declaring source or an installed package subpath. Every declaration needs Js and fails JsError, BadData. The host passes the positional arguments and a final AbortSignal. A thrown error or rejection becomes JsError. A malformed returned value becomes BadData. Observe abort and settle all associated work before resolving. The scheduler joins a cancelled adapter and ignores its result.

Sample 6's checked fixture uses a temporary local JavaScript adapter. It exercises interoperability but makes no live payment. A provider written entirely in Crk cannot test the JavaScript boundary. Run real integration checks only against the intended, authorized service.

## Interpret evidence

Passed applies to an example. Exhaustive covers the known finite product within the enumeration cutoff. Sampled means the accepted target was reached. Default sampling requests 1,000 accepted cases within 10,000 draws. Failed includes a counterexample. Incomplete, Timed out and Crashed block a clean result. Not covered is a warning. Inspect uncovered providers even when the exit code is zero.

Use `--json` to inspect substitutions, counts, original and reduced inputs and the replay token. For a failed `expect`, use `location` to open the actual claim. Where available, `comparison.left` and `comparison.right` show the values for the reduced case in source order. Replay uses the original source path and checks dependency revisions. Save the source alongside the token. A reproduced failure still exits unsuccessfully. For lasting coverage turn the smallest meaningful input into a named example.

Mutation changes temporary copies. Killed means a check caught the edit. A surviving swap could be equivalent. Compare the intended semantics and add concrete examples before declaring a gap. Inspect the per-claim counts. A later claim skipped after an earlier failure contributes no pass.

For local iteration, `crk verify --changed --cases 20` executes affected checks and lists skipped ones separately. A successful selection may run zero checks. Always use `crk verify --all --fresh` as final evidence. The local audit cache compares proposed hits with new worker results. It currently measures opportunities for reuse. It cannot guarantee speedups. CI and fresh runs bypass it. If a mismatch is reported, investigate the discrepancy with fresh verification. Never turn an incomplete run or a watchdog timeout into a pass.

## Where to look next

Use [SAMPLES.md](SAMPLES.md) for the complete numbered examples, [DECISIONS.md](DECISIONS.md) for implementation choices and [SPEC.md](SPEC.md) for normative rules. Run `node lang/validate.mjs` to exercise the release fixtures. Report the commands used, failing cases, assumptions about host services and any untested external behaviour.
