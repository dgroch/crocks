# Language spec (draft 1)

*A design only: nothing here is implemented. The name is undecided, so `crk` stands in for it.*

A general-purpose, statically typed language that compiles to JavaScript and runs on `crocks`.
LLMs write it, the compiler verifies it, and people read it like math.

> Types say what things **are**. Equations say what they **equal**.
> Signatures say what they **touch**. Laws say what must **stay true**.

Sample programs are in [SAMPLES.md](SAMPLES.md).

## 1. The language

```elixir
type Shape do                          # one of several forms
  Circle(Float)
  Rect(Float, Float)
end

type Item = { name: Text, price: Int } # a record

area : Shape -> Float                  # a signature, then one equation per case
area(Circle(r))  = 3.14159 * r * r
area(Rect(w, h)) = w * h
```

| Write | Meaning |
|---|---|
| `f(x, y)` | A call. Always parentheses, never spacing |
| `x \|> f(y)` | `f(x, y)` |
| `f(1, _)` | A function waiting for the missing argument |
| `x -> x + 1` | An unnamed function |
| `(a, b)`, `[a, b]`, `[first, ..rest]` | Pair, list, list pattern |
| `cart.items`, `{ cart \| items: [] }` | Read a field, copy with a change |
| `match x do pattern -> result end` | Choose by shape |
| `if a then b else c` | Choose by `Bool` |
| `where … end` | Local equations after a definition |
| `=` / `==` | "Is defined as" or "is claimed equal" / compare two values |
| `?name` | A typed hole: the compiler reports the type needed and what fits |

**Rules**

- Every top-level definition has a signature. Types inside it are inferred.
- `match` and equations must cover every case. Unreachable cases are errors.
- There is no `null`, mutation, exception, macro, implicit conversion or shadowing.
- `Int` is exact at any size. `Float` rounds. They never mix silently.
- `a // b` needs a non-zero literal `b`. Otherwise, `div(a, b)` returns a `Maybe`.
- Lowercase names in a type are generic: `first : List(a) -> Maybe(a)`.
  Requirements follow `given`: `join : List(a) -> Maybe(a) given Semigroup(a)`.
- The formatter gives each program exactly one layout.

## 2. Effects and errors

A signature lists the services a function uses and the ways it can fail. **With neither, it is pure.**

```elixir
error CardDeclined

service Payments do
  charge : Int -> Receipt fails CardDeclined
end

checkout : Cart -> Receipt
  needs Payments
  fails CardDeclined
checkout(cart) = do
  amount = total(cart)                 # name a value
  receipt <- Payments.charge(amount)   # run an effect
  receipt
end
```

- `provider name : Service do … end` implements a service. `with Service = name do … end` supplies it.
- `fail E` stops with an error. `attempt do … end` turns failure into an ordinary `Result`.
- `race`, `parallel`, `timeout(t)` and `retry(policy)` each take a `do` block.
  None returns until all the work it started has finished or been cancelled.
- A function that takes a function inherits its effects: `map(xs, f)` needs and fails as `f` does.

## 3. Code is data

Every program is a small tree, and the text and tree convert both ways without loss.

```elixir
derive(Add(a, b)) = Add(derive(a), derive(b))
```
```lisp
(= (derive (Add a b)) (Add (derive a) (derive b)))
```

Tools and LLMs can edit either form. A DSL is a type for its vocabulary plus equations for its meaning.

## 4. Verification

**Goal: the cost of verifying a change depends on the change, not on the size of the codebase.**

The compiler does the cheapest sufficient thing, in this order:

1. **Rule it out.** Missing cases, nulls, undeclared effects and unhandled errors don't compile,
   so they need no tests.
2. **Prove it.** The compiler expands both sides of a `law` using the program's own equations.
   If they become identical, the law holds for all inputs. If the inputs are few, it tries them all.
3. **Remember it.** A pure test always gives the same answer, so it runs once per version of the code
   it reaches. Results are shared between agents, laptops and CI.
