# Sample programs

These are fixtures for the [specification](SPEC.md). The [front end](checker/README.md) checks all ten samples. Sample 0 runs through the [compiler](compiler/README.md). The [runner](verify/README.md) verifies the language files in Samples 1, 2, 3, 4, 5, 7, 8 and 9. Each block is a file. Use the module name as its file stem where present. Samples 2, 3 and 6 form one source project. Sample 8 is a project of one module and one page script. All other files stand alone.

Each fixture identifies one expression before any surrounding test supplies or claim handlers. Empty sets are written as `{}`.

## 0. First program to run

Run the [example](examples/first.crk) from the repository root with `./lang/crk run lang/examples/first.crk`. It prints `42`. No imports, test runner or service host are needed.

~~~elixir
double : Int -> Int
double(value) = value + value

main : () -> Int
main() = double(21)
~~~

**Fixture** · `double(21)` has type `Int`, `needs {}` and `fails {}`.

The body of `main` calls double with one Int literal and returns `42`.

## 1. Symbolic algebra

A program in this little language is an Expr. The two interpreters below differentiate it and evaluate it at an integer point.

~~~elixir
type Expr do
  Num(Int)
  Variable
  Add(Expr, Expr)
  Mul(Expr, Expr)
end

derive : Expr -> Expr
derive(Num(_)) = Num(0)
derive(Variable) = Num(1)
derive(Add(a, b)) = Add(derive(a), derive(b))
derive(Mul(a, b)) = Add(Mul(derive(a), b), Mul(a, derive(b)))

eval : (Int, Expr) -> Int
eval(_, Num(n)) = n
eval(point, Variable) = point
eval(point, Add(a, b)) = eval(point, a) + eval(point, b)
eval(point, Mul(a, b)) = eval(point, a) * eval(point, b)

test "evaluate a sum and product" do
  expect eval(3, Add(Mul(Variable, Variable), Num(2))) == 11
end

test "differentiate a square" do
  square = Mul(Variable, Variable)
  expect derive(square) == Add(Mul(Num(1), Variable), Mul(Variable, Num(1)))
  expect eval(4, derive(square)) == 8
end

law "addition commutes" for point: Int, a: Expr, b: Expr do
  expect eval(point, Add(a, b)) == eval(point, Add(b, a))
end
~~~

**Fixture** · `eval(4, derive(square))` has type `Int`, `needs {}` and `fails {}`.

Both functions are pure. The last claim compares two calls with swapped Add children. Expect Sampled. Multiplying instead of adding would still commute, but would give 18 in the first test.

## 2. A shopping cart

Prices are integer minor units. Money and Quantity are distinct types. Construction here permits signed values, so the addition law also covers returns.

~~~elixir
module Shopping export (Money(..), Quantity(..), Item(..), Cart(..), cost, total, sample_cart)

type Money do
  Money(Int)
end

type Quantity do
  Quantity(Int)
end

type Item = { name: Text, price: Money, quantity: Quantity }

type Cart = { items: List(Item) }

cost : Item -> Int
cost({ name: _, price: Money(units), quantity: Quantity(counted) }) = units * counted

total : Cart -> Money
total(cart) = cart.items
  |> map(cost)
  |> sum()
  |> Money()

add_money : (Money, Money) -> Money
add_money(Money(a), Money(b)) = Money(a + b)

sample_cart : Cart
sample_cart = { items: [{ name: "Tea", price: Money(4), quantity: Quantity(3) }] }

test "totals include quantity" do
  expect total(sample_cart) == Money(12)
end

law "joining carts adds their totals" for a: Cart, b: Cart do
  combined = { items: a.items <> b.items }
  expect total(combined) == add_money(total(a), total(b))
end
~~~

**Fixture** · `sum(map(cart.items, cost))` has type `Int`, `needs {}` and `fails {}`.

The fixture shows the first two stages of the pipeline expanded. They select Functor(List) and Foldable(List), and the last stage applies the constructor. The law joins the lists with `<>`, which is `concat` from Semigroup(List(Item)). Expect Passed and Sampled. A change to cost reruns both checks. A comment alone permits reuse.

