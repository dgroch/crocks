# Check a Crk installation

Run these on Node.js 24 from the repository root. The suite calls the public CLI and runs the generated application code. Each run uses disposable projects with a CommonJS parent. It needs no external service or compiler imports. Use only a trusted compiler and TypeScript installation.

```sh
node lang/evaluate.mjs
node lang/evaluate.mjs --tsc "$PWD/node_modules/typescript/bin/tsc" --json > workflows.json
node lang/evaluate.mjs --cli /path/to/installed/node_modules/crocks/lang/crk
```

The second command assumes you have installed TypeScript. Substitute a path to its JavaScript entry point. Without `--tsc` the suite runs the TypeScript program using Node's type stripping and records `tsc: false`. With it the suite also compiles a strict consumer and checks that three invalid uses still fail. The full release command `node lang/validate.mjs` includes this suite and takes an optional absolute `CRK_TSC` path.

**Reading the report.** Exit status 0 requires all forty checks and their setup to succeed. Status 1 means a failed check or setup. Status 2 means invalid usage. JSON includes the compiler digest, Node version, platform, TypeScript status, area timings in milliseconds and the individual outcomes. Look at `ok`, `areas[].error` and `checks[].reason` as well as counts. Check names and assertions live in the linked fixtures.

| Area | Work exercised |
|---|---|
| [Developer and LLM tools](scenarios.mjs) | Learn an effect, find a function by type, trace a test, fetch bounded context, fill a hole, check a draft, apply and retry a repair, protect a caller, request a quick fix via LSP and inspect a buffer via MCP. |
| [Standard library](Workflows.crk) | Normalize Unicode, batch results, handle missing values, preserve a dictionary, compare selections, round money, handle leap days, encode a query, read a multiline CSV and keep an exact JSON ID. |
| [JavaScript interoperability](interop.mjs) | Inspect an adapter, run TypeScript, preserve exact numbers, normalize a record, match a variant, load a file, isolate callbacks, locate bad data, retain an exception and cancel work at shutdown. |
| [Project and build tooling](projects.mjs) | Create a project, consume ESM, resolve a shared module, repeat a build, preview changes, protect hand edits, retire output, format comments, select checks and replay a failure. |

With `CI=true` the selection check expects full execution. Also run locally without CI to exercise the fast path. Use [the VS Code host check](../editor/README.md#run-an-extension-host-check) for the optional editor client.

## Measure the first-use experience separately

These are public regression checks. A passing check says the workflow worked on that fixture. The number of checks per area has no relation to a rating out of ten.

To assess the tools with independent users and models, follow [§12.3](../SPEC.md#123-first-use-trial).

1. Freeze the compiler digest, runtimes, comparison versions, time and token budgets, scoring and success thresholds. Keep 30–50 unseen tasks and their behavioural checks separate. Exclude these examples, earlier outputs and their close variants.
2. Include discovery, reading an unfamiliar program, adding a feature, finding a subtle bug and modifying a shared interface. Include plausible same-type swaps and prohibited interactions in the hidden checks. Start each attempt in a clean workspace and session.
3. Randomize matched trials across at least two model families. Compare docs alone, docs with the guide and docs with the guide plus tools. Keep tasks, models, budgets and repetitions comparable. Include both normal edits and typed holes. Run the same tasks on the comparison languages.
4. Capture the first draft before repair. Record parse, build, hidden checks, invented names, repair count, time and tokens. Have reviewers who cannot see the trial condition rate semantic correctness. Count weakened tests, forbidden interactions and incomplete work as failures.
5. Report independently correct changes, defects missed per attempt, correct changes per hour and per unit of compute, with uncertainty by family. Ask developers for separate per-area ratings and record the specific task behind each low score. Report omissions and the number of participants. A self-assessment or an acceptance pass count cannot establish an independent rating.
