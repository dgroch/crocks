# Sample programs

*These illustrate [the spec](SPEC.md). There is no compiler yet, so none has been run, and the verdicts
shown are what the design should produce.*

## 1. Symbolic algebra

```elixir
type Expr do
  Num(Int)
  X
  Add(Expr, Expr)
  Mul(Expr, Expr)
end

derive : Expr -> Expr
derive(Num(_))    = Num(0)
derive(X)         = Num(1)
derive(Add(a, b)) = Add(derive(a), derive(b))
derive(Mul(a, b)) = Add(Mul(derive(a), b), Mul(a, derive(b)))

eval : (Int, Expr) -> Int
eval(_, Num(n))    = n
eval(x, X)         = x
eval(x, Add(a, b)) = eval(x, a) + eval(x, b)
eval(x, Mul(a, b)) = eval(x, a) * eval(x, b)

law "addition commutes" for x, a, b do
  eval(x, Add(a, b)) = eval(x, Add(b, a))
end
```

**Proved.** Both sides expand to `eval(x, a) + eval(x, b)`, in either order, and `Int` addition commutes.
No test inputs are needed.

## 2. A shopping cart

```elixir
type Item = { name: Text, price: Int, quantity: Int }
type Cart = { items: List(Item) }

cost : Item -> Int
cost(item) = item.price * item.quantity

total : Cart -> Int
total(cart) =
  cart.items
  |> map(cost)
  |> sum

sample_cart : Cart
sample_cart = { items: [{ name: "Tea", price: 4, quantity: 3 }] }

test "totals include quantity" do
  total(sample_cart) = 12
end

law "joining carts adds their totals" for a, b do
  total({ items: concat(a.items, b.items) }) = total(a) + total(b)
end
```

The test runs once, then again only if `total`, `cost`, `sample_cart` or something they use changes.
The law is **Sampled** at first, because proving it needs induction over lists.

## 3. Checkout

```elixir
type Receipt = { charge_id: Text }

error EmptyCart
error CardDeclined
error PaymentsUnavailable

service Payments do
  charge : Int -> Receipt fails CardDeclined, PaymentsUnavailable
end

checkout : Cart -> Receipt
  needs Payments
  fails EmptyCart, CardDeclined, PaymentsUnavailable
checkout({ items: [] }) = fail EmptyCart
checkout(cart)          = do Payments.charge(total(cart)) end

provider always_declines : Payments do
  charge(_) = fail CardDeclined
end

test "a declined card is reported" with Payments = always_declines do
  checkout(sample_cart) fails CardDeclined
end

test "an empty cart is never charged" with Payments = always_declines do
  checkout({ items: [] }) fails EmptyCart
end
```

Both tests are pure, because the provider is. They need no network or mocks, and they can be remembered.

## 4. Racing two servers

```elixir
type Quote = { price: Int }

error Timeout

service Quotes do
  primary : Text -> Quote
  replica : Text -> Quote
end

fetch_quote : Text -> Quote
  needs Quotes, Clock
  fails Timeout
fetch_quote(symbol) = do
  timeout(seconds(2)) do
    race do
      Quotes.primary(symbol)
      Quotes.replica(symbol)
    end
  end
end

provider slow_primary : Quotes needs Clock do
  primary(_) = do
    wait(seconds(30))
    { price: 1 }
  end
  replica(_) = do
    wait(seconds(1))
    { price: 2 }
  end
end

test "the faster server wins" with Quotes = slow_primary do
  fetch_quote("ACME") = { price: 2 }
end
```

Tests get a simulated `Clock`, so the 1-second wait takes no real time. The slow request is cancelled.

## 5. A discount DSL

```elixir
type Discount do
  Percent(Int)
  AmountOff(Int)
  Both(Discount, Discount)
  Best(Discount, Discount)
  Over(Int, Discount)
end

saving : (Discount, Int) -> Int
saving(Percent(p), price)      = price * clamp(p, 0, 100) // 100
saving(AmountOff(n), price)    = min(n, price)
saving(Both(a, b), price)      = min(saving(a, price) + saving(b, price), price)
saving(Best(a, b), price)      = max(saving(a, price), saving(b, price))
saving(Over(least, d), price)  = if price > least then saving(d, price) else 0

summer_sale : Discount
summer_sale = Best(Percent(20), Over(100, AmountOff(30)))

law "a discount never exceeds the price" for d, price when price >= 0 do
  saving(d, price) <= price
end
```

The type is the vocabulary and the equations are the meaning. Without `clamp`, the law would fail, and the
report would show a small counterexample such as `Percent(200)` at price `1`.

## 6. Calling JavaScript

```elixir
type ChargeResult do
  Charged(Text)
  Declined
end

foreign "./stripe.js" do
  create_charge : Int -> ChargeResult
end

provider stripe : Payments needs Js do
  charge(amount) = do
    result <- attempt do create_charge(amount) end
    match result do
      Ok(Charged(id)) -> { charge_id: id }
      Ok(Declined)    -> fail CardDeclined
      Err(_)          -> fail PaymentsUnavailable
    end
  end
end

integration test "Stripe accepts a small charge" with Payments = stripe do
  checkout(sample_cart) succeeds
end
```

The result is checked against `ChargeResult` on entry, so malformed data becomes an error, not a surprise
later. This test reaches the real service, so it is never remembered and doesn't run on every edit.