## 3. Checkout

Run `./lang/crk verify lang/examples/shop/Orders.crk` from the repository root. It loads [Shopping](examples/shop/Shopping.crk) and runs its checks once along with the four [checkout tests](examples/shop/Orders.crk).

A failed payment still leaves evidence of the attempted charge. Inspect the fake's cell inside the test supply.

~~~elixir
module Orders export (Receipt(..), EmptyCart, CardDeclined, PaymentsUnavailable, Payments, checkout)
import Shopping (Cart(..), Money(..), total, sample_cart)

type Receipt = { charge_id: Text }

error EmptyCart

error CardDeclined

error PaymentsUnavailable(Text)

service Payments do
  charge : Money -> Receipt fails CardDeclined, PaymentsUnavailable
end

checkout : Cart -> Receipt needs Payments fails EmptyCart, CardDeclined, PaymentsUnavailable
checkout({ items: [] }) = fail EmptyCart
checkout(cart) = Payments.charge(total(cart))

provider always_declines : Payments do
  state : List(Money) = []
  charge(amount) = do
    state.put(append(state.get(), amount))
    fail CardDeclined
  end
end

test "a declined card is reported" with Payments = always_declines do
  expect checkout(sample_cart) fails CardDeclined
  expect snapshot(Payments) == [Money(12)]
end

test "an empty cart is never charged" with Payments = always_declines do
  expect checkout({ items: [] }) fails EmptyCart
  expect snapshot(Payments) == []
end

test "sequential charges stop at the first decline" with Payments = always_declines do
  expect each([Money(1), Money(2)], amount -> Payments.charge(amount)) fails CardDeclined
  expect snapshot(Payments) == [Money(1)]
end

test "an immediate decline stops queued children" with Payments = always_declines do
  expect concurrent([Money(1), Money(2)], Payments.charge) fails CardDeclined
  expect snapshot(Payments) == [Money(1)]
  expect pending_children() == 0
end
~~~

**Fixture** · `checkout(sample_cart)` has type `Receipt`, `needs {Payments}` and `fails {EmptyCart, CardDeclined, PaymentsUnavailable}`.

The first checkout head matches exactly the empty list. The fallback covers only nonempty carts. Supplying the fake leaves no service needs. `each` and `concurrent` are prelude functions that take a block (§6.1). One test passes a lambda and the other passes the method by name, and both calls count the needs and failures of `charge`. PaymentsUnavailable carries a description for Sample 6. Expect Passed for each isolated test. A charge hidden inside attempt before failing EmptyCart changes the second snapshot and must fail that test.

## 4. Racing two servers

The test observes cancellation in the primary's cleanup. The Clock in the signature pays for the deadline even when neither server needs a timer.

~~~elixir
type Quote do
  Quote(Int)
end

service Quotes do
  primary : Text -> Quote
  replica : Text -> Quote
end

fetch_quote : Text -> Quote needs Quotes, Clock fails Timeout
fetch_quote(symbol) = Clock.timeout(seconds(2)) do
  race do
    Quotes.primary(symbol)
    Quotes.replica(symbol)
  end
end

provider slow_primary : Quotes needs Clock do
  state : Bool = false
  primary(_) = ensure do
    Clock.wait(seconds(30))
    Quote(1)
  cleanup status do
    state.put(status == Cancelled)
  end
  replica(_) = do
    Clock.wait(seconds(1))
    Quote(2)
  end
end

test "the faster server wins and the primary stops" with Quotes = slow_primary do
  expect fetch_quote("ACME") == Quote(2)
  expect Clock.now() == 1000
  expect snapshot(Quotes)
  expect pending_children() == 0
end

provider stubborn_primary : Quotes needs Clock do
  state : Bool = false
  primary(_) = ensure do
    Clock.hold(seconds(30))
    Quote(1)
  cleanup status do
    state.put(status == Cancelled)
  end
  replica(_) = do
    Clock.wait(seconds(1))
    Quote(2)
  end
end

test "a primary that ignores cancellation delays the answer" with Quotes = stubborn_primary do
  expect fetch_quote("ACME") == Quote(2)
  expect Clock.now() == 30000
  expect snapshot(Quotes)
  expect pending_children() == 0
