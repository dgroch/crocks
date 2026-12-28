# Standard library

Import a module by name. The compiler ships its source, signatures, examples and laws. Use `crk library` to list modules, `crk library Text` for a particular API or `crk library Prelude` for the names always in scope. Add `--json` to consume the same information programmatically.

Search by task with `crk find "round money"`. The [offline playground](../playground/README.md) lets you try and change every operation with the same source as `crk find`.

```crk
module Tags export (counts)
import Text
import Dict

counts : Text -> List((Text, Int))
counts(s) = s |> Text.lower() |> Text.words() |> Dict.frequencies() |> Dict.entries()

test "keys are sorted by Unicode scalar value" do
  expect counts("Tea  pie\nTEA") == [("pie", 1), ("tea", 2)]
end
```

Save as `Tags.crk` and run `crk verify Tags.crk`. Inspect `crk show Dict.frequencies --library` for its implementation and examples. Search by signature with `crk search "Text -> List(Text)" --library`. Include module prefixes on types when using a qualified import, for example `Dict.Dict(Text, Int)`. A local module or explicit search path wins when it has the same name. Keep a single definition of a module across an import graph. A bundled module imports its own neighbours first.

| Module | What to use it for | Details |
|---|---|---|
| [Text](Text.crk) | Unicode casing, NFC and NFKD, literal replacement, split and join, categories, searching | Scalar offsets start at zero. End offsets are exclusive. Negative slice indices count from the end. Combining sequences and emoji clusters can span multiple scalars. Case mappings are locale independent. `digits` keeps ASCII digits. |
| [List](List.crk) | Indexing, ranges, batches, partitions, scanning, reduction, fallible traversal | `range` excludes the upper bound. `chunks` returns an empty list for nonpositive size. `sequence` preserves the first error. `unique_by` requires Eq and compares against earlier keys. Use Set for ordered keys in large collections. |
| [Maybe](Maybe.crk) | Optional values, lazy fallbacks, combining two inputs, conversion to Result | Supply a zero-argument function for deferred work. Use `default_to` when already holding the fallback. |
| [Result](Result.crk) | Mapping errors, recovery, combining fallible values, separating successes from failures | `partition` preserves input order on each side. For effects, use a block or `attempt` before processing the Result. |
| [Dict](Dict.crk) | Keyed data, grouping, frequency counts, updating or merging | Persistent AVL tree with logarithmic lookup, insertion and removal, constant-time size and ascending iteration. Last binding wins. `update` can remove a key by returning None. `same` compares bindings. |
| [Set](Set.crk) | Membership, union, intersection, difference, subsets | Persistent ordered set. Use `same` to compare contents and `to_list` for ascending values. |
| [Number](Number.crk) | Exact cents, decimal ratios, mean, median, rounding, integer powers, gcd, lcm | Round ties to even. `percent` takes part and total, returning None on a zero total. Parse Float only when binary rounding is appropriate. |
| [Date](Date.crk) | ISO calendar dates, day and month arithmetic, UTC milliseconds | Gregorian years 0001–9999. Strict YYYY-MM-DD. Missing days clamp to month end in month arithmetic. Monday is 1. Time zones and clock reads belong to the host. |
| [Csv](Csv.crk) | Comma-delimited text with quotes, embedded newlines and optional final newline | Parse returns a Result with a zero-based scalar offset on malformed input. A row with no fields encodes as one empty field. Preserve input text verbatim inside quotes. Quoting alone cannot prevent spreadsheet formula evaluation. |
| [Json](Json.crk) | Ordinary JSON with exact numbers and typed field readers | Scalars, arrays and ordered object entries. Explicit errors for syntax, missing data and type mismatches. |
| [Url](Url.crk) | UTF-8 component escaping, paths, ordered query parameters and fragments | `parse_query` consumes a query string, treats plus as space, keeps duplicates and rejects malformed escapes. `path` escapes individual segments. A browser can still normalize dot segments. |