4. **Run it quickly.** What's left runs in one warm process across all cores. Test services are in
   memory and time is simulated, so a 30-second timeout takes no real time.

```elixir
law "addition commutes" for x, a, b do
  eval(x, Add(a, b)) = eval(x, Add(b, a))
end

test "a declined card is reported" with Payments = always_declines do
  checkout(sample_cart) fails CardDeclined
end
```

Tests and laws make claims: `a = b`, any `Bool` expression, `x fails E`, or `x succeeds`.
A law can limit its inputs with `when`.

### Why skipping is safe

- Each definition is identified by a hash of its tree, so formatting and comments change nothing.
- A result is keyed by the test, every definition it can reach, the seed, and the compiler and runtime
  versions. If any of them changes, the test runs again.
- Callers are rechecked only when a **signature** changes. Tests rerun when a **body** they reach changes.
- The compiler knows what is pure, because effects are in the signature. A test that reaches a real
  service is an `integration test`: never remembered, and run separately.
- JavaScript is assumed impure. `foreign pure` overrides that and is listed in every report, because
  a wrong claim there could make a remembered result wrong.
- CI trusts only results that CI produced, and reruns a random sample of them. Any mismatch fails the build.

### Reports never overstate

| Verdict | Meaning |
|---|---|
| **Proved** | True for every input on which both sides finish |
| **Sampled (n)** | No counterexample in `n` tries. Evidence, not proof |
| **Passed** | This example works |
| **Failed** | Includes the smallest input found and a replay code |

### When each check runs

| When | What | Target |
|---|---|---|
| Every edit | Types, proofs and affected pure tests | Under 1 second for a typical change |
| Before merge | The same, plus affected integration tests | Minutes, mostly integration tests |
| Continuously | New random inputs for sampled laws, and cache audits | Spare compute, never blocks |

These are targets, not measurements.

### Limits

- Changing a function that everything uses still reruns everything that reaches it.
- Early proofs cover expansion, exact `Int` arithmetic and small finite types. Laws that need induction
  are sampled at first.
- Integration tests stay slow. The language makes fewer of them necessary, not faster.
- Existing JavaScript tests gain nothing until the code they cover moves over.

## 5. JavaScript

- Output is one plain JavaScript file. Exported functions can be called normally.
- `foreign "module" do … end` declares JavaScript functions. They need `Js` and can fail with
  `JsError` or `BadData`.
- Plain data from JavaScript is checked against its type on entry. Functions and opaque objects are trusted.
- Types generate their own JSON, equality, printing and test inputs.

| Language | `crocks` |
|---|---|
| `Maybe`, `Result`, `List`, `(a, b)` | `Maybe`, `Result`, `List`, `Pair` |
| `fails` / `needs` | The error side of `Async` / `ReaderT` |
| `given Semigroup(a)` | The `concat` method |

The compiler reorders arguments, because pipelines put the value first and `crocks` takes it last.
It uses its own equality, because `crocks` treats `0` and `-0` as different.

## 6. Commands

All commands offer `--json`, with the location, expected type and suggested fix for each problem.

| Command | Use |
|---|---|
| `crk verify` | Check everything the current change affects |
| `crk verify --all --fresh` | Ignore remembered results |
| `crk why TEST` | Explain why a test ran or was skipped |
| `crk show NAME` | Signature, docs, callers and the tests that reach it |
| `crk edit` | Replace one expression by its position in the tree |
| `crk format`, `crk build`, `crk run` | Format, compile, run |

## 7. Build order

1. **Core:** types, equations, effect-aware signatures, formatter, tree form, hashing, JS output
2. **Verification:** remembered tests, laws, proofs, JSON reports, then a **benchmark**
3. **Effects:** services, errors, concurrency, simulated time
4. **Real programs:** modules, JavaScript interop, shared result cache
5. **DSL toolkit:** libraries and example DSLs

The benchmark gives the same tasks to the same LLM in this language and in TypeScript, and compares
time from edit to verified, total compute, and bugs that get through. If it isn't clearly better, we
rethink the design before going further.