end
~~~

**Fixture** · `fetch_quote("ACME")` has type `Quote`, `needs {Quotes, Clock}` and `fails {Timeout}`.

The timeout owns a race between two calls. The simulated Clock satisfies the remaining need. Expect Passed at one simulated second. Returning the right price while leaving primary alive must fail.

The second provider stands for a real server whose adapter ignores the abort signal. `Clock.hold` cannot be interrupted. The replica still wins at one second and the race is decided then. The deadline at two seconds finds the race only joining its loser, so it changes nothing. The hold ends at thirty seconds, the held cancellation takes effect, cleanup records it and the caller receives `Quote(2)`. Expect Passed at thirty simulated seconds. A runtime that returned at one second would leave the primary running, and one that raised Timeout would discard an answer it already had.

For separate timing fixtures on the first provider, change both waits to one second and expect Quote(1) with a false snapshot, or change only replica to two seconds and keep the original claims. At three seconds for replica expect Timeout, a true snapshot and zero children.

## 5. A discount DSL

Use integer minor units throughout. A negative fixed discount saves nothing. Both applies each rule to the original price, while Best chooses the larger saving.

~~~elixir
type Discount do
  Percent(Int)
  AmountOff(Int)
  Both(Discount, Discount)
  Best(Discount, Discount)
  Over(Int, Discount)
end

saving : (Discount, Int) -> Int
saving(Percent(p), price) = (price * clamp(p, low: 0, high: 100)) // 100
saving(AmountOff(n), price) = clamp(n, low: 0, high: price)
saving(Both(a, b), price) = min(saving(a, price) + saving(b, price), price)
saving(Best(a, b), price) = max(saving(a, price), saving(b, price))
saving(Over(least, discount), price) = if price > least then saving(discount, price) else 0

summer_sale : Discount
summer_sale = Best(Percent(20), Over(100, AmountOff(30)))

test "percentages multiply before floor division" do
  expect saving(Percent(20), 50) == 10
  expect saving(Percent(20), 11) == 2
  expect saving(Percent(200), 1) == 1
end

test "a discount cannot become a surcharge" do
  expect saving(AmountOff(-30), 100) == 0
  expect saving(Percent(-20), 50) == 0
end

test "the threshold is strict and combined savings are capped" do
  expect saving(summer_sale, 100) == 20
  expect saving(summer_sale, 101) == 30
  expect saving(Both(AmountOff(8), AmountOff(5)), 10) == 10
end

law "savings stay within the price" for discount: Discount, price: Int when price >= 0 do
  amount = saving(discount, price)
  expect amount >= 0
  expect amount <= price
end
~~~

**Fixture** · `saving(AmountOff(-30), 100)` has type `Int`, `needs {}` and `fails {}`.

The first right side divides the product by literal 100. All equations are pure. Expect Passed and Sampled, with generated and accepted counts reported separately. Removing the percentage clamp fails the 200% example even if the generator misses it.

## 6. Calling JavaScript

Run `./lang/crk check lang/examples/shop/StripeAdapter.crk` to check all three source modules without contacting Stripe. The [foreign adapter tests](compiler/foreign.test.mjs) exercise this project with a local JavaScript fixture. No live payment is made.

Use a controlled Stripe test account and a host-supplied adapter. This integration fixture requires `./stripe.js` and credentials outside these examples.

~~~elixir
module StripeAdapter export (stripe)
import Shopping (Money(..), sample_cart)
import Orders (Receipt(..), CardDeclined, PaymentsUnavailable, Payments, checkout)

type ChargeResult do
  Charged(Text)
  Declined
end

foreign "./stripe.js" do
  create_charge : Int -> ChargeResult needs Js fails JsError, BadData
end

provider stripe : Payments needs Js do
  charge(Money(amount)) = do
    result = attempt do
      create_charge(amount)
    end
    match result do
      Ok(Charged(id)) -> ({ charge_id: id })
      Ok(Declined) -> fail CardDeclined
      Err(JsError(reason)) -> fail PaymentsUnavailable(reason)
      Err(BadData(reason)) -> fail PaymentsUnavailable(reason)
    end
  end
