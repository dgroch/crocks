# Design decisions · draft 3

This ledger covers the reviews of `8e0e645a` in [PR 1](https://github.com/dgroch/crocks/pull/1). Section numbers refer to [SPEC.md](SPEC.md), and Sample numbers to [SAMPLES.md](SAMPLES.md). **fixed** means the draft now specifies a resolution. **kept** identifies a deliberate choice. **deferred** places work outside the initial design or release. **changed** marks a draft 2 default that draft 3 replaces. None implies an implemented compiler or a reproduced experiment.

Sections 1 to 5 were written for draft 2. Draft 3 corrects the rows that the review of draft 2 in [PR 2](https://github.com/dgroch/crocks/pull/2#pullrequestreview-6523976884) found overstated. Section 6 answers that review finding by finding. Section 9 records the follow-up review of §6.1.

## 1. Blockers and replies

| Finding | Disposition | Resolution and location |
|---|---|---|
| B1 · environment-dependent foreign purity | fixed | §§9.3, 11.2 exclude every reachable foreign call, even with source, imports and lockfile hashed. RATE, time zone and locale can vary. |
| B1 reply 5067932903 · honest JS file change, Unicode variation | fixed | §§9.3, 11.2 also exclude a genuinely pure but changed JS module and key engine, Node and Unicode data. |
| B1 reply · callback exclusion too broad, opaque inputs | kept | §§6.1, 11.1–11.2 allow tracked language closures and deterministic local supplies. Exclude opaque behaviour without complete dependencies. Sample 2 remains eligible. |
| B2 · ignore, invoke and defer | fixed | §6.1 keeps every stored or returned function pure. An effectful function can be passed only as a block that cannot escape, and its effects are counted where it is written. Ignoring, invoking and passing on therefore follow one rule. |
| B2 reply 5067933095 · handled callback failure, later arrow effects | deferred | §6.1 passes a block's failure through the callee to the code that wrote the block, where `attempt` can handle it while the needs remain. Effect sets on stored arrows wait for a later release. A bare arrow already means pure, so adding them breaks nothing. |
| B3 · false expansion and identical charges | fixed | §§8.1–8.3 separate enumeration from sampling. No symbolic proof verdict now. Any later proof requires pure deterministic terms and exclusion of earlier matches. |
| B3 reply 5067933329 · overlapping heads | kept | §§2.1, 3.1, 8.3 retain ordered fallbacks, with disjoint cases for future reasoning. Sample 3 relies on order. |
| B4 · race, expiry and sibling failure leak work | fixed | §§7.1–7.2, 9.1 require child ownership, cancellation at waits, cleanup and joins on the runtime's own scheduler. Sample 4 checks the loser, and its second test shows the cost when a loser ignores cancellation. |
| B4 reply 5067933517 · eager Promise, retry and cleanup | fixed | §§7.1–7.2, 9.3 start fresh calls per attempt, pass an abort signal and await work that ignores it. §7.2 states what a deadline bounds. The runtime's own tests cover timing and deep chains. |
| B5 · unchanged written signatures | fixed | §§10, 11.1 separate resolved interface and execution identities for types, evidence, closures, generated operations and providers. |
| B5 reply 5067933738 · four identity rules | fixed | §§4.1, 11.1–11.2 hash full types, resolved signatures, selected evidence and bindings, then all reachable bodies. Reject overlapping specializations. Re-resolve changes to visibility. Adding a constructor rechecks callers, comments preserve reuse. |

## 2. Major and minor threads

| Finding | Disposition | Resolution and location |
|---|---|---|
| M1 · deterministic time | fixed | §§7.2, 11.2 define advancement, scheduling identity and reporting of alternate schedules. |
| M1 reply 5067933918 · deadline ties, early failure and busy loops | fixed | §§7.1–7.2, Sample 4 give ordinary wakeups priority, use registration order and first success, and limit interruption to waits. |
| M2 · loop equality, depth and resource verdicts | fixed | §§8.1, 8.3, 9.1, 11.2 separate conditional reasoning from completion and exclude incomplete outcomes from reuse. |
| M2 reply 5067934094 · worker and warm-up variation | fixed | §9.1 uses explicit frames, loops, iterative equality and a trampoline. Every tail call reuses a frame, and the budget defaults to 1,000,000 and can be raised. A host stack setting cannot define the language limit. |
| M3 · remaining effects and escaping callbacks | fixed | §§6.1–6.2 give the three provider calculations, closed entry checks, graph errors and lifetime rule. Samples 3, 4 and 6 show failure handling separately. |
| M4 · method presence, nested constraints and ambiguous join | fixed | §§4.1–4.2, 8.2–8.3 require unique typed evidence and automatic checks. Maybe(Int) lacks Semigroup and untyped empty join fails. |
| M5 · throws, missing services, mutable imports, tag-only values | fixed | §§6.2, 9.2–9.3 require complete service wiring, defensive deep copies, shape validation and distinct failure, cancellation and defect channels in both directions. |
| M6 · exact arithmetic and interchange | fixed | §§3.3, 9.2 specify BigInt, negative floor division, restricted derivations and JSON above the safe Number range. |
| M7 · commutativity misses broken evaluation and differentiation | fixed | §8.3 and Sample 1 name the needed arithmetic axiom and add independent numerical and structural checks. |
| M7 reply 5067934281 · low potential coverage and uncertain verdicts | deferred | §§8.2–8.3, 12.2 keep finite enumeration and sampled callbacks. Constructor splits, induction and proof savings need evidence. The hand classification of 572 law assertions among 12,299 cannot establish coverage. |
| M8 · forbidden charge and surviving loser | fixed | §§6.2, 7.2, 8.3 and Samples 3–4 check attempts, cancellation and pending work. Mutants must fail even with the right result. |
| M9 · provenance, audit contradiction and remote drift | deferred | §§11.2–11.3 delay sharing. Fresh comparisons, blocking mismatches, isolation and independently scheduled external contracts apply from the outset. |
| M10 · incomplete tree and stale positions | fixed | §10 defines tooling ADTs, comments, spans, holes, binders, normalization, both round trips and atomic revision checks. Draft 3 lists every variant with its fields, adds type and signature nodes and the hashed encoding, and says that edits address the source tree. |
| M10 · positional edit command | deferred | §§10, 11.3 require revision checks when shipped. Programs have no access to the compiler tree. |
| M11 · investment gate | kept | §§1, 12.1–12.2 commit to the compiler. Compare during development, including effects and interop as they arrive. |
| M11 reply 5067934433 · baseline, history, writing trial and stop criteria | fixed | §§12.2–12.3 profile real changes, compare optimized stacks and preregister thresholds. Low avoidable cost limits optimization spending. Defects take priority over token savings. |
| M12 · ambiguous arithmetic, pipeline, wildcard, pairs and context | fixed | §§2.1–2.3, 3.1–3.3 and Samples 2–6 specify each parse and shared imports. Sample notes identify expected operations, types and effects. |
| M12 reply 5067934648 · claims, newlines, record heads and race lines | fixed | §§2.2–2.3, 3.1, 7.2, 8.1 distinguish binding, expect, sequential steps and branches. A tuple cannot be a binding head. |
| M13 · order of effectful mapping | fixed | §§4.2, 7.2 reserve map for pure work. Sample 3 checks start counts for each and concurrent. §7.2 also specifies failure after suspension. |
| N1 · incorrect crocks rationale | fixed | §3.3 defines signed-zero and NaN equality directly. The old public equals equated signed zeros even though isSame distinguished them. |

## 3. Second review and pilot

| Finding | Disposition | Resolution and location |
|---|---|---|
| S1 · when a call runs | fixed | §§2.1, 6.1 cover binding, argument, bare statement and final expression with no separate effect arrow. |
| S2 · state, cancellation and resource release | fixed | §§6.2–6.3, 7.1, 11.2 cover fresh shared cells, the two-key counterexample, release on cancellation and deterministic reuse. Samples 3–4 use both mechanisms. Draft 3 adds the acquiring form of `ensure` for cancellation during acquisition, and the application scope of §9.3 for state that lasts across calls from JavaScript. |
| S3 · runtime cost, tail copies and missing effect operations | fixed | §§7.2, 9.1, 12.2 replace crocks with plain data, array views, explicit execution and the runtime's own scheduler. Benchmark allocation, list walks and exact arithmetic. |
| S4 · weak claims, no claims and misleading sample counts | fixed | §§8.1–8.3 require claims, counts and mutation checks. Samples 1 and 5 catch wrong operators, swapped bounds and negative savings. Include a nonempty median control. |
| S5 · fifteen handwritten pilot submissions | fixed | §§2.1–2.3, 3.3, 5–8, 9.3 settle Bool, Maybe, Unit, comments, operators, helpers, discards, provider state, iteration, retry, date interop and verdicts. The repeat on PR 2 still found 15 to 19 guesses per model. Section 6 lists the rules added in response, and §12.3 repeats the trial against draft 3. |
| S6 · argument swaps | fixed | §§2.3, 3.3, 5, 8.3 let any signature declare labels, which a direct call must then give. They use value-first order and separate Money from Quantity. Same-type positional swaps such as reversed concat still need examples and mutations. |
| S7 · hidden foreign effects and Promise encoding | fixed | §§9.2–9.3 and Sample 6 show both clauses, exact export name, tagged payloads and settlement before checking. |
| S8 · alignment churn | fixed | §2.2 and all samples use single spaces and no column alignment. |
| S9 · case-only names and comment confusion | fixed | §§2.1–2.2, 3.3 and Samples 1, 5 use Variable and point, reserve # for comments and explain // as division. |
| S9 · ownership of Timeout and invisible Clock | fixed | §7.2 and Sample 4 qualify Clock.timeout and use the built-in error without redeclaration. |
| S9 · law input types and record arms | fixed | §2.3 requires typed binders. §2.1 and Sample 6 parenthesize a returned record for readability. |

## 4. Review summaries and follow-ups

The five numbered revisions come from comment 8127208957.

| Finding | Disposition | Resolution and location |
|---|---|---|
| Revision 1 · modules and visibility | fixed | §§3.2, 11.1, 12.1 define exports, private edits, opaque facilities and missing generators. Source modules follow the standalone core. |
| Revision 1 · source-free binding | deferred | §§3.2, 11.2 require source until interfaces, executables and their dependencies can be bound verifiably. |
| Revision 2 · service laws | fixed | §6.3 adds the `contract` item, which runs a service's laws against a named supply and enters it afresh for each input. Distinct keys and values, failure and concurrency checks and cleanup remain required. No equivalence inference. |
| Revision 3 · transitive project restrictions | deferred | §§11.2, 12.1 keep optional bans independent of mandatory foreign exclusions. |
| Revision 4 · scope of safety | fixed | §§8.1–8.3 distinguish static guarantees, observations and conditional proof, excluding resource and sandbox guarantees. |
| Revision 5 · build sequence | kept | §12.1 orders milestones by dependency. §12.2 starts comparisons alongside them. |
| First summary 6522930731 · profile, compare hits, plant errors | fixed | §§11.2, 12.2–12.3 require independent reruns, workload upper bounds, matched baselines and error detection. |
| Second summary 6523142894 · cheap pure suite, unchanged JS costs, real slice and migration | fixed | §§11.3, 12.2 separate existing work, external time and migration. A fast local suite with two harness failures and plain JS probes cannot establish owner workload or typed baseline performance. |
| Summaries · stop before compiler or if existing stack suffices | kept | §§1, 12.1–12.3 retain the owner’s compiler decision and revisit specific optimizations and design weaknesses on evidence. |
| Additional comparisons · Unison and Dafny | deferred | §§8.3, 11.1, 12.2 prioritize the three owner-selected JS comparisons. Content identity and proof coverage have separate evaluation criteria. |
| Pilot appendix 8127924710 · one run per model, manual scoring | kept | §12.3 uses the five tasks as starting points only. All 15 relied on guesses. This supplies no measured compiler error rate. |
| Sixth goal 8127945767 · first-use learning, tooling and measurement | fixed | §§1, 10, 11.3, 12.3 include discovery through verification, guide, diagnostics, holes, independent hidden scoring, multiple families and text versus structural edits. |
| Sixth goal · fine-tuning | deferred | §12.3 requires evidence of recurring failures after improving supplied tools. |
| Owner background 8129368869 · motivation, audience, name and runtime | kept | §§1, 4.2, 9.1 retain functional composition, Elixir-style reading and a public JS target. The placeholder remains crk. |
| Later extensions · bridge and DSL toolkit | deferred | §§4.2, 12.1 leave Fantasy Land interoperability and extra DSL tooling open. Samples 1 and 5 already use typed vocabularies. |

## 5. Rewrite choices for Daniel

These are proposed defaults introduced to make this draft checkable. They can be changed independently of the owner's decisions.

| Choice | Disposition | Location |
|---|---|---|
| Single-file Main, nominal records, exact field patterns, no local where or placeholder application | kept | §§2.1–2.3, 3.1–3.2 |
| Imports were selective and unqualified only. Qualified names and imports without a list now exist, and prelude names give way to a file's own | changed | §§3.1–3.2 |
| Labels were notation for two library functions. Any signature may now declare them | changed | §2.3 |
| Full-expression lambdas, conditionals without `end` and fail, grouped pipeline results and postfix operations on closed blocks | kept | §§2.2–2.3 |
| Every item stayed on one line whatever its width. A list now breaks one element per line beyond 100 characters | changed | §2.2 |
| Direct effectful calls, with queued data for work that must be stored | kept | §§6.1, 7.2, 12.1 |
| Only `each` and `concurrent` could run an effectful body. Any function may now take a block, and those two are prelude functions | changed | §§5, 6.1 |
| Errors carried no data and `Errors(…)` was undefined. Errors may carry data and unions have set rules | changed | §6.1 |
| Source-relative Node ES module resolution for installed npm packages and subpaths | kept | §§9.3, 11.2 |
| A missing package or export raised JsError at the call. It is now a build error and a startup defect | changed | §9.3 |
| Sample 0 runs at step 4, Sample 7 introduces the algebra at step 5 and Sample 8 is the first application at step 8. All nine fixtures state both effect sets. | fixed | §12.1, Samples 0–8 |
| Six-place Decimal with ties to even, total Float order, floor division and signed minor-unit wrappers. Draft 3 adds conversions to and from Int and Text | kept | §§3.3, 5, Samples 2 and 5 |
| Either the interface or outer type owner can implement, with one declaration per resolved pair across the program, success-slot Result, function-first ap, no default Int Semigroup and explicit opaque facilities | kept | §§3.2, 4.1–4.2 |
| First success, source-first error on total failure, wakeups before deadlines, queued starts, masked nonfailing cleanup and test-only snapshots | kept | §§6.2, 7.1–7.2 |
| Finite cutoff 256, 1,000 accepted in 10,000 attempts, 500 shrink trials and finite callback tables | kept | §8.2 |
| Tag/args objects, Promise joins and monomorphic JS wrappers | kept | §§9.2–9.3 |
| The frame limit was 10,000 with loops for self tail calls only. The budget is now 1,000,000, adjustable, and every tail call reuses a frame | changed | §9.1 |
| Int accepted bigint only. A safe-integer number is now accepted on input | changed | §9.2 |
| Foreign calls received no cancellation signal. They now receive an AbortSignal | changed | §9.3 |
| Tool-only trees, positive local results only and fresh CI initially | kept | §§10, 11.2 |
| Compare against the strongest baseline on defects with completion and productivity guardrails | kept | §§12.2–12.3 |

## 6. Review of draft 2

This section answers the review of `5318247` in [PR 2](https://github.com/dgroch/crocks/pull/2#pullrequestreview-6523976884). Numbers are the review's own. The owner approved the two language additions, errors with data and block parameters, before this draft was written.

| Finding | Disposition | Resolution and location |
|---|---|---|
| 1 · laws for types that hold functions or hide their representation | fixed | §§3.2, 4.3 add the Observe and Generate interfaces, which the defining module implements. §8.2 says how a law compares through Observe. §4.1 rejects an implementation whose laws could not run, at compile time. |
| 2 · unwritten interaction flag | fixed | §6.1 defines an expression with empty `needs` and `fails` as pure and says why local state and joined children keep it so. §7.2 applies the scheduling rules on every host. §§9.3, 11.1 no longer mention a flag. |
| 3 · `Errors(…)` undefined | fixed | §6.1 defines the union by its set of members, with subset acceptance, joins across branches, narrowing in `match` and the effect of `fail`. |
| 4 · shadowing and the prelude | fixed | §3.1 limits the rule to names the author chose. §3.2 adds qualified names, imports without a list and `Prelude.name`. §5 makes the short collection functions generic over Foldable. |
| 5 · two answers for `f(a)` | fixed | §4.1 gives every type constructor one open position, its first parameter, for built-in and declared types. |
| 6 · no service state between calls from JavaScript | fixed | §9.3 adds the application scope with `start` and `stop`. §6.2 ties state lifetime to it. Sample 8 is the acceptance fixture. |
| Deferred question · effectful functions as values | fixed | §6.1 allows them as block arguments that cannot escape. Stored and returned ones stay deferred. |
| 7 · Foldable law cannot fail, and what laws show | fixed | §4.2 adds a content check for transparent types, requires an inequality claim for a hand-written Eq and states that passing laws show an algebra and not the intended one. |
| 8 · cleanup cannot see an acquired resource | fixed | §7.1 adds `ensure name = acquire do … cleanup …` with masked acquisition. |
| 9 · deadlines and foreign calls | fixed | §9.3 passes an AbortSignal. §7.2 states what a deadline bounds and that a decided outcome stands. `Clock.hold` models uncooperative work, and Sample 4 tests it. |
| 10 · errors without data | fixed | §6.1 allows `error NotFound(Int)`. `JsError` and `BadData` carry Text. Sample 6 reads it. |
| 11 · missing module or export at call time | fixed | §9.3 checks at build and at startup. Call-time JsError covers throws and rejections only. |
| 12 · tail calls and the frame limit | fixed | §9.1 reuses a frame for every tail call, raises the default budget to 1,000,000, makes it an option and defines the outcome outside verification. |
| 13 · unused step values | fixed | §6.1 requires a non-final step to return Unit or be bound, with `_ =` to discard. §2.3 requires a diagnostic for a leading operator. |
| 14 · labels for two library functions only | fixed | §2.3 allows labels in any signature. The prelude's own signatures now parse. |
| 15 · contracts could not run | fixed | §6.3 adds `contract Service with …`. Generators and observations are interface implementations in source, so no build configuration is needed. A provider without a contract is a warning. |
| 16 · missing prelude functions | fixed | §5 adds `show` through the Show interface, `parse_int`, `mod`, `sort_by`, `trim`, `Clock.now` and `Console.print`. §2 adds `%` and `<>` and makes `#{` in a literal an error. |
| 17 · `if` without `end` | kept | §2.3 keeps the form and requires a diagnostic that names the stray `end`. One failure in one trial run did not justify changing every conditional. |
| 18 · layout regardless of width | fixed | §2.2 breaks lists one element per line beyond 100 characters, by three ordered steps, and shows nested blocks. |
| 19 · semantic tree was a sketch | fixed | §10 gives every variant its fields, adds types and signatures, the encoding, the printing rule and the tree that edits address. |
| 20 · Effect named as the execution layer | fixed | §9.1 states that the runtime owns its scheduler and why. |
| 21 · build order gaps | fixed | §12.1 builds the module loader at step 2, places wrappers and the application scope at step 8 with Sample 8, and moves foreign imports to step 9. §9.1 specifies the output files. |

**Minor points**

| Point | Disposition | Resolution and location |
|---|---|---|
| `pending_children` | fixed | §7.2 calls it a self-test of the runtime. |
| `Exit` has no value for a defect | fixed | §7.1 adds `Crashed` and defines defects and their cleanup. |
| "nonempty braces" | fixed | §2.2 drops the qualifier. |
| Reserved words as field names | fixed | §2.2 allows them for record fields. A leading underscore stays excluded, so a field such as `_id` needs an adapter. |
| No fallback to the default export | kept | §9.3 says that an adapter module is the normal case. |
| Int accepted bigint only | fixed | §9.2 accepts a safe-integer number on input. §9.3 exports JSON codecs. |
| `not a == b` | fixed | §2.3 moves `not` below comparison, as in Elixir. |
| Constructor pipeline stages | fixed | §2.3 allows them. Sample 2 uses one. |
| Destructuring steps, `_` in lambda heads, typed bindings | fixed | §2.3. |
| Module file stem and lookup | fixed | §3.2. |
| Namespaces of an export entry | fixed | §3.2. |
| Decimal | kept | §§3.3, 5 add conversions. It remains in the first release. |
| Five `implement` blocks for one Monad | kept | One way to write an implementation is easier to learn and to key. Revisit if the trial shows it costs correctness. |
| `concurrent` bound and `retry` delay | fixed | §5 adds `concurrent_limit`. §7.2 adds `delay:`. The body still cannot see the attempt number. |
| Substitution cross product | fixed | §8.2 uses Int alone for an unconstrained variable. |
| Enumeration and callback tables | fixed | §8.2 never enumerates a function binder. |
| Sample 7's note | fixed | It lists the derived Eq and Json laws and the expected reports. |
| `crk run` on failure | fixed | §11.3 gives the output and exit statuses. |

## 7. Rules taken from other languages

Draft 3 borrows established rules where they exist. Each can be checked against its source.

| Rule here | Source |
|---|---|
| A block parameter cannot escape, and its effects belong to the caller (§6.1) | Swift's non-escaping closure parameters with `rethrows`. Kotlin's inline lambdas. Effekt's block parameters |
| A block's failure is not caught inside the callee (§6.1) | Effekt's lexically scoped handlers. Zhang and Myers, "Abstraction-safe effect handlers via tunneling" |
| Error sets: order-free, subset acceptance, removal by handling (§6.1) | Java's checked exception clauses |
| Narrowing a union arm by arm (§6.1) | TypeScript's discriminated unions. OCaml's polymorphic variants as an implementation technique |
| Errors that carry data (§6.1) | Rust and Swift enums. Zig shows the cost of errors without data |
| Comparing functions in a law by applying them to generated inputs (§§4.3, 8.2) | Haskell's `checkers` and Scala's cats laws |
| Generators chosen by type, built from the generators of the parts (§4.3) | QuickCheck's `Arbitrary` |
| Local state that cannot escape counts as pure (§6.1) | Haskell's `runST` |
| Names from the prelude have the lowest precedence (§3.2) | Rust's prelude |
| Qualified names beside selective imports (§3.2) | Elm and Haskell |
| One fixed open position per constructor (§4.1) | Haskell and PureScript, which fix the last parameter. This draft fixes the first because Result's success type comes first |
| Acquire with cancellation masked, release always (§7.1) | Haskell's `bracket`. Effect's `acquireRelease` |
| A cancellation signal handed to foreign work (§9.3) | The web platform's `AbortSignal`. Go's `context` |
| A long-lived runtime that owns application state (§9.3) | Elm's runtime. Effect's `ManagedRuntime` |
| Reject a discarded result unless explicitly ignored (§6.1) | Rust's `must_use`, Swift's unused-result warning, OCaml's non-unit statement warning |
| Labels required at the call and absent from the type (§2.3) | Swift's argument labels |
| One conformance suite run against each implementation of a service (§6.3) | Go's `nettest.TestConn` |
| `<>` for Semigroup concatenation and `not` below comparison (§2.3) | Haskell and Elixir |

## 8. Draft 3 choices for Daniel

These defaults are new in draft 3. Each can be changed without reopening the findings above.

| Choice | Location |
|---|---|
| The marker for a block parameter is `do` before its type. A block's failure passes through the callee's `attempt` | §§2.3, 6.1 |
| Interface operations and service methods take no block parameters | §6.1 |
| An error union widens only directly, not inside `List` or `Result` | §6.1 |
| The open position of every type constructor is its first parameter. Interfaces over constructors that need two arguments wait for a later release | §4.1 |
| A file's own names hide prelude names without a warning | §§3.1–3.2 |
| `show` returns source form, so Text is printed with its quotes | §4.3 |
| No text interpolation. `<>` joins and `#{` is an error | §§2.2–2.3 |
| Line width 100. A broken list has one element per line | §2.2 |
| 20 probes for a comparison through Observe. Int alone for an unconstrained type variable | §8.2 |
| A provider without a contract, and Foldable content that cannot be checked, are warnings | §§4.2, 6.3, 8.1 |
| A decided outcome survives a later deadline. Work that ignores cancellation delays its owner | §7.2 |
| Frame budget of 1,000,000 | §9.1 |
| A defect inside an application scope ends the call it arose in and leaves the scope running | §9.3 |
| `start` rejects a service the application does not need, although a `with` accepts an unused binding | §9.3 |
| A module cannot export a value with the name of one of its generated exports, such as `start`, `stop` or `encodeTodo` | §9.3 |
| Clock and Console as built-in services, with a recording Console in tests | §5 |

**Still open**

* At the time of the review, nothing in draft 3 had been executed. Section 12 records the first run. Section 11 records the parser and checker runs including Sample 9. The outcomes in the samples are hand traces.
* The block and union review is recorded below. The initial checker covers Sample 9 statically. Runtime checks remain open.
* The first-use trial has not been repeated against draft 3.
* Fantasy Land has 24 algebras and §4.2 specifies 11. Observe removes the obstacle for types that hold functions, but Category, Profunctor, Bifunctor and their relatives also need interfaces over constructors with two open positions, which this release does not have.

## 9. Follow-up review of blocks and error unions

The review used master at `e0de1e27`. These choices refine draft 3 before build step 2. The §2.3 productions stay unchanged. [Sample 9](SAMPLES.md#9-which-attempt-catches-a) gives expected outcomes and independent rejection cases.

| Finding | Decision | Reason and location |
|---|---|---|
| 1 · Identical failures in different scopes | fixed | Mark an escaping failure until the dynamic call receiving the block exits. Forwarding preserves the destination. A wrapper gets its own. A tag or a single Boolean cannot distinguish nested callers. §§6.1, 9.1, 10 |
| 2 · Cleanup invokes an unknown block | fixed | Reject invoking or forwarding an enclosing block parameter during cleanup. Its empty local sets cannot guarantee preservation of the original outcome. §§6.1, 7.1 |
| 3 · Union inference | fixed | Solve direct bounds together before evidence selection. Existing container arguments impose equality. This makes argument order irrelevant and keeps List and Result invariant. §§3.1, 4.1, 6.1 |
| 4 · Competing failures | kept | Retry and race can discard failures. Carry the selected failure's boundary through scheduling so the next handler can decide eligibility. §§6.1, 7.2 |
| 5 · Functions used indirectly | fixed | Only direct calls use block markers. A pure function used as a value accepts pure callbacks, so aliases need no hidden signature. §§6.1, 10 |
| 6 · Nested captures | fixed | Check every intervening lambda for uses of a block parameter or provider cell. A traversal inside a returned closure cannot extend the resource lifetime. §§6.1–6.2 |
| 7 · Partial patterns | fixed | Use the remaining space of whole inputs for both coverage and narrowing. Several arms can exhaust a member and a sibling field can keep it reachable. §§3.1, 6.1 |
| 8 · Equal short names | fixed | Qualify colliding error tags in the declared union so JSON round trips and JS callers can distinguish them. Preserve short tags in Sample 8. §§9.2–9.3 |
| 9 · Block parameter type | fixed | Require an outer arrow during declaration checking. The parser can keep accepting general type syntax. §2.3 |
| 10 · Union kind | fixed | Resolve a nonempty set of concrete error declarations as a complete type. There is no first member to open in an unordered set. §§4.1, 6.1 |

Step 2 can check the static cases and preserve the distinctions in the resolved tree. Steps 3 and 7 must verify failure routing under tail calls, recursion, child tasks and cleanup. At step 8, round-trip both `Stock.Missing(1)` and `Orders.Missing(1)` through the same union and reject an unqualified `Missing` tag.

## 10. Initial checker

The [single-file checker](checker/README.md) started step 2 with a subset parser before the step 1 front end was available. It reads the examples from SAMPLES.md directly. The regression suite checks Samples 0, 1, 4, 7 and 9 and rejection cases. Keep union bounds open across nested generic calls and validate outstanding bounds before reporting success. Otherwise reversing two arguments can change acceptance or a return can bypass the declared union.

Section 11 supersedes this initial implementation. At that point no language program had run.

## 11. Source and checked trees, inference and prelude

The [front end](checker/README.md) uses a single parser for formatting and checking. These choices implement §§2, 4, 5, 6 and 10 within the single-file scope of §12.1.

| Decision | Reason |
|---|---|
| Keep raw token text and half-open UTF-8 byte spans, including trivia and incomplete regions. | Concatenating the leaves must reproduce a file even during a broken edit. The formatter writes to stdout and preserves comment attachment and explicit grouping. |
| Print checked syntax separately, using recorded names, slots and references. | Pipelines expand to calls. Printing from a JSON copy and checking again tests independence from the original source. This internal tree does not define the binary cache format. |
| Share one constructor variable across all occurrences of f in a signature instantiation. | Matching f(a) against Result(Int, Text) fixes the second slot to Text everywhere in that call. Resolve evidence after bounds and types have settled. |
| Record parent and prerequisite evidence recursively. | A generic body can rely on its declared requirements. An instantiation must supply concrete evidence. The implementation key ignores constraints and fixed arguments. |
| Put the §5 signatures and ordinary library equations in prelude.crk. | The checker can validate the prelude itself. A small explicit list separates the 15 runtime primitives from accidentally missing equations. The private quotient helper stays out of client scope. |
| Keep user imports at step 6 and execution at later steps. | All ten samples and the specification examples exercise parsing and formatting. Eight standalone samples also exercise the checker. Samples 3 and 6 import other user files. |

The tests exercise both required diagnostics, malformed and incomplete source, comments and line endings, negative typing examples, the prelude, and checked printing. They establish static behaviour only. Section 12 adds execution checks for cancellation, failure boundaries, cleanup and short-circuit traversal.

## 12. JavaScript generation and the first running program

Step 3 and the Sample 0 part of step 4 share one [compiler and CLI](compiler/README.md). The executable example is [examples/first.crk](examples/first.crk). Running `./lang/crk run lang/examples/first.crk` from the repository root printed `42`. Calling main from the built ES module returned `42n`.

| Decision | Reason and check |
|---|---|
| Generate ES modules and readonly TypeScript declarations from the checked tree. Use one adjacent runtime with a relative import. | The CLI imports the emitted module. A byte comparison with Sample 0 keeps the executable fixture in sync. No dependency on the existing crocks library is needed. |
| Compile language calls to requests handled by an explicit stack of suspended generators. | Entry counts as one frame. A tail call replaces its frame. A surrounding handler, retry or cleanup can retain a continuation at the same logical depth. Tests cover 100,000 alternating tail calls with a limit of one and 15,000 nested non-tail calls without native recursion. A fresh Node worker also ran a 25,000-call chain twice with a limit of one. |
| Keep block ownership and provider bindings separate from frame storage. | A forward preserves the original context. A wrapper captures its own. A marked failure carries its destination through unwinding and scheduling. Sample 9 probes exercise the same A from three origins, cleanup before retries and the selected race outcome. |
| Give cleanup a bounded recovery entry after a frame overflow. | With a limit of one, an exhausted stack initially prevented even the first cleanup call. Unwinding now permits cleanup to use the configured budget again. A nested overflow within that recovery cannot reset the budget. A regression checks Crashed at limits one and five. This specifies an implementation choice left open by §9.1. |
| Run tasks to a wait or completion. Use the same queue and timer selection for both clocks. | The CLI waits on host timers only when idle. The test launcher advances simulated time. Tests cover synchronous cancellation of a queued loser, zero waits, bounded traversal, deadlines, child depth and joined cleanup. Sample 4 returns at 1,000 and 30,000 simulated milliseconds for its two providers. |
| Compile the checked prelude and supply runtime primitives plus loops for folds, each and short-circuit predicates. | The loop calls language callbacks through the scheduler. A predicate that would recurse on the second element demonstrates that any stops on the first success. List pattern tails share an array with an offset. |
| Copy supported monomorphic data at synchronous exports and traverse structures iteratively. | Tests pass a 12,000-level recursive value, reject cycles, unsafe integer inputs, holes and getters, and materialize list tails. The internal launcher uses trusted values. The application scope and foreign adapters in §9.3 remain separate work. |
| Keep build output by default and run in a temporary directory by default. | Both paths use the same emitter. An explicit `--out` retains the files for inspection. The CLI requires Show on the result of main and distinguishes typed failures from build and runtime defects. |

The runtime tests use selected expressions from Samples 1, 2, 4, 5, 7, 8 and 9. They do not establish that all sample claims, laws or service contracts pass. In particular the persistent JavaScript application in Sample 8 still needs step 8. Step 5 will supply the language test runner.

## 13. Single-file verification

Step 5 adds the [runner](verify/README.md). From the repository root, `./lang/crk verify lang/examples/box.crk` ran Sample 7 with one example, 19 sampled checks and four exhaustive checks for Box. The 23 automatic checks still run if the example is deleted. The summary includes the prelude and reads `1 Passed, 119 Sampled, 19 Exhaustive`.

| Decision | Reason and check |
|---|---|
| Require a top-level expect and compile claims and fixtures only for verification. | Tests and contracts run through the same scheduler as ordinary calls. A failed claim stops the case. A typed failure can satisfy a pattern, while a frame limit blocks verification. |
| Run the CLI suite in a worker with a host watchdog per check. | A busy loop can prevent simulated time from advancing. A timeout ends the suite and retains completed results and the most recent progress counts, updated every 64 draws. |
| Enumerate known products through 256 tuples. Use a seeded generator otherwise. | The default budgets follow §8.2. Size cycles from 0 through 32, capped at 3 for Traversable to bound applicative expansion. Higher-order table keys use three probes. Observe uses 20. These finite observations cannot establish function equality. |
| Record the source digest, runner version, check index, draw, configuration, shrink path and failure fingerprint in a replay token. | Replay regenerates and checks the failure. A regression shrinks a filtered integer failure to 1 and rejects replay after a source edit. Tokens depend on the original file path. |
| Schedule laws by implementation and check Foldable content separately. | A fold that consistently loses its element passes fold agreement and fails the content check. An absent provider contract produces a warning. |
| Mutate temporary copies of the selected file after a passing baseline. | All eligible top-level equations are candidates. The initial implementation tracks coverage and results per check. Changed-definition selection, general expression swaps and reporting each surviving claim remain open under §8.3. |

The default budgets passed on the language files from Samples 1, 2, 4, 5, 7, 8 and 9. This excludes the page script in Sample 8. Imports and foreign adapters remain later steps. Some unsupported generator and comparison shapes still produce Incomplete during verification. Moving all such diagnostics to definition checking remains open under §4.1.

## 14. Source modules and explicit exports

Step 6 implements the source loader in [checker/modules.mjs](checker/modules.mjs) and connects it to checking, checked printing, building, running and verification. No grammar change was needed. The [shop project](examples/shop/) contains Samples 2, 3 and 6 verbatim.

| Decision | Reason and check |
|---|---|
| Search beside the importing file, then in ordered `--path` directories. Identify files by real path and check module names against file stems. | A diamond loads a shared dependency once. Cycles, conflicting files for a single name and missing or mismatched headers are errors. A headerless entry stays private. |
| Resolve separate namespaces before inference. Keep the entry file's source spellings for checked printing. | Qualified imports do not reserve local names. Explicit lists participate in collision checks. Tests cover hidden representations, public signatures, qualified services, providers and a shadowed Prelude.count. |
| Check implementation ownership in its declaring module and collect evidence over the graph. | An implementation can use a qualified imported interface for a local type. Its laws run even when reached through another module. A third module cannot define an orphan implementation. |
| Emit one ES module and one declaration file per source, with relative imports and a shared runtime. Link each dependency once into the entry program. | The graph uses distinct internal identities for equal spellings. JavaScript constructors retain short tags. At an error boundary only colliding members of the declared union acquire module prefixes, including inside lists and wrapper failures. |
| Verify in dependency order and fingerprint all module sources for replay. Mutate only the selected file. | Changing a dependency invalidates a token. Temporary mutants still resolve the original imports. |

Running `./lang/crk verify lang/examples/shop/Orders.crk` at default budgets produced 5 Passed, 125 Sampled and 23 Exhaustive including Shopping and the prelude. All four Orders tests ran against the declining provider. Checking StripeAdapter loads both dependencies without external calls. Building or executing the foreign adapter remains step 9. Step 8 still owns the persistent application scope.

## 15. Services, contracts and scheduled cleanup

Step 7 builds on the scheduler from §12 and the runner from §13. Run `./lang/crk verify lang/examples/stock.crk` from the repository root. The [example](examples/stock.crk) checks a stock reservation against a fresh warehouse for every input. With the default seed the contract accepted 1,000 cases and rejected 2,618. Both examples passed. Changing release to subtract stock broke the contract and the rollback example while the completed order still passed.

| Decision | Reason and check |
|---|---|
| Resolve every supplied binding, including unused ones. A provider method uses the map installed by its surrounding supply. | This interpretation of §6.2 makes dependencies independent of binding order. A nested caller with a different provider for the same dependency previously redirected the method. Both binding orders now use the original dependency. Direct self-calls are rejected even under another supply. |
| Check filters separately for purity. Run ordinary verification against simulated time and integration checks against the real clock. | A service law may exercise its methods in claims and steps. Letting it mutate state in the filter would change the starting state of the case. Integration reports identify the clock. Foreign adapters still require step 9. |
| Use bigint milliseconds for simulated timers. Cancel descendants using an explicit stack and check the scheduler for leaks at exit. | One millisecond after 2⁵³ was previously lost. Cancelling 6,000 nested deadlines previously exhausted the JavaScript stack. Both cases now complete with their language outcomes. |
| Record the first defect and request sibling cancellation immediately, before cleanup can suspend. | A queued sibling could start while a crashing task waited in cleanup. A second cleanup defect could also replace the original one. Regression tests check the first defect and outer cleanup status. |
| Retain masked acquisition, joined cleanup and marked failure handling from §12. | Cancellation during acquisition skips the body and releases the acquired resource exactly once. Failed acquisition skips release. Delayed concurrent charges show both starts, then Failed and Cancelled cleanups before the caller resumes. Retry shares the provider cell and waits only between attempts. |

These checks cover the FIFO scheduler. They do not explore additional schedules or establish behaviour of external services. Persistent state across separate JavaScript calls belongs to step 8.

## 16. JavaScript application scopes

Step 8 runs [Sample 8](examples/todos/page.js) with the original language and page sources. Chromium displayed `1 of 2 done`. TypeScript 5.9.3 checked the generated declarations in strict mode.

* A runtime-private token registry binds provider exports to service identities and dependencies. Startup checks the full supply before initializing a fresh map of cells. Use a qualified service key to disambiguate equal short names.
* Every application call owns its own scheduled operation and frame budget. Calls share cells and real host time. Stopping interrupts idle timers and joins all calls before clearing the map. A defect in one call leaves its siblings and the application usable.
* The checker and emitter share the representation visibility check. Reserve generated names for applicable exports. Monomorphic transparent types receive JSON helpers. Encoders return strings and decoders return copied JavaScript values, throwing for invalid input. Generic types require a concrete type argument to select a codec and do not get standalone JavaScript helpers.
* Tests cover independent stores, mutation of returned records, missing and cyclic dependencies, late calls, and cleanup during shutdown. Generated declarations describe the required service keys. Runtime checks also enforce exact supplies.

## 17. Foreign adapters and independent cache audits

Step 9 adds checked [foreign imports](compiler/README.md#foreign-imports) and an [audit cache](verify/README.md#local-audit-cache).

| Decision | Reason and check |
|---|---|
| Check adapter exports in a Node subprocess using the declaring source directory, then check them again when the Js host starts. | A package subpath resolves outside the output directory. A default object cannot substitute for a named export. Replacing the file after build fails startup. Module initialization runs during build, so inputs must be trusted. |
| Require concrete transparent boundary data. Pass a fresh AbortSignal to every invocation. | A nested record survives later adapter mutation. Synchronous throws and Promise rejections raise JsError. Bad shapes and failed inspection raise BadData. Retry invokes the adapter again. |
| Drive foreign settlement through the same ready queue as timers. Keep observing aborted Promises. | A noncooperative adapter delayed stop until settlement. A masked acquisition completed after cancellation, skipped its body and released its resource once. Sample 6 ran against a controlled local adapter through integration verification and the Orders application. No external Stripe account was used. |
| Compare cached positives with independently executed checks before reporting a hit. | A modified count triggered a blocking mismatch and directory quarantine. CI, foreign and opaque projects, integration checks, mutation and replay bypass the cache. Audit mode makes no speedup claim. |
| Hash versioned checked syntax and reachable equation groups with the plan, budgets, compiler and host. | Comments preserved hits. An edit in an untaken branch invalidated its caller and left an independent example eligible. Automatic obligations use the entire project. Interface and provider changes conservatively invalidate more checks. Type checking still runs on the whole graph. |

The nine build milestones are distinct from the comparative evaluation and first-use trials in §§12.2–12.3. Cache validation remains local. The implementation does not publish shared results, provide a stable distribution format or execute live external contracts by default.

## 18. Queries and structured results

The [query commands](checker/README.md#explore-a-checked-project) take a target and an explicit file. Use the already resolved graph and the checker's unifier. A query can retain a typed hole while its surrounding call constrains the type. Executable builds still reject holes. Replacing cost with ?calculate in Sample 2 finds the pure Item to Int callback at its declaration. Show and why follow static references into dependencies. They describe source relationships, while the audit key also covers possible dynamic selections. The CLI accepts --json, retaining exit status and reporting locations and type or effect details when available.

## 19. Law eligibility, derived operations and mutation evidence

The checker requests the runner's concrete law plan without executing the program. It checks binder generation and comparison sites before accepting implementations. The regression for a hidden type first fails for missing Generate, then for missing Eq or Observe, and finally passes with both facilities. This addresses the static eligibility gap in §13. Runtime exhaustion and a generator that does not terminate remain separate concerns.

Generated calls carry the concrete type arguments selected by the checker through generic requirements. The runtime uses the same JSON boundary and deterministic generator as verification. A direct language test round-trips a list of records with Int 9007199254740993 through generic Json functions. Another calls generate outside the runner.

Mutation now swaps complete expression spans inside argument lists and records passes and failures by claim number on the original draws. A regression kills a same-type swap on the second claim while retaining the first as passing. Selection is still the requested source file. This intentionally includes unchanged definitions and makes no changed-line optimization claim.

## 20. Release check and first-use guide

Run `node lang/validate.mjs` from the repository root with Node.js 24. The check runs the checker, compiler and verifier suites and extracts programs directly from [the samples](SAMPLES.md) and [guide version 1](SKILL.md). It checks both round trips, executes Sample 0 expecting 42, verifies Sample 6 against a local JavaScript adapter that requires 12n and an AbortSignal, and runs the other samples and stock example fresh with default budgets. The six guide examples use 20 cases and up to 300 draws for quick feedback. A verification with only prelude checks cannot satisfy a fixture.

For the initial release check, all 137 tests and the documented programs passed. Separate checks of the generated Sample 8 application displayed “1 of 2 done” in Chromium and compiled a strict TypeScript 5.9 client requiring Store. The release command needs neither tool. The adapter exercises the foreign boundary without contacting Stripe.

These are implementation checks. The cross-language comparison and independent first-use trials in §§12.2–12.3 remain open. At this point only five non-merge commits touched .crk files. That history is too short to estimate savings across 200 representative edits. No independent model-family or human-review results are claimed.

## 21. Discover project roots and publish one consistent output

The printer originally had to skip five imported modules in its build script. A standalone build and an importing build could choose different internal names for the same definition. The last writer could then break a different entry without a type error.

A version 1 [project](README.md#build-a-project) discovers all roots and their dependencies, checks them against one source snapshot and chooses one linker separator absent from source identifiers. Keeping the separator inside the identifier alphabet lets the law checker parse inferred types. Each root still sees only its own imports. We require byte-identical output for any shared module. This catches future context-dependent code generation instead of silently accepting whichever root ran last.

The builder validates before writing, stages replacements, skips unchanged bytes and uses a local inventory to retire stale generated files. It rejects manually changed output and refuses to mix a standalone build into a managed directory. Each rename is atomic. A crash halfway through publication can leave a mixture of versions, so deployments should switch only after a successful build. The output inventory saves writes. It does not skip type checks or prove that tests ran.

## 22. Query the same names that programs use

The printer exposed a mismatch between displayed types and the linker's private names. Search now resolves qualified and unqualified types before matching, with an explicit ambiguity error across roots. Project queries combine checked graphs and index a shared module once. A block hole may suggest a named effectful function. Its caller still has to address those effects. Candidates are suggestions and normal builds continue to reject holes.

The [guide](SKILL.md), [samples](SAMPLES.md) and prelude declarations supply the learning commands directly. Explore reports static dependencies and handwritten checks. A call from a JavaScript host can leave a declaration with no visible Crk callers. The verifier has additional knowledge of generated laws and dynamic providers.

Diagnostics carry a source revision and UTF-8 byte ranges. The checker supplies in-scope alternatives, labels and effect requirements. The CLI proposes localized replacements where possible and leaves source unchanged. Adding a missing effect can alter a public API. Recheck the whole project after a repair.

## 23. Ship a searchable library of ordinary modules

The printer needed common text operations, batching, grouping and precise amounts. We keep reusable algorithms in [Crk modules](stdlib/README.md). Import resolution falls back to the bundled directory after user search paths. The project catalog reads the same signatures, definitions and examples as the compiler. The prelude adds Unicode and URI primitives, a finite Float parser and a seed-driven unfold. No change to §2.3 is required.

Dict and Set keep balanced trees private and expose ordered data for comparison or transport. Date validates civil calendar values and provides explicit UTC conversion without reading the host clock. Errors in user input remain values. There is no implicit spreadsheet header handling, date locale or Float conversion of money.

The runtime optimizes stable sorting, list slicing, filtering and common traversals. Prelude operations must resolve a user's Ord or Eq in the current program while using prelude definitions for their own helpers. An ordering that puts higher scores first exposed a mismatch here. Regression tests cover the custom ordering, stable ties, large batches, dictionary balance and 400 years of UTC dates.

## 24. Bind host operations to calls instead of process-global handles

The card printer kept a registry of numeric keys to reach JavaScript closures and another map to recover host exceptions. The language already has service scopes, an AbortSignal at each foreign call and a typed data boundary. We carry an optional snapshot of host callbacks through that same scheduler environment. The string `host:shop` inside an existing foreign block selects this mode. No grammar change is needed.

The complete startup host is checked eagerly. A call view may supply a subset for one workflow. A missing callback is a configuration defect. File and package exports still receive build and startup checks. No host code runs for an interop report or template. We generate exact callback contracts with reversed input and output conversion rules, including services introduced by an external provider. A weak association lets the JavaScript host recover an original thrown value when that exact JsError is returned. Reconstructing the same message conveys no authority.

The compiler tests exercise overlapping views, abort and settlement, retries, independently compiled providers, bigints, duration range checks and the typed client. Set CRK_TSC to a TypeScript executable to include negative compile-time fixtures.

## 25. Distinguish selecting work from reusing evidence

`verify --changed` selects affected checks during local editing. Selection stores identities only, preserves job indices for replay, rechecks the complete type graph and reports skipped checks outside the results. Failed selections do not replace the previous baseline. Warnings remain visible. Uncertain dependencies and shared witnesses fall back to full execution. The ordinary local audit still compares proposed hits with fresh worker reports. Release checks remain fresh.

A project passes workers the same snapshot used to check its entries. Integration checks shared by several importers run only once. The verifier uses the runtime representation of list tails when comparing a generated value with a slice. A suffix law exposed the previous array-only assumption.

The foreground `watch` command tracks source and manifest edits, including replacements while verification runs. Its default is static checking. A save never triggers real-service integration tests. Project formatting verifies stable reformatting, equivalent parsed syntax and preserved comments before staging replacements. Write mode is explicit.

## 26. Use the checker as the editor's source of truth

The [language server](editor/README.md) uses the same checked references, inferred local slots, typed holes, diagnostics and formatter as the CLI. Open buffers take precedence over disk imports, even before a new file has been saved. Changes invalidate dependent graphs. Opening, closing and filesystem events repeat discovery. Source spans count UTF-8 bytes. Each document translates them into zero-based UTF-16 positions and checks the document revision before suggesting an edit.

Editor requests use no foreign module loading and make no changes to disk. An optional VS Code client chooses the local toolchain in a trusted workspace and launches it over stdio. It has a separate dependency lockfile so installing the compiler does not install an editor client.

## 27. Give agents bounded context and reviewable replacements

A qualified name selects source, nearby contracts, callers, declared checks and typed holes. The budget is measured in UTF-8 bytes. Omissions are explicit and the excerpt keeps source units intact. A separate file revision and child indices locate original source productions. The graph revision still identifies the context used to answer the question.

Edit requests can address those paths, specify byte ranges or reuse a single diagnostic. Preview is the default. A write requires a matching source revision, valid boundaries, no overlap and a successful static check including dependents in a manifest project. Crk serializes its edit writers, compares inputs a second time and stages a single-file rename. A concurrent external writer does not participate in this lock. The command is intentionally limited to one file. For scratch buffers, check accepts source on stdin.

## 28. Split text without losing separators

Address formatting must retain spacing, punctuation and the user's spelling of mixed-case words. The standard library can now group adjacent values by key, retain both halves of a predicate split, keep separators or discard them. Each operation composes existing Crk primitives. Text operates on Unicode scalar values, with an explicit Unicode whitespace trim alongside the smaller prelude trim. Release tests cover long individual runs and thousands of alternating ones.

## 29. Give installed projects the same entry points as repository examples

Project starters include a main program, a JavaScript library consumer and a TypeScript host. The library and host starters use the tested source examples directly. A short project guide is opt-in. The CLI reports its content digest because the containing npm package version alone cannot identify a particular compiler revision. The package excludes local caches and installed editor dependencies.

The project builder marks its dedicated output as ES modules, even in a CommonJS parent. It preserves a user-owned ES module package and refuses to change the module mode of an existing JavaScript directory. Single-file output retains the layout in §9.1. Interop stubs in a project now point to the configured output directory. Static diagnosis checks prior artifacts without loading adapters. A stronger read-only build comparison generates the actual expected bytes in memory, with the same adapter inspection as build.

## 30. Make static queries available to MCP clients

The local MCP server exposes ten read-only tools over stdio. It calls the same guide, project planner, diagnostics, catalog, hole inference, type search and interop report as the CLI. A one-file buffer can be checked against the entire project without changing source. The input schema disallows arbitrary flags. The server reads sources inside the selected project and bundled library. Edits, builds, test runs, imports of JavaScript adapters and network listeners are outside the protocol surface.

Protocol tests cover split UTF-8 input, invalid requests, stale disk state, draft buffers, dependency failures, scope checks and subprocess startup. An external TypeScript client can exercise the interface without adding a dependency to the compiler.

## 31. Keep a file's context stable across commands

The static catalog registers declarations before assigning check names. A check title that collides with a declaration, constructor, field or earlier check gets a distinct query name. Callers, code examples, JavaScript signatures and source edit addresses keep referring to the correct declaration. This affects lookup only.

The CLI resolves a file's imports with its enclosing manifest, including for stdin, single-file build, type queries and verification. Explicit paths take precedence over manifest paths. Reading the settings separately from discovery lets editors check an unsaved entry even if sibling files are unfinished. A project check and a checked edit still include dependents.

## 32. Read ordinary JSON without rounding order IDs

A Crk module reads and writes external JSON independently of the existing typed codecs. Keeping numbers as validated source spellings preserves exact IDs, fractional places and exponents. Application code chooses Int, Decimal or Float. The parser delegates escape validation to the prelude Text codec. Objects retain order and duplicate keys, with last-value lookup for compatibility with JavaScript. The reader distinguishes absent data from null. Nested readers prefix failures with the key or array index that selected the bad value.

Both directions limit container depth to 256. This is an in-memory implementation. The order example and strict TypeScript client exercise an exact bigint and Decimal. Use `CRK_EXTENDED=1` with the release tests for 10,000 deterministic JSON comparisons against the platform parser. Invalid Unicode, very deep containers, duplicate keys and invalid constructed numbers have separate expectations.

## 33. Construct and match values without duplicating tags in host code

Generate a JavaScript object alongside each public, monomorphic, transparent type codec. The TypeScript type and value share an import. The helper uses the existing boundary checks in both directions. A safe number becomes a bigint, nested values are copied and a malformed argument reports its path. The checked input type is available through `from` and `tryFrom` accepts unknown data. A case table must implement every variant. Records receive no variant operations. Errors have a `create` method for the single-error representation.

The original plain records and tagged values remain valid. Copying a large tree for a match has a cost. Code already holding validated data can use a direct tag switch. The interop report lists the available methods, including for projects with no adapters installed.

## 34. Avoid starting a verification worker for an unchanged project entry

Every command still resolves and type-checks the entire current project. On an eligible `--changed` selection, an entry with a complete plan may reuse the ordered job identifiers when the compiler, host, execution settings, file paths and source bytes of its entire import graph match. A changed entry starts the usual isolated worker and resolves individual identities again. Warnings and incomplete plans force that resolution on every run. Explicit fresh checks, CI, integrations, mutation, replay and quarantined caches cannot take the shortcut.

The new local index stores job names, original indices and execution identities for skips. It holds no verdicts, witnesses, generated values, source or counterexamples. A skipped entry reports zero executed checks and all skipped identities. The revision change invalidates earlier indexes.

## 35. Test developer workflows through their public interfaces

The release script runs forty acceptance checks against the command, generated files and stdio servers. Each area uses a fresh project under a CommonJS parent. The same tests can target a separately installed copy of the compiler. TypeScript checking is optional and recorded separately, including the version used. VS Code has an additional extension host test for unsaved edits through the actual editor API.

These workflows give a developer a reproducible regression check on the installed product. Each task has a known answer, which makes them unsuitable as an independent learning or productivity trial. Keep the held-out work in §12.3 separate.

## 36. Derive evidence consistently for recursive collections

The JSON array example revealed that starting Eq at List(Value) failed even though starting at Value succeeded. The first repeated goal can be a pair, List, Maybe or Result along a path of purely structural derivations. Reuse that exact goal regardless of the starting point and continue checking the other fields. A cycle through a user implementation remains invalid under §4.1.

A recursive declaration can also change the type argument. Skipping every field with the same outer type could miss a function in a later payload. Check the actual substituted fields. Track the origin of parameter slots in local copies so a growing instantiation cannot expand indefinitely. Prove the general rule once for such a type and require the new arguments to supply its evidence. This applies to Eq, Show, Json and Generate. The syntax and emitted data format are unchanged.

## 37. Make every bundled operation discoverable from a task

Keep one short explanation and one runnable test for each public library operation, including prelude interfaces and services. The examples are ordinary Crk source. The release suite checks each extracted snippet in isolation, checks for a reference to the advertised symbol and runs the example files. The signature always comes from the installed checker.

The CLI and the eleventh read-only MCP tool search this local index by name or task. Exact qualified names can yield just the source. Results include common synonyms and may be partial matches. Type search and the final checker still decide compatibility. Context, hover and completion attach examples only when the definition file is the bundled source. A project can supply a different Text module without inheriting the bundled documentation.

## 38. Run the reference examples offline in a browser

Bundle the checker, JavaScript emitter, runtime, formatter and explicit checks into a single HTML file. Search uses the same index and ranking as `crk find`. The browser uses an in-memory file table for imports and a new worker for each action. The current example and local drafts live only in the tab. The content policy allows inline assets and Blob modules and prevents external requests. The worker improves responsiveness but cannot guarantee a bound on memory.

The playground is for trying small programs. It omits adapters and integrations and runs the current file's explicit checks with a five-second limit and 20 cases for each sampled law. Keep full verification, automatic jobs, mutation and replay in the CLI. The separate development package keeps the browser builder and test driver out of the compiler's dependencies.

## 39. Show the failing claim and both sides of a comparison

Store source positions beside the checked tree so changes to comments cannot change execution identities. Look up each top-level claim by ordinal in the original law or example. A provider in a separate file must still report the location of the claim in the service declaration.

For failed outer comparisons, keep the original operands in evaluation order. Do not re-run effectful calls or user-defined comparisons to explain a failure. Format only the observation left after shrinking. The two previews are bounded structural displays. Suppress them for integrations and graphs with opaque data. The display and source locations stay out of replay fingerprints and generated application builds.

## 40. Make source maps a local build option

An opt-in build or watch flag adds an inline version 3 map per Crk module. Keep its source URL relative to the generated JavaScript and leave source text on disk. The checked tree stays position independent. Only the debug emitter pairs it with original tokens. Strip position markers before publishing JavaScript. Account for the extra project header, UTF-16 columns, line terminators inside strings and URL-escaped filenames.

The inventory tracks the map together with its JavaScript file. The same flags work for freshness checks. A normal project build removes debug information automatically. The runtime, declarations and production output do not change. The debugger can map a paused generator to a source expression. It cannot reconstruct all calls across scheduler suspensions from a native JavaScript stack.

## 41. Share command discovery across the terminal and agent clients

Keep the command index and flag descriptions in one place. Help must terminate before initialization, the stdin reader or any requested command. The same entry is available from `crk help COMMAND`, `crk COMMAND --help` and the read-only MCP guide. A command's execution category describes project code. Static operations such as formatting can still write files with explicit flags.

Guide version 5 also accepts common topic names such as verification and TypeScript. Command corrections only suggest an action. An unknown verb must never run the nearest match.

## 42. Keep editing static and make project tasks explicit

The optional VS Code client contributes a local crk.json schema and nine snippets. The release tests expand the snippets, check the default source, format it and run its claims. The manifest schema checks names and value shapes. The compiler checks project paths and filesystem state.

A build, a quick verification and a fresh ordinary verification are separate Command Palette actions in trusted workspace folders. Each uses the configured compiler, process arguments and the nearest in-folder project manifest. A modified Crk file or manifest in that folder prevents the action. These explicit tasks can run project code. The language server only performs static work.

## 43. Check coordinated drafts before writing them

A single-file proposal cannot always express an API change and the required caller updates. The CLI and read-only project tools accept a set of complete replacement buffers for existing sources. Validate unique project-relative paths and any supplied saved revisions, then discover imports and check every entry against the same draft snapshot. This operation never writes source. A project edit that adds modules or changes the manifest still requires normal project tooling.

Trying an API change on the card printer exposed a linking error attributed to the top-level entry instead of the actual caller. Keep the source file and text from the innermost module throughout parsing, registration and lookup. A spelling repair on a qualified call can replace the member token using the module's exports. Do not suggest a different function for a real private declaration.

## 44. Check proposed changes without copying unchanged source

A five-site rename across Lettering and Orders on the printer preview took 18,640 UTF-8 bytes in two complete drafts with saved revisions. Five unique text replacements with the same revisions took 546 bytes of request JSON. Both yielded the same checked project and the same host API. The figures measure the specific request payloads. They exclude tool descriptions, prior context and replies.

Accept a mix of full drafts and compact edits. Require a saved revision for every compact edit group. Share the replacement engine with `crk edit` so CLI and MCP agree about byte ranges, syntax paths and overlapping edits. A literal match counts even overlapping occurrences and replaces exactly one. This is text replacement. It has no awareness of scoping, comments or strings. Verify the resulting draft and its callers together before returning. The multi-file path stays read-only.

A clean installation also exposed a missing ignore entry for node_modules in a new project. Add it when creating a new .gitignore and preserve any existing file. Use the singular for a one-module starter in the project commands.
