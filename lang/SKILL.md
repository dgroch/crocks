# Writing crk programs · guide 1 for draft 3

Use this guide to read a file, make a small change and design checks for it.
[The specification](SPEC.md) defines the language. [Samples](SAMPLES.md)
gives complete projects with predicted results. Search by the name of a
service, helper or construct. Each fenced example below is a separate source
file. Some use declarations from the samples.

**Available today** — parsing, byte locations, syntax diagnostics and
formatting. The rules about types, execution and verification describe the
design for later steps. A clean format run establishes syntax alone.

## Start with an equation and an observation

~~~elixir
double : Int -> Int
double(value) = value + value

main : () -> Int
main() = double(21)

test "a negative input stays negative" do
  expect double(-2) == -4
end
~~~

Read the first line as a promise. The input is one Int and the result is an
Int. The next line names the input and tells you how to compute the result.
The last expression of `main` is its result. Once execution exists, the
entry point above should print 42. A standalone file is private Main.
A named module must export its entry point, which takes no arguments and
returns something with Show.

Keep each ordinary definition's signature and all its equations together.
Use `=` to define or bind, `==` for an equality expression and `expect` for a
claim. A constant has no parentheses in its head. A zero-argument function
has empty parentheses there and at every call. To pass a function around,
write its name alone. Each call runs when evaluation reaches it.

## Make an edit you can check

1. Identify the changed definition, its callers and its examples. Write
   down the input and result types, services needed and failures allowed.
   Check argument order at the signature. For two inputs of the same type,
   pick distinct values that expose a swap.
2. Choose one ordinary case, one boundary and one forbidden interaction.
   Decide what you would observe if the edit were wrong. Add the most
   discriminating claim before changing the body.
3. From `lang/compiler` run `npm ci` and `npm run build` once. After editing
   a source file, run `node dist/cli.js format path/to/File.crk --json`.
   The installed command is `crk format`. Omit the path to read stdin.
   Plain output is canonical source. Redirect to a separate file for review.
   Redirecting onto the input path can truncate it before the command runs.
4. Check the exit status. On a syntax error, read the first diagnostic,
   its code and suggested repair. The start byte is included and the end
   byte is excluded. Slice the original UTF-8 buffer at those offsets.
   The revision hashes every input byte. Request fresh locations after any
   change, even a comment or line ending. Reparse after the repair.
5. Review the formatted diff, especially step boundaries, fallback heads,
   nested lambdas and the owner of every cleanup. If changing the front end
   or this guide, run `npm test` here. For programs, hand-trace the claims
   below until the checker and runner ship. Record assumptions separately
   from results.

Later, `crk run FILE` will execute the entry point. `crk verify` will run
affected ordinary checks. Use `crk verify --all --fresh` for a clean baseline,
`crk replay TOKEN` to reproduce a generated failure and `crk verify
--integration` for configured external accounts. Only report what actually
ran. Keep a failing case when fixing the program and review surviving
mutations before trusting a general property.

## Choose data that makes mistakes visible

~~~elixir
type Units do
  Units(Int)
end

type Price do
  Price(Int)
end

type Line = { price: Price, units: Units }

subtotal : Line -> Int
subtotal({ price: Price(cents), units: Units(n) }) = cents * n

replace_price : (Line, Price) -> Line
replace_price(line, price) = { line | price: price }

test "an update leaves the original available" do
  original = { price: Price(50), units: Units(3) }
  changed = replace_price(original, Price(40))
  expect subtotal(changed) == 120
  expect original.price == Price(50)
end
~~~

Every record declaration names a distinct type. Give exactly the declared
fields in a literal or pattern. Use `_` for an ignored value. Field order is
free. A literal needs an expected type or a unique visible match. In an
update, start with a name, then a vertical bar and the replacements.
Bind a computed receiver first. Selection uses a dot.

Use a type with several constructors for alternatives. Each constructor
takes its arguments positionally. Write a constructor without data as a bare
uppercase name. Equations and match arms run in source order. The first
matching case wins. Cover every input and leave each later case something
new to match. A literal case over an open domain usually needs a fallback.

~~~elixir
type Access do
  Owner
  Member(Bool)
  Guest
end

can_edit : Access -> Bool
can_edit(Owner) = true
can_edit(Member(enabled)) = enabled
can_edit(Guest) = false

test "membership alone does not grant edits" do
  expect can_edit(Owner)
  expect can_edit(Member(true))
  expect not can_edit(Member(false))
  expect not can_edit(Guest)
end
~~~