end

integration test "Stripe accepts a small charge" with Payments = stripe do
  expect checkout(sample_cart) succeeds
end
~~~

**Fixture** · `create_charge(amount)` has type `ChargeResult`, `needs {Js}` and `fails {JsError, BadData}`.

The adapter receives `12n` and an AbortSignal. A Promise resolving to `{tag:"Charged", args:["c1"]}` yields a Receipt with charge_id "c1". A valid Declined gives CardDeclined. A throw or rejection reaches the JsError arm with its message, and a missing charge id reaches the BadData arm with a description of the mismatch. The two arms cover the union `Errors(BadData, JsError)`, so no fallback arm is needed. The provider handles both foreign errors and still needs Js. A misspelt export name in the `foreign` block is a build or startup error and never reaches these arms. Success depends on the external fixture. Never reuse this result.

## 7. First program demonstrating the central algebra · a user-defined Monad

Run the [example](examples/box.crk) from the repository root with `./lang/crk verify lang/examples/box.crk`. This file needs no `main` or imports.

Box holds one value. Supply the operations in the parent interfaces, then declare Monad to request its additional laws. The compiler derives Eq for Box given Eq for its contents.

~~~elixir
type Box(a) do
  Box(a)
end

implement Functor(Box) do
  map(Box(value), transform) = Box(transform(value))
end

implement Apply(Box) do
  ap(Box(transform), Box(value)) = Box(transform(value))
end

implement Applicative(Box) do
  of(value) = Box(value)
end

implement Chain(Box) do
  chain(Box(value), next) = next(value)
end

implement Monad(Box) do
end

increment : Int -> Int
increment(value) = value + 1

twice : Int -> Box(Int)
twice(value) = Box(value * 2)

test "compose through Box" do
  expect map(Box(2), increment) == Box(3)
  expect chain(map(Box(2), increment), twice) == Box(6)
end
~~~

**Fixture** · `chain(map(Box(2), increment), twice)` has type `Box(Int)`, `needs {}` and `fails {}`.

The second claim resolves map and chain at Box with pure Int callbacks. Expect Passed. Verification also schedules Functor identity and composition, Apply composition, Applicative laws, Chain laws and both Monad identities without a written law in this file. For example, the right identity compares `chain(Box(2), of)` with `Box(2)`. Each type variable in these eleven laws is unconstrained and takes Int, and each law has a value or callback over Int, so expect Sampled for all eleven.

The derived implementations bring their own laws: three for `Eq(Box(a))` and the round trip for `Json(Box(a))`, each at Bool, Int and Text. Expect Exhaustive at `Box(Bool)`, which has two values, and Sampled at Int and Text. Removing the example must leave all of these obligations intact.

## 8. First application · a to-do list

Build the [example](examples/todos/) with `./lang/crk build lang/examples/todos/Todos.crk` from the repository root. Serve `lang/examples/todos` over HTTP and open its index page. The database is simulated by a provider, and its contents must survive from one call to the next.

~~~elixir
module Todos export (
  Todo(..),
  TitleEmpty,
  TitleTooLong,
  NotFound,
  Store,
  in_memory,
  add,
  toggle,
  remove,
  list_all,
  status,
  summary
)

type Todo = { id: Int, title: Text, done: Bool }

type Database = { next_id: Int, items: List(Todo) }

error TitleEmpty

error TitleTooLong(Int)

error NotFound(Int)

service Store do
  insert : Text -> Todo
  update : Todo -> Unit fails NotFound
  delete : Int -> Unit fails NotFound
  list : () -> List(Todo)
  law "an inserted item is listed last" for title: Text do
    item = Store.insert(title)
    expect last(Store.list()) == Some(item)
  end
  law "ids are never reused" for a: Text, b: Text do
    earlier = Store.insert(a)
    Store.delete(earlier.id)
    later = Store.insert(b)
    expect earlier.id != later.id
  end
end

require_known : (Database, Int) -> Unit fails NotFound
require_known(db, id) = if any(db.items, item -> item.id == id) then () else fail NotFound(id)

