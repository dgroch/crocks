# Verification

Run these commands with Node.js 24 from the repository root.

```sh
./lang/crk verify lang/examples/box.crk
./lang/crk verify lang/examples/box.crk --seed 7 --cases 100 --json
node --test --test-isolation=none lang/checker/*.test.mjs lang/compiler/*.test.mjs lang/verify/*.test.mjs
```

[Sample 7](../examples/box.crk) has one example and 23 automatic checks. Four enumerate finite products and 19 sample inputs. The summary also counts 115 prelude checks. Use `--json` to see each one, including substitutions, evidence and case counts. The text report hides successful prelude checks.

## Running a project

`./lang/crk verify lang/examples/shop/Orders.crk` verifies Shopping and Orders in dependency order. A shared dependency contributes checks once. Use repeated `--path DIR` flags for additional source directories. Replay fingerprints the complete set of source modules. Mutation changes only the selected file and retains its import search path.

## Commands

* `crk verify FILE` builds a temporary module and runs ordinary tests, laws and contracts with simulated time. Use `--integration` separately to select integration tests and contracts with the real clock. Timings may differ on replay. Use `--all --fresh` to bypass the local audit cache.
* A known product of up to 256 tuples runs exhaustively. Otherwise the defaults are `--seed 1 --cases 1000 --draws 10000 --shrinks 500`. Only accepted inputs count toward the target. An empty accepted domain or a missed target gives Incomplete.
* The defaults are `--max-frames 1000000 --timeout-ms 30000`. The host watchdog covers startup and each check separately. It stops the worker on expiry. Counts for the interrupted check reflect the last progress update. Run only trusted sources and tokens.
* `crk replay TOKEN` reruns a counterexample using its original absolute file path and generation settings. Save the token and the source together. Replay checks the runner version, source digest, shrink path and failure fingerprint. A reproduced failure still exits with status 1.
* `crk mutate FILE --json` tries type-checked changes to top-level equations in temporary copies. It reports operator edits, simple swaps and constant results as Killed, Survived, Uncovered or Inconclusive. Inspect survivors for equivalent changes. The JSON report lists checks that failed or still passed, with per-claim counts before shrinking. Integration runs are excluded.

Verification returns 0 for a successful run, including an unchanged local selection. It returns 1 for blocking outcomes or an empty plan and 2 for command or build errors. Not covered is a warning. Mutation returns 1 if any candidate was not killed. Command and build diagnostics go to stderr.

See [decision 13](../DECISIONS.md#13-single-file-verification) for implementation limits and [§8](../SPEC.md) for the design.

## Locate a failed claim

A failed `expect` reports the file, line and column at its declaration. In JSON, `checks[].location` carries one-based lines and Unicode scalar columns. Its `span` covers the `expect` keyword in half-open UTF-8 byte offsets. For a service contract or an interface law, the location is in the file declaring the law, even if another module supplies the instance. Automatic obligations have no source claim.

For an ordinary check such as `expect price(sku) == 402`, the runner shows both values when the comparison is false. JSON exposes `comparison.operator`, `comparison.left` and `comparison.right`. The previews are display strings in operand order. They come from the same execution as the smallest reported counterexample. A claim can have the expected value on either side.

Only outer comparisons (`==`, `!=`, `<`, `>`, `<=`, `>=`) get previews. Large values may be shortened or replaced by a placeholder. Previewing never calls a user-defined Show. Integration checks and checked graphs containing opaque data omit comparison previews. As with other test output, treat counterexamples, messages and reports as potentially sensitive.

## Stateful contracts

Run `./lang/crk verify lang/examples/stock.crk` for a service with a stateful provider, a filtered contract and two examples. Each accepted input starts with ten units of stock. The cancellation example checks the stock and simulated clock immediately after a timeout. The success example verifies that a completed reservation stays deducted. The runner checks for unfinished children, timers and queued continuations at operation exit.

## Local audit cache

Ordinary CLI verification writes positive results beside the entry file under `.crk-cache/`. Every proposed hit must match an independent run in a fresh worker. The cache currently measures reuse opportunities and does not skip execution. JSON reports include the original revision and time on each confirmed hit. A mismatch fails verification and creates a quarantine marker for that directory. Investigate the mismatch and rerun with `--all --fresh`. A quarantined directory stays disabled until replaced.

The cache bypasses CI, integration, mutation, replay and projects containing opaque data or foreign imports. Handwritten tests and laws include transitive references in all branches. Providers, implementations, type declarations and signatures are conservative shared inputs. Automatic obligations use the full project identity. See [decision 17](../DECISIONS.md#17-foreign-adapters-and-independent-cache-audits).

## Local change selection

During edits use `crk verify --changed` or `crk watch verify --cases 20`. Start with the same flags you plan to keep. The first eligible run selects the whole plan. Each subsequent run checks the current source and reruns affected jobs using their original indices, budgets, generators and seeds. Adding a signature or changing an implementation can invalidate unrelated examples conservatively. Changing only comments does not invalidate a plan.

`selection.executed` counts actual jobs. `selection.skipped` lists unchanged jobs by name, index and execution identity. Zero executed jobs can exit successfully. No verdict or counterexample is retrieved from this index. It is kept separately from the audit cache, records only positive identities after a successful run and is never release evidence. A missing, damaged or older index starts another baseline. If an entire project entry has the same checked source snapshot, file paths, compiler, host and verification settings, a complete plan of eligible jobs can skip worker startup. The CLI reports `unchanged plan` and `selection.reusedPlan` in JSON. Any source change, even a comment, recomputes the entry plan. It still uses execution identities to select individual jobs. A warning prevents this shortcut. No writes to the index are needed for an unchanged rerun.

File and package adapters, opaque data, shared inequality witnesses, quarantined cache directories, CI and `--fresh` force full execution. Application-supplied host groups load no JS during a build and ordinary checks cannot use Js. Always run `crk verify --all --fresh` before release. Use `--integration` separately only against appropriate services. A project with several importers of an integration module runs its real-service checks once. An empty integration selection exits unsuccessfully.