**Keep or discard separators.** `Text.segments("A  B", Text.is_space)` produces `["A", "  ", "B"]`. Concatenating the results always yields the input. Use `Text.tokens` to keep only non-separator runs, or prelude `split` with a literal separator to preserve empty fields. `Text.cut` splits at the first occurrence of a nonempty literal, returning None when absent. `Text.trim` handles Unicode whitespace using the ECMAScript whitespace and line terminator classes. The prelude `trim` handles space, tab, CR and LF. `Text.span` and `List.span` return the longest matching prefix and the remainder. For adjacent groups of any element type use `List.runs_by(xs, key)`. The key needs Eq and is computed once per item.

## Look up a task

Search a local index of names, summaries and types with `crk find`. It recognizes common terms such as “dictionary lookup”, “format money” and “split by whitespace”. A short unqualified name can have multiple results. Compare `crk find trim` and `crk find Text.trim`. The latter selects the bundled Unicode operation. Check for similarly named local modules in the target project.

Each [example](../examples/reference) is a standalone Crk test. Run this in a new directory with the compiler on PATH.

```sh
crk find "round money" --limit 2
crk find Number.to_cents --source > Example.crk
crk verify Example.crk --fresh
```

Use `--json` to retrieve `matches` with name, signature, summary and source. The default page size is five, `--limit` allows 1 to 50 results and `--offset` is zero-based. An empty page is a successful lookup. A missing exact name with `--source` exits with status 1. Results come from local keyword matching with a small set of synonyms and may match only part of the request. Use `crk search` for type-directed matches or `crk context Text.words --library` for the implementation alongside its example.

## Read a JSON API response

Pass the original body to Crk as Text. For a fetch response, use `await response.text()`. A prior JavaScript parse can round a long identifier before Crk sees it. The [order example](../examples/wire/Order.crk) reads a list of typed lines with exact IDs and prices, ignoring unrelated fields. Run its [TypeScript client](../examples/wire/read.mts) on Node.js 24 from the repository root.

```sh
./lang/crk verify lang/examples/wire --all --fresh
./lang/crk build lang/examples/wire
node lang/examples/wire/read.mts
```

The client prints `9007199254740993 12.340000`.

* `Json.parse` returns `Result(Json.Value, Json.Problem)`. Malformed input gives `Invalid(offset, reason)` with a zero-based Unicode scalar offset. Errors in a string or number point to the start of that token. Text must contain valid Unicode scalars. The reader and writer accept up to 256 nested arrays and objects. Both work in memory. Limit large bodies at the host.
* `Json.decode_at(value, [Json.Key("items"), Json.Index(1), Json.Key("id")], Json.as_int)` reads the second item's ID. `Json.get` returns the selected value unchanged. Missing data gives `Missing(path)` and the wrong type gives `Expected(path, description)`. Paths also work with `Json.list_of` and custom readers.
* An explicit null is `Json.Null`. Use `Json.nullable(value, Json.as_text)` to accept null as `Ok(None)`. A missing field is still an error. `Json.field` selects the last duplicate key. `Json.as_object` preserves all entries in input order.
* `Json.Number` carries the original spelling. `as_int` accepts a plain integer, `as_decimal` a plain number with at most six fractional digits and `as_float` a number with a finite binary approximation. Choose Float only when rounding is acceptable. `Json.int` and `Json.decimal` construct numbers. `Json.stringify` validates number spellings, escapes text and writes compact JSON.
* For a round trip of a known transparent Crk type, the prelude's `encode` and `decode` use the [typed representation](../SPEC.md#9-javascript-target). Integers are decimal strings. Convert opaque dictionaries, sets and dates to entries, lists or ISO text before crossing that boundary.

## Check the library

**Verification** runs the ordinary Crk tests and laws of imported modules. In the source repository use `./lang/crk verify lang/stdlib --fresh --all` for the complete library. The release suite also compares supported dates with UTC, stresses collection operations and tests custom ordering through the compiler.