Use `Some(value)` or `None` for Maybe. Use `Ok(value)` or `Err(problem)`
for Result, success type first. Matching an Err inspects ordinary data.
Raising a typed failure uses `fail`. Use the unit value `()` when only
completion matters. A pair always holds exactly two components. For three
pieces of related data choose a record or nested pairs.

~~~elixir
first_pair : List(a) -> Maybe((a, a))
first_pair([a, b, .._]) = Some((a, b))
first_pair(_) = None

difference : ((Int, Int)) -> Int
difference((a, b)) = a - b

gap : List(Int) -> Maybe(Int)
gap(values) = match first_pair(values) do
  Some(pair) -> Some(difference(pair))
  None -> None
end
~~~

`difference` takes one pair. Remove one layer of parentheses in its
signature and the function takes two values. A zero-argument arrow starts
with empty parentheses, while `Unit` as the input describes one argument.
Arrows associate to the right. Lowercase type variables stand for any type
of the required kind, with a fresh choice at each use.

A list pattern with two elements matches exactly two unless it has a final
tail. A tail follows a comma and two dots, after at least one element.
A local destructuring binding must always succeed. Use a match for a list
or a constructor that could be absent. In a pattern, bind each name once.
Test equality in the body if two positions need to agree.

## Names, files and visibility

Save this file as `Invoice.crk` beside Sample 2.

~~~elixir
module Invoice export (invoice_total)
import Shopping (Cart, Money, total)

invoice_total : Cart -> Money
invoice_total(cart) = total(cart)

test "the example includes quantity" do
  expect invoice_total(Shopping.sample_cart) == Shopping.Money(12)
end
~~~

* Names start with an ASCII letter and continue with ASCII letters, digits
  or underscores. Use uppercase initials for types, constructors, services,
  interfaces and modules. Use lowercase for values, methods, providers,
  fields, labels and type variables. Case matters, including in filenames.
* The header comes first, then imports. Imports always give qualified
  access to public names. A list adds unqualified access for its entries.
  A type name with `(..)` brings its constructors or record representation.
  A bare type name can hide the representation. An opaque type can only
  export its name. Keep public signatures expressible in public names.
* Look beside the importing file first, then in source directories supplied
  by the future `--path` option in order. Keep imports acyclic. Modules and
  services qualify names in the same way and cannot share a spelling in
  scope. Call a method through its service.
* Avoid shadowing names you introduced, including imported names and local
  binders. Your own definitions take precedence over implicit prelude names.
  Use `Prelude.count` to reach a hidden helper. When two modules offer the
  same name, keep one or both qualified.
* Reserved words are listed in §2.2. They work as record fields, including
  after a selection dot. They remain reserved in argument labels and
  bindings. Adapt a JavaScript field beginning with an underscore at the
  boundary. The single underscore discards a pattern or lambda argument.
  For a missing expression use a named hole such as `?calculate`. It parses
  today and will block execution until filled.

## Calls, grouping and order

~~~elixir
score : (Int, low: Int, high: Int) -> Int
score(n, lower, upper) = clamp(n, low: lower, high: upper)

positive_total : List(Int) -> Int
positive_total(values) = values
  |> filter(x -> x > 0)
  |> map(x -> score(x, low: 1, high: 10))
  |> sum()

test "only positive values contribute" do
  expect positive_total([-4, 0, 2, 12]) == 12
end
~~~

The input to a pipeline is evaluated once and fills the first positional
slot of the next call. Here the filter sees the list first and a predicate
second. Each stage names a function or constructor, optionally qualified,
with parentheses even when empty. Group the complete pipeline to compare,
select from or call its result. Inside an argument list it usually fits
inline. A whole equation or step gets a fresh indented line per stage.

At a direct call, supply the labels declared by the signature in order.
The equation binds by position. Labels disappear when the function becomes
a value. Write a lambda to adapt order or fix one input. A single lambda
parameter can stand alone. For zero or several, use parentheses before the
arrow. A lambda body extends to the enclosing boundary.

Read operators from tightest to loosest.

1. Selections and calls chain from the left, even on a closed block.
2. Prefix minus binds before multiplication, floor division, division and
   remainder. Those four share a level.
3. Addition, subtraction and `<>` share the next level. Group mixed
   arithmetic and concatenation deliberately.
4. Use a single comparison per comparison expression. Combine separate
   comparisons with `and`. Prefix `not` negates a comparison as a whole.
5. `and` binds tighter than `or`. Both short-circuit. Pipeline comes last.

Binary chains associate left where allowed. Prefixes nest from the right.
A lambda, conditional or failure starts a full expression. Parenthesize
one to use it as an operand, receiver, callee or pipeline input. Otherwise
a pipeline after a lambda arrow, a failure or the final branch of an
`if` belongs inside that expression. Each `else` goes with the nearest
unfinished conditional. Only the selected branch runs.