provider in_memory : Store do
  state : Database = { next_id: 1, items: [] }
  insert(title) = do
    db = state.get()
    item = { id: db.next_id, title: title, done: false }
    state.put({ next_id: db.next_id + 1, items: append(db.items, item) })
    item
  end
  update(item) = do
    db = state.get()
    require_known(db, item.id)
    state.put({ db | items: map(db.items, old -> if old.id == item.id then item else old) })
  end
  delete(id) = do
    db = state.get()
    require_known(db, id)
    state.put({ db | items: reject(db.items, old -> old.id == id) })
  end
  list() = state.get().items
end

valid_title : Text -> Text fails TitleEmpty, TitleTooLong
valid_title(title) = do
  clean = trim(title)
  size = text_length(clean)
  if size == 0 then fail TitleEmpty else if size > 40 then fail TitleTooLong(size) else clean
end

add : Text -> Todo needs Store fails TitleEmpty, TitleTooLong
add(title) = Store.insert(valid_title(title))

toggle : Int -> Todo needs Store fails NotFound
toggle(id) = do
  found = find(Store.list(), item -> item.id == id)
  match found do
    Some(item) -> do
      flipped = { item | done: not item.done }
      Store.update(flipped)
      flipped
    end
    None -> fail NotFound(id)
  end
end

remove : Int -> Unit needs Store fails NotFound
remove(id) = Store.delete(id)

list_all : () -> List(Todo) needs Store
list_all() = Store.list()

summary : List(Todo) -> Text
summary(items) = show(count(items, item -> item.done)) <> " of " <> show(length(items)) <> " done"

status : () -> Text needs Store
status() = summary(Store.list())

contract Store with Store = in_memory

test "adding trims the title and numbers items from one" with Store = in_memory do
  expect add("  Buy tea ") == { id: 1, title: "Buy tea", done: false }
  expect add("Post letter") == { id: 2, title: "Post letter", done: false }
  expect status() == "0 of 2 done"
end

test "a bad title is rejected and nothing is stored" with Store = in_memory do
  expect add("   ") fails TitleEmpty
  expect add("This title is far too long to be accepted") fails TitleTooLong(41)
  expect list_all() == []
end

test "toggling flips one item and reports a missing id" with Store = in_memory do
  tea = add("Buy tea")
  _ = add("Post letter")
  expect toggle(tea.id) == { tea | done: true }
  expect status() == "1 of 2 done"
  expect toggle(9) fails NotFound(9)
  expect snapshot(Store).next_id == 3
end

test "concurrent adds get distinct ids in input order" with Store = in_memory do
  added = concurrent(["a", "b", "c"], add)
  expect map(added, item -> item.id) == [1, 2, 3]
end

law "no more items are done than exist" for items: List(Todo) do
  expect count(items, item -> item.done) <= length(items)
end
~~~

**Fixture** · `add("Buy tea")` has type `Todo`, `needs {Store}` and `fails {TitleEmpty, TitleTooLong}`.

`valid_title` runs as the argument of `Store.insert`, so a rejected title never reaches the store. `toggle` fails with NotFound from its own arm and from `Store.update`. `summary` has two empty sets and is pure, although it sits beside effectful code. Expect Passed for the four tests and Sampled for the law and for both contract laws against `in_memory`.

The contract enters the supply afresh for each input, so every case starts with an empty database. A provider that numbered a new item by the length of the list would pass the first contract law and fail the second: after one insert and one delete it would issue id 1 again.

In the last test `concurrent` takes the function `add` as a block. The three children start in input order and none of them waits, so each finishes before the next starts.

**The page**

~~~js
import { start, in_memory, summary } from "./out/Todos.js";

const app = await start({ Store: in_memory });

const tea = await app.add("  Buy tea ");
// { tag: "Ok", args: [{ id: 1n, title: "Buy tea", done: false }] }

await app.add("Post letter");
await app.toggle(1);
const line = await app.status();
// { tag: "Ok", args: ["1 of 2 done"] }

