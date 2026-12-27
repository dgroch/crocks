# Design decisions · draft 2

This ledger covers the reviews of `8e0e645a` in [PR 1](https://github.com/dgroch/crocks/pull/1). Section numbers refer to [SPEC.md](SPEC.md), and Sample numbers to [SAMPLES.md](SAMPLES.md). **fixed** means the draft now specifies a resolution. **kept** identifies a deliberate choice. **deferred** places work outside the initial design or release. None implies an implemented compiler or a reproduced experiment.

## 1. Blockers and replies

| Finding | Disposition | Resolution and location |
|---|---|---|
| B1 · environment-dependent foreign purity | fixed | §§9.3, 11.2 exclude every reachable foreign call, even with source, imports and lockfile hashed. RATE, time zone and locale can vary. |
| B1 reply 5067932903 · honest JS file change, Unicode variation | fixed | §§9.3, 11.2 also exclude a genuinely pure but changed JS module and key engine, Node and Unicode data. |
| B1 reply · callback exclusion too broad, opaque inputs | kept | §§6.1, 11.1–11.2 allow tracked language closures and deterministic local supplies. Exclude opaque behaviour without complete dependencies. Sample 2 remains eligible. |
| B2 · ignore, invoke and defer | fixed | §6.1 rejects effectful function values in all three positions through the first public release. Pure callbacks and scoped iteration have distinct rules. |
| B2 reply 5067933095 · handled callback failure, later arrow effects | deferred | §6.1 gives all four required behaviours, including fallback removing failure while keeping needs. §7.2 supplies iteration now. |
| B3 · false expansion and identical charges | fixed | §§8.1–8.3 separate enumeration from sampling. No symbolic proof verdict now. Any later proof requires pure deterministic terms and exclusion of earlier matches. |
| B3 reply 5067933329 · overlapping heads | kept | §§2.1, 3.1, 8.3 retain ordered fallbacks, with disjoint cases for future reasoning. Sample 3 relies on order. |
| B4 · race, expiry and sibling failure leak work | fixed | §§7.1–7.2, 9.1 require child ownership, cancellation at waits, cleanup and joins on an existing execution layer. Sample 4 checks the loser. |
| B4 reply 5067933517 · eager Promise, retry and cleanup | fixed | §§7.1–7.2, 9.3 start fresh calls per attempt and await uncancellable work. An adapter must pass timing and deep-chain tests independently of its defaults. |
| B5 · unchanged written signatures | fixed | §§10, 11.1 separate resolved interface and execution identities for types, evidence, closures, generated operations and providers. |
| B5 reply 5067933738 · four identity rules | fixed | §§4.1, 11.1–11.2 hash full types, resolved signatures, selected evidence and bindings, then all reachable bodies. Reject overlapping specializations. Re-resolve changes to visibility. Adding a constructor rechecks callers, comments preserve reuse. |

## 2. Major and minor threads

| Finding | Disposition | Resolution and location |
|---|---|---|
| M1 · deterministic time | fixed | §§7.2, 11.2 define advancement, scheduling identity and reporting of alternate schedules. |
| M1 reply 5067933918 · deadline ties, early failure and busy loops | fixed | §§7.1–7.2, Sample 4 give ordinary wakeups priority, use registration order and first success, and limit interruption to waits. |
| M2 · loop equality, depth and resource verdicts | fixed | §§8.1, 8.3, 9.1, 11.2 separate conditional reasoning from completion and exclude incomplete outcomes from reuse. |
| M2 reply 5067934094 · worker and warm-up variation | fixed | §9.1 uses explicit frames, loops, iterative equality and a trampoline. A host stack setting cannot define the language limit. |
| M3 · remaining effects and escaping callbacks | fixed | §§6.1–6.2 give the three provider calculations, closed entry checks, graph errors and lifetime rule. Samples 3, 4 and 6 show failure handling separately. |
| M4 · method presence, nested constraints and ambiguous join | fixed | §§4.1–4.2, 8.2–8.3 require unique typed evidence and automatic checks. Maybe(Int) lacks Semigroup and untyped empty join fails. |
| M5 · throws, missing services, mutable imports, tag-only values | fixed | §§6.2, 9.2–9.3 require complete service wiring, defensive deep copies, shape validation and distinct failure, cancellation and defect channels in both directions. |
| M6 · exact arithmetic and interchange | fixed | §§3.3, 9.2 specify BigInt, negative floor division, restricted derivations and JSON above the safe Number range. |
| M7 · commutativity misses broken evaluation and differentiation | fixed | §8.3 and Sample 1 name the needed arithmetic axiom and add independent numerical and structural checks. |
| M7 reply 5067934281 · low potential coverage and uncertain verdicts | deferred | §§8.2–8.3, 12.2 keep finite enumeration and sampled callbacks. Constructor splits, induction and proof savings need evidence. The hand classification of 572 law assertions among 12,299 cannot establish coverage. |
| M8 · forbidden charge and surviving loser | fixed | §§6.2, 7.2, 8.3 and Samples 3–4 check attempts, cancellation and pending work. Mutants must fail even with the right result. |
| M9 · provenance, audit contradiction and remote drift | deferred | §§11.2–11.3 delay sharing. Fresh comparisons, blocking mismatches, isolation and independently scheduled external contracts apply from the outset. |
| M10 · incomplete tree and stale positions | fixed | §10 defines tooling ADTs, comments, spans, holes, binders, normalization, both round trips and atomic revision checks. |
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
| S2 · state, cancellation and resource release | fixed | §§6.2–6.3, 7.1, 11.2 cover fresh shared cells, the two-key counterexample, release on cancellation and deterministic reuse. Samples 3–4 use both mechanisms. |
| S3 · runtime cost, tail copies and missing effect operations | fixed | §§7.2, 9.1, 12.2 replace crocks with plain data, array views, explicit execution and an existing effects layer. Benchmark allocation, list walks and exact arithmetic. |
| S4 · weak claims, no claims and misleading sample counts | fixed | §§8.1–8.3 require claims, counts and mutation checks. Samples 1 and 5 catch wrong operators, swapped bounds and negative savings. Include a nonempty median control. |
| S5 · fifteen handwritten pilot submissions | fixed | §§2.1–2.3, 3.3, 5–8, 9.3 settle Bool, Maybe, Unit, comments, operators, helpers, discards, provider state, iteration, retry, date interop and verdicts. §12.3 repeats the trial. |
| S6 · argument swaps | fixed | §§2.3, 3.3, 5, 8.3 require declared labels, use value-first order and separate Money from Quantity. Same-type positional swaps such as reversed concat still need examples and mutations. |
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
| Revision 2 · service laws | fixed | §6.3 requires fresh fixtures, distinct keys and values, failure and concurrency checks and cleanup. No equivalence inference. |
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
| Single-file Main, explicit selective imports, nominal records, exact field patterns, no local where or placeholder application, labelled library positions only | kept | §§2.1–2.3, 3.1–3.2 |
| Full-expression lambdas, conditionals and fail, grouped pipeline results, postfix operations on closed blocks and library-only label notation | kept | §§2.2–2.3 |
| Direct effectful calls and scoped bodies through release, with queued data for later work | kept | §§6.1, 7.2, 12.1 |
| Source-relative Node ES module resolution for installed npm packages and subpaths, with call-time JsError for missing packages or named exports | kept | §§9.3, 11.2 |
| Sample 0 runs at step 4 and Sample 7 introduces the algebra at step 5. All eight fixtures state both effect sets. | fixed | §12.1, Samples 0–7 |
| Six-place Decimal with ties to even, total Float order, floor division and signed minor-unit wrappers | kept | §3.3, Samples 2 and 5 |
| Either the interface or outer type owner can implement, with one declaration per resolved pair across the program, success-slot Result, function-first ap, no default Int Semigroup and explicit opaque facilities | kept | §§3.2, 4.1–4.2 |
| First success, source-first error on total failure, wakeups before deadlines, queued starts, masked nonfailing cleanup and test-only snapshots | kept | §§6.2, 7.1–7.2 |
| Finite cutoff 256, 1,000 accepted in 10,000 attempts, 500 shrink trials and finite callback tables | kept | §8.2 |
| 10,000 active frames, bigint-only Int, tag/args objects, Promise joins and monomorphic JS wrappers | kept | §§9.1–9.3 |
| Tool-only trees, positive local results only and fresh CI initially | kept | §§10, 11.2 |
| Compare against the strongest baseline on defects with completion and productivity guardrails | kept | §§12.2–12.3 |