~~~elixir
choose : (Bool, Int -> Int, Int -> Int, Int) -> Int
choose(flag, yes, no, n) = (if flag then yes else no)(n)

in_range : Int -> Bool
in_range(n) = 0 <= n and n < 10

label : Int -> Text
label(n) = "total: " <> show(n)
~~~

## Layout and quick repairs

Write UTF-8. The formatter emits LF, a final newline and two spaces per
level. It counts Unicode scalars up to 100 per line. It first moves
signature clauses together to separate lines, then breaks bracketed lists
from the outside in, then moves `else` and finally `then`. A literal or
operator chain can still exceed 100. Keep explicit grouping where it helps.

* A newline after a complete item ends it. Put an arithmetic operator at
  the end of the previous line to continue. A leading minus starts a fresh
  negative expression. A non-final negative step triggers
  `LEADING_OPERATOR` unless it feeds a pipeline. A leading `|>` continues.
* An opening parenthesis on the next step begins another expression.
  Keep call parentheses attached. Inside brackets, newlines generally
  continue, but an inner block has its own steps. A block starts with `do`
  and closes with `end`. Align the closer with the start of the opening
  line. A conditional has no closer of its own. For `END`, check whether a
  stray closer took the place of the enclosing block's real closer.
* `#` starts a line comment outside Text. `//` performs floor division.
  Use double quotes. For `INTERPOLATION` join pieces with `<>` and convert
  values with `show` as above. Escape a literal hash before an opening
  brace with a backslash. Escapes also cover newline, carriage return,
  tab, double quote, backslash and a scalar in one to six hex digits.

~~~elixir
marker : Text
marker = "\#{raw} \u{1F331}"

net : (Int, Int) -> Int
net(gross, fees) = do
  # Keep the subtraction in the binding.
  amount = gross - fees
  amount
end
~~~

## Find the right operation

Look up full signatures in §5 and interface operations in §4.2. Most
collection helpers put the collection first. Check the exceptions before
rearranging a pipeline. In particular `ap` takes wrapped functions first
and applies each to every value in order.

| Task | Names and traps |
|---|---|
| Search a Foldable | `find` returns the first match as Maybe. `any` and `all` short-circuit. `contains` needs Eq. `count` takes a predicate, `length` does not. |
| Combine | `sum` and `product` consume Int values. `minimum` and `maximum` return Maybe. `join` combines a nonempty input using Semigroup and returns None on empty input. |
| Index a list | `first`, `last` and zero-based `at` return Maybe. `take` and `drop` clamp counts. `zip` stops at the shorter list. |
| Build a list | `prepend` and `append` both take the list first. `flatten` removes one level. `unique` keeps first occurrences. |
| Order a list | `sort` is ascending and stable. `sort_by` takes a key function. `reverse` reverses ties too. |
| Inspect data | `default_to` takes Maybe then a fallback. `is_some` and `is_ok` return Bool. `left` and `right` each take one pair. |
| Work with Text | `trim` removes spaces, tabs and line endings at the edges. `text_length` counts scalars. `split` takes the text and a separator labelled `on`. Empty pieces survive. |

Here the policy for even sizes is to choose the lower middle. Stating it
in the name and testing two distinct middle values prevents an accidental
switch to averaging or rounding up.

~~~elixir
lower_median : List(Int) -> Maybe(Int)
lower_median([]) = None
lower_median(values) = do
  ordered = sort(values)
  index = (length(ordered) - 1) // 2
  at(ordered, index)
end

test "lower median of unsorted values" do
  expect lower_median([]) == None
  expect lower_median([7]) == Some(7)
  expect lower_median([9, 1, 7, 3]) == Some(3)
end

law "reversing input preserves the lower median" for values: List(Int) do
  expect lower_median(reverse(values)) == lower_median(values)
end
~~~

### Numbers and conversions

Int is unbounded. Floor division rounds down, including below zero.
The remainder has the divisor's sign. Both operators require a nonzero
integer literal divisor, optionally negative. For a computed divisor use
`div` or `mod`, which return None at zero. `parse_int` allows an optional
minus and digits. Trim separately when whitespace should be accepted.

Use like types for arithmetic. `/` divides Floats. `to_float` converts
from Int. `floor` returns Maybe because a Float can be nonfinite. Float
equality treats all NaNs as equal and both signed zeros as equal.

Decimal literals end in `d` and have at most six fractional digits.
Multiplication and `decimal_div` round to nearest with ties to even.
Use `to_decimal` for an Int, `decimal_floor` to round down to Int and
`parse_decimal` to read Text. `format_decimal` takes a precision labelled
`places` and clamps it between zero and six.