const missing = await app.toggle(9);
// { tag: "Err", args: [{ tag: "NotFound", args: [9n] }] }

const blank = await app.add("   ");
// { tag: "Err", args: [{ tag: "TitleEmpty", args: [] }] }

summary([{ id: 1, title: "Buy tea", done: true }]);
// "1 of 1 done"

document.querySelector("#status").textContent = line.args[0];
await app.stop();
~~~

**Fixture** · the fourth call, `app.status()`, resolves to `Ok("1 of 2 done")`.

That value is the point of the sample. It is right only if the two items added by earlier calls, and the toggle, are still in the provider when `status` runs. `start` evaluates the initial state of `in_memory` once, and every call until `stop` is a child of that one scope (§9.3). A wrapper that entered its own `with` on each call would answer `0 of 0 done`.

The page passes `1` and `9` as JavaScript numbers. Both are safe integers and are accepted for Int, and every Int in a result is a bigint. A declared failure arrives as `Err` in a resolved Promise. `summary` needs no service, so it is exported directly and runs synchronously. After `stop`, a further call rejects with `CrkStopped`.

## 9. Which attempt catches A?

The same error can come from the callee, a wrapper or the original block. Each test changes its origin while keeping the error value identical.

~~~elixir
error A

error B

error Flag(Bool)

probe : (Bool, do () -> Int) -> Result(Int, Errors(A))
probe(local, work) = attempt do
  if local then fail A else work()
end

relay : (Bool, do () -> Int) -> Result(Result(Int, Errors(A)), Errors(A))
relay(local, work) = attempt do
  probe(false, () -> if local then fail A else work())
end

repeat_work : (do () -> Int) -> Int needs Console
repeat_work(work) = retry(attempts(2)) do
  ensure do
    work()
  cleanup status do
    if status == Failed then Console.print("failed") else ()
  end
end

fallback : (do () -> Int) -> Int
fallback(work) = race do
  work()
  7
end

all_fail : (do () -> Int) -> Result(Int, Errors(A))
all_fail(work) = attempt do
  race do
    work()
    fail A
  end
end

choose : (Bool, a, a) -> a
choose(flag, x, y) = if flag then x else y

raise_one : Bool -> Unit fails A, B
raise_one(flag) = do
  problem = choose(flag, A, B)
  fail problem
end

remaining : Errors(Flag, B) -> Unit fails B
remaining(problem) = match problem do
  Flag(true) -> ()
  Flag(false) -> ()
  rest -> fail rest
end

test "three origins of A" do
  expect probe(true, () -> 1) == Err(A)
  expect relay(true, () -> 1) == Err(A)
  expect relay(false, () -> fail A) fails A
  expect relay(false, () -> 1) == Ok(Ok(1))
end

test "cleanup runs before each retry and before propagation" do
  expect repeat_work(() -> fail A) fails A
  expect snapshot(Console) == ["failed", "failed"]
end

test "race preserves the selected outcome" do
  expect fallback(() -> fail A) == 7
  expect all_fail(() -> fail A) fails A
end

test "union bounds and coverage" do
  expect raise_one(true) fails A
  expect raise_one(false) fails B
  expect remaining(Flag(true)) succeeds
  expect remaining(B) fails B
end
~~~

**Fixture** · `relay(false, () -> fail A)` has result type `Result(Result(Int, Errors(A)), Errors(A))`, no service needs and `fails {A}`. The failure skips both handlers. With `relay(true, () -> 1)`, the wrapper raises A. It passes through probe and becomes eligible at relay's attempt. Catching it one call too early would produce `Ok(Err(A))`.

For a forwarding check, replace the body of relay's attempt with `if local then fail A else probe(false, work)`. The last three claims of the first test still hold. Without the local path the attempt must be rejected.

For negative checker cases, make each edit independently.

* Replace the cleanup expression with `_ = work()` followed by `()`. Reject the use of the enclosing block even though work has empty local sets.
* Delete the `Flag(false)` arm. The remaining name still includes Flag, so the failure bound is too small.
* Insert `xs = [A]` and then `_ = append(xs, B)` before the binding of problem. Reject the append itself because xs fixes the element type.
