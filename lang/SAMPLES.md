# Sample programs

These are fixtures for the [specification](SPEC.md). All results are predictions. No compiler exists yet. Each block is a file. Use the module name as its file stem where present. Samples 2, 3 and 6 form one source project. All other files stand alone.

Each fixture identifies one expression before any surrounding test supplies or claim handlers. Empty sets are written as `{}`.

## 0. First program to run

Save as `first.crk` and use `crk run first.crk` at build step 4, the earliest execution milestone. No imports, test runner or service host are needed.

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
total(cart) = do
  units = cart.items
    |> map(cost)
    |> sum()
  Money(units)
end

add_money : (Money, Money) -> Money
add_money(Money(a), Money(b)) = Money(a + b)

sample_cart : Cart
sample_cart = { items: [{ name: "Tea", price: Money(4), quantity: Quantity(3) }] }

test "totals include quantity" do
  expect total(sample_cart) == Money(12)
end

law "joining carts adds their totals" for a: Cart, b: Cart do
  combined = { items: concat(a.items, b.items) }
  expect total(combined) == add_money(total(a), total(b))
end
~~~

**Fixture** · `sum(map(cart.items, cost))` has type `Int`, `needs {}` and `fails {}`.

The fixture shows the expanded pipeline. It selects Functor(List). The law uses Semigroup(List(Item)). Expect Passed and Sampled. A change to cost reruns both checks. A comment alone permits reuse.

## 3. Checkout

A failed payment still leaves evidence of the attempted charge. Inspect the fake's cell inside the test supply.

~~~elixir
module Orders export (Receipt(..), EmptyCart, CardDeclined, PaymentsUnavailable, Payments, checkout)
import Shopping (Cart(..), Money(..), total, sample_cart)

type Receipt = { charge_id: Text }

error EmptyCart

error CardDeclined

error PaymentsUnavailable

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
  expect concurrent([Money(1), Money(2)], amount -> Payments.charge(amount)) fails CardDeclined
  expect snapshot(Payments) == [Money(1)]
  expect pending_children() == 0
end
~~~

**Fixture** · `checkout(sample_cart)` has type `Receipt`, `needs {Payments}` and `fails {EmptyCart, CardDeclined, PaymentsUnavailable}`.

The first checkout head matches exactly the empty list. The fallback covers only nonempty carts. Supplying the fake leaves no service needs. Expect Passed for each isolated test. A charge hidden inside attempt before failing EmptyCart changes the second snapshot and must fail that test.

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
  expect snapshot(Quotes)
  expect pending_children() == 0
end
~~~

**Fixture** · `fetch_quote("ACME")` has type `Quote`, `needs {Quotes, Clock}` and `fails {Timeout}`.

The timeout owns a race between two calls. The simulated Clock satisfies the remaining need. Expect Passed at one simulated second. Returning the right price while leaving primary alive must fail.

For separate timing fixtures, change both waits to one second and expect Quote(1) with a false snapshot, or change only replica to two seconds and keep the original claims. At three seconds for replica expect Timeout, a true snapshot and zero children.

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
      Err(_) -> fail PaymentsUnavailable
    end
  end
end

integration test "Stripe accepts a small charge" with Payments = stripe do
  expect checkout(sample_cart) succeeds
end
~~~

**Fixture** · `create_charge(amount)` has type `ChargeResult`, `needs {Js}` and `fails {JsError, BadData}`.

The adapter receives `12n`. A Promise resolving to `{tag:"Charged", args:["c1"]}` yields a Receipt with charge_id "c1". A valid Declined gives CardDeclined. Throws, rejections and a missing charge id reach the Err arm. The provider handles both foreign errors and still needs Js. Success depends on the external fixture. Never reuse this result.

## 7. First program demonstrating the central algebra · a user-defined Monad

Save this standalone file as `box.crk` in its own project. Run `crk verify` at build step 5, when the test and law runner arrives. Sample 0 runs one step earlier. This file needs no `main` or imports.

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

The second claim resolves map and chain at Box with pure Int callbacks. Expect Passed. Verification also schedules Functor identity and composition, Apply composition, Applicative laws, Chain laws and both Monad identities without a written law in this file. For example, the right identity compares `chain(Box(2), of)` with `Box(2)`. Expect exhaustive checks for small finite substitutions and sampled evidence for Int and generated callbacks. Removing the example must leave those obligations intact.