~~~elixir
test "division and display boundaries" do
  expect -7 // 3 == -3
  expect -7 % 3 == 2
  expect div(7, 0) == None
  expect parse_int(trim(" -3 ")) == Some(-3)
  expect format_decimal(1.245d, places: 2) == "1.24"
end
~~~

### Generalize when the operation stays the same

~~~elixir
increment_all : f(Int) -> f(Int) given Functor(f)
increment_all(items) = map(items, x -> x + 1)

test "map keeps the container" do
  expect increment_all([1, 3]) == [2, 4]
  expect increment_all(Some(4)) == Some(5)
end
~~~

`given` states the evidence a generic definition requires. Map preserves
shape. On Maybe and Result the callback only sees successes. `chain` lets
the callback return the same container and flattens once. `fold` takes
the structure, initial accumulator and a function of accumulator then
element. `traverse` sequences applicative effects in fold order.

A type constructor can leave only its first slot open. For Result fix the
error and leave the success open with `Result(_, e)`. In an implementation
use the interface and target type as the head. Only the owner of the
interface or the outer type may supply it. Each pair has one implementation.
Implement parent interfaces separately. Sample 7 shows all five blocks
for Monad, including the empty final block. A new implementation also
takes on inherited law checks.

## Follow an effect through the program

Start at a call site. Evaluate the callee, then arguments from left to
right, then the call. An earlier failure skips later arguments. Assignment
binds a completed result. A bare call runs too. Inside `do`, bind every
non-final result unless it is Unit. Write an explicit discard when that is
the intent. Finish the block with the expression to return.

Track two sets as you trace. `needs` names services still required and
`fails` names typed errors that may escape. Write signature clauses in
the order `given`, `needs`, `fails`. An expression with both effect sets
empty is pure. Supplying a local service can remove a need. Handling a
failure can remove an error. Neither change implies the other.

~~~elixir
error SoldOut(Int)

service Stock do
  reserve : Int -> Unit fails SoldOut
  release : Int -> Unit
end

provider limited : Stock do
  state : Int = 3
  reserve(n) = do
    available = state.get()
    if n > available then fail SoldOut(n) else state.put(available - n)
  end
  release(n) = state.put(state.get() + n)
end

buy_two : (Int, Int) -> Unit needs Stock fails SoldOut
buy_two(first_count, second_count) = ensure reservation = Stock.reserve(first_count) do
  Stock.reserve(second_count)
cleanup status do
  if status == Completed then () else Stock.release(first_count)
end

test "rollback after the second reservation fails" with Stock = limited do
  expect buy_two(2, 2) fails SoldOut(2)
  expect snapshot(Stock) == 3
end

test "a failed acquisition registers no release" with Stock = limited do
  expect buy_two(4, 1) fails SoldOut(4)
  expect snapshot(Stock) == 3
end

test "both reservations succeed" with Stock = limited do
  expect buy_two(1, 2) succeeds
  expect snapshot(Stock) == 0
end
~~~

This example assumes positive counts. For public quantities add a
validation policy. In the first test the cell goes from three to one,
the second request fails and cleanup restores two. In the next test a
spurious release would increase stock to seven. Both tests would miss
a provider that always failed with the expected argument and never
reserved anything. The success test checks the state change too.

A provider implements every method. One optional state declaration comes
first. Its methods share one cell per entry into the supply. Use only
`state.get()` and `state.put` there. Tests can inspect that provider via
`snapshot` with the literal service name. A new test gets fresh state.
Resolve a supply's bindings together, including provider dependencies.
Avoid cycles, duplicate supplies and shadowing. A method retains its
declared failures even if the supplied fake always succeeds.

### Handling errors and passing work

~~~elixir
error InvalidCount(Text)

read_count : Text -> Int fails InvalidCount
read_count(raw) = match parse_int(raw) do
  Some(n) -> n
  None -> fail InvalidCount(raw)
end

maybe_count : Text -> Maybe(Int)
maybe_count(raw) = do
  result = attempt do
    read_count(raw)
  end
  match result do
    Ok(n) -> Some(n)
    Err(InvalidCount(_)) -> None
  end
end

read_all : List(Text) -> List(Int) fails InvalidCount
read_all(inputs) = each(inputs, read_count)
~~~

`attempt` turns typed success or failure into Result. Its error parameter
is the union of the escaping errors. In a match, a complete case for one
error removes it from the remaining possibilities. A later arm can raise
the others again. See §6.1 for the narrowing example using Sample 3.
Cancellation and defects bypass this handler.

A stored function or ordinary callback must be pure. To pass work that can
fail or needs a service, use a parameter marked `do` in the signature.
Pass a lambda directly, a function or method name, or a block parameter.
The recipient can call or forward the block. It cannot store or return
it. Effects belong to the call site even if the block never runs. An inner
supply in the recipient cannot redirect the block's services, and an inner
attempt cannot inspect a failure raised by the caller's block.

Choose `each` for sequential work that stops at the first failure.
`concurrent` queues children in input order and collects results in that
order. `concurrent_limit` adds a labelled `limit` between the list and
the block. An immediate failure can stop queued children before they
start. Record attempts in a fake when start counts matter.

## Time, retries and ownership

~~~elixir
winner : () -> Int needs Clock fails Timeout
winner() = Clock.timeout(seconds(2)) do
  race do
    do
      Clock.wait(seconds(3))
      10
    end
    do
      Clock.wait(seconds(1))
      20
    end
  end
end

test "the fast answer cancels the other wait" do
  expect winner() == 20
  expect Clock.now() == 1000
  expect pending_children() == 0
end
~~~

* Write one expression per branch, at least two, with a common result
  type. Wrap several steps in an inner block. `race` chooses first success.
  If all fail, report the first branch's error in source order. `parallel`
  collects successes in source order or cancels siblings on first observed
  failure.
* Ordinary tests start simulated time at zero. The oldest ready child runs
  until it waits or finishes. Ordinary wakeups beat deadlines at the same
  instant. Check ties, late successes and complete failure separately.
* Cancellation takes effect at waits. A scope joins children before exit.
  A deadline requests cancellation and can still leave the caller waiting.
  Replace the longer wait with `Clock.hold` and the decided answer stands
  while the join takes three seconds. Sample 4 observes loser cleanup too.
* `ensure` registers cleanup after successful masked acquisition. The
  acquired name is visible in both parts. Align `cleanup` with the line
  containing `ensure`. The status is Completed, Failed, Cancelled or
  Crashed. Cleanup runs once with cancellation masked, handles its own
  typed failures and returns Unit.
* A retry count includes the initial attempt. Each typed failure finishes
  cleanup before another try. A delay adds Clock. Attempts share surrounding
  state. Check for duplicate writes before retrying. Place the deadline
  outside to budget the whole operation or inside to budget each try.

~~~elixir
import Orders (Payments, CardDeclined, PaymentsUnavailable, Receipt)
import Shopping (Money)

charge_again : Money -> Receipt needs Payments, Clock fails CardDeclined, PaymentsUnavailable
charge_again(amount) = retry(attempts(2), delay: seconds(1)) do
  Payments.charge(amount)
end
~~~

This illustrates the duplicate-write hazard. Only use such a policy with
a payment protocol that makes repeated charges safe.

## Verification and the JavaScript boundary

Use at least one top-level `expect` per test or law. A plain claim requires
true. Use `fails` with an error pattern to check a specific failure, or
`succeeds` to require normal completion. Check both outcomes and side
effects. A recording Console exposes printed lines via `snapshot(Console)`.
Service laws run against a named supply through a `contract` declaration.
Each generated input gets a new supply. See Sample 8 for two laws that
observe a store across multiple calls.

Give each law binder a type. Filter inputs with `when` and keep ordinary
laws pure. Pair general invariants with exact examples. A constant answer
would pass the reversal law above. Inspect generated, rejected and accepted
counts. Exhaustive applies to a known finite product, Sampled to tested
inputs. Incomplete means the target was missed. Keep the smallest failing
case and replay token. An unexercised provider gives no evidence about its
contract.

~~~elixir
foreign "./dates.js" do
  parse_date : Text -> Float needs Js fails JsError, BadData
end

integration test "epoch in UTC" do
  expect parse_date("1970-01-01T00:00:00Z") == 0.0
end
~~~

This file requires a real adapter exporting the exact named function.
Resolve relative imports beside the declaring source file. Check package
subpaths and named exports before running. Missing exports are build or
startup defects. A throw or rejection becomes JsError and malformed output
becomes BadData. Both carry Text. The adapter receives an AbortSignal
after the written arguments. Plan for cancellation and await settlement.

A fake date provider can test a caller's policy. **A fake-only test never
exercises JavaScript.** Keep the adapter integration test separate and
record its environment. See Sample 6 for error translation and §9.2 for
boundary representations. In particular, Int results cross as bigint,
and constructors use tag and args. Sample 8 shares provider state across
calls through one application scope. Close that scope after the last call.
All execution examples here remain predictions at this build step.
