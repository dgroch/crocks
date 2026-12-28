# Language specification · draft 3

This is the design for a public, general-purpose, statically typed language that compiles to JavaScript. The [front end](checker/README.md) parses and formats source and checks source modules. The [compiler](compiler/README.md) emits ES modules and runs Sample 0. The [verification runner](verify/README.md) runs tests and laws across imports, including Samples 3 and 7. The name is open and `crk` stands in for the tool. Start with the [programs](SAMPLES.md) or see the [review decisions](DECISIONS.md). Draft 3 answers the review of draft 2 in [PR 2](https://github.com/dgroch/crocks/pull/2). Section 6 of the decisions covers that review. Section 9 records the subsequent review of blocks and error unions.

For a first program, follow the [versioned guide](SKILL.md). From the repository root, run `node lang/validate.mjs` with Node.js 24 to check the implementation, numbered samples and guide examples. See [decision 20](DECISIONS.md#20-release-check-and-first-use-guide) for coverage.

## 1. Purpose

Folktale showed how to compose a JavaScript application using Fantasy Land interfaces. Here those interfaces belong to the type system. We rank four goals in this order.

1. **Composable.** Write one operation such as `map` for many types. Check the same laws for every implementation.
2. **Readable.** Give people Elixir-style equations tried in order, with a simple tree underneath. The tree keeps the simplicity of a Lisp representation without requiring readers to follow nested parentheses.
3. **Testable.** Isolate pure rules, make interactions visible and check examples alongside general properties.
4. **Learnable by LLMs.** A model with no prior training on the language should discover, write, understand, modify and verify correct programs using only the supplied documentation and tools.

The main empirical question is whether agents introduce fewer defects. Faster verification is a useful consequence. Section 12 describes how to measure both during the build.

## 2. Reading and writing programs

### 2.1 Quick reference

Read equations from top to bottom. The first matching head wins. Use `=` to define a value or bind a result, `==` to compare values and `expect` to make a claim.

* **Call a function.** Write `f(x, y)`. A pipeline inserts its input first, so `x |> f(y)` makes the same call. Keep the parentheses even when the stage has no written arguments, as in `xs |> sum()`.
* **Pass a function.** Write a function's name alone or use a lambda such as `x -> f(x, 2)`. The call inside the lambda runs when someone invokes it. A function that needs a service or can fail may be passed only to a parameter marked `do` (§6.1).
* **Sequence steps.** Use `do … end` for local bindings and calls. Calls run where written, even inside arguments or on the last line. An `if` or `match` runs only the selected branch. An `if` never takes an `end`.
* **Use every result.** A step that is not the last in its block must return Unit or be bound to a name. Write `_ = f(x)` to discard a result on purpose.
* **Leave something out.** In a pattern or a lambda head, `_` discards one value. It cannot stand for an argument in a call. In an expression, `?name` requests help and prevents execution.
* **Name things from other modules.** Use a listed import unqualified or write `Shopping.total(cart)`. Your own names win over prelude names, and `Prelude.count` reaches a hidden one (§3.2).
* **Join text.** `a <> b` is `concat(a, b)` for any Semigroup, and `show(n)` turns a value into Text. Text has no interpolation.

| Type | Values and patterns |
|---|---|
| Unit, Bool | `()`, `true`, `false` |
| Int, Float, Decimal, Text | `-7`, `1.5`, `1.50d`, `"tea"` |
| Maybe(a) | `Some(x)`, `None` |
| Result(a, e) | `Ok(x)`, `Err(e)`, success type first |
| List(a) | `[]`, `[x, y]`, `[x, ..rest]` with a final list tail |
| (a, b) | `(x, y)`, exactly two components |
| Record | `{ price: p }`, read with `item.price`, copy with `{ item \| price: p }` |

Braces always denote data. A match arm returning a record can say `Ok(id) -> ({ charge_id: id })`. Only `#` starts a comment. **`//` is floor division** and `%` is its remainder, including on negative inputs. `Clock.timeout` uses the built-in error `Timeout`. An error can carry data, as in `error NotFound(Int)`.

### 2.2 Tokens and layout

**Names and literals**

Source uses UTF-8 with LF or CRLF line endings. The scanner matches the longest token. It skips spaces, tabs and comments. Outside strings, a comment runs from `#` to the end of the line.

Names start with a lowercase (`n`) or uppercase (`U`) ASCII letter. Subsequent characters can be ASCII letters, digits or underscores. The following words are reserved.

~~~
and attempt attempts cleanup contract do else end ensure error expect
export fail fails false for foreign given if implement import integration
interface law match module needs not opaque or parallel provider race
retry service state succeeds test then true type when with
~~~

A reserved word cannot be a name, with one exception. A record field may be spelled like a reserved word, so that data from JavaScript with a field such as `type` or `state` can be described. The scanner reads a reserved word as a field name directly after the selection dot, and directly before a colon inside braces. Labels, binders and all other names stay restricted.

Built-in names such as `Clock`, `each`, `snapshot` and `of` are ordinary names that the prelude defines (§3.2). Test-only names remain restricted to tests.

A number starts with one or more decimal digits. It may have a decimal point followed by more digits. A final `d` makes either form a Decimal. Otherwise a point indicates Float and its absence indicates Int. The minus sign is a separate token.

Double quotes delimit Text. Write Unicode scalars directly except for controls, double quotes and backslashes. The escapes are `\n`, `\r`, `\t`, `\"`, `\\`, `\#` and `\u{hex}`. The last form encodes one scalar in one to six hexadecimal digits.

Text has no interpolation. An unescaped `#{` inside a literal is a syntax error whose message shows the `<>` and `show` form, because readers of Elixir expect it to insert a value. Write `\#{` for those two characters.

The operator tokens are `|>`, `->`, `==`, `!=`, `<=`, `>=`, `<>`, `<`, `>`, `+`, `-`, `*`, `//`, `/`, `%`, `=`, `..`, `.`, `:`, `,`, `|`, `?` and `_`, plus the brackets. Longest match applies, so `<>` is one token and `a<b` needs no space.

**Where an item ends**

A newline after a complete declaration, step, check or arm ends that item. Blank lines have no effect. A leading `(` or `{` on the next statement starts a new expression. There are no semicolons.

* Continue inside parentheses, brackets and braces. An inner block establishes its own newline context even inside those delimiters.
* Continue when the current item still requires input, for example after `=`, `->`, an infix operator or `then`. Also continue before `|>`, `then`, `else`, `given`, `needs` or `fails`.
* Ignore newlines immediately after block openers and before closers. The closer itself ends the last item. This includes `cleanup` at the end of an `ensure` body.

**Canonical layout**

The formatter uses LF, a final newline and two spaces per indentation level. It emits no tabs or trailing spaces.

* Put one space on each side of infix operators, arrows, signature colons and **every standalone `=`**. Never align columns. Put one space after commas and field or label colons. Braces take one space inside. Attach call parentheses to the callee.
* Break after every `do` and indent its items once. Align `end` with the start of the line that holds the matching `do`, and `cleanup` with `ensure`. Text that follows a closer, such as `)`, `else` or a further argument, stays on the closer's line.
* Put each stage of a pipeline that is a whole step or equation body on a new line one level deeper than the input. A pipeline inside brackets stays on one line.
* Leave one blank line between top-level declarations. Use single line breaks within the header and import group and between a signature and its consecutive equations.
* Preserve explicit grouping and comment attachment. Keep comments on their own line before the following item or after one space at line end. Indent a continuation two extra spaces when a comment interrupts an item.

**Line width**

Apart from the breaks above, an item stays on one line when that line has at most 100 Unicode scalars. Otherwise the formatter applies these steps in order and stops as soon as every line fits.

1. In a signature, move `given`, `needs` and `fails` to one line each, one level deeper. Move all that are present or none.
2. Break the outermost bracketed list on the long line. Put each element on its own line one level deeper and the closing bracket on its own line, aligned with the line that opened the list. A list is always either on one line or one element per line. Repeat on any element line that is still too long.
3. In a conditional, start a new line one level deeper before `else`, and then before `then`.

A line with nothing left to break, such as a long Text literal or a long chain of operators, stays long. The layout of a file therefore depends only on its tokens and comments.

~~~elixir
charge_all : (List(Cart), do Cart -> Receipt) -> List(Text)
charge_all(carts, charge) = each(carts, cart -> do
  receipt = charge(cart)
  receipt.charge_id
end)

label(cart) = if is_empty(cart.items) then do
  "empty"
end else do
  "ready"
end
~~~

The first definition shows a block opened inside an argument list, and the second a conditional whose branches are blocks. Sample 8 begins with an export list that step 2 has broken.

### 2.3 Grammar

In this EBNF, quoted tokens are literal, brackets mean optional, braces repeat, `sep` is the newline boundary above, and `list(X)` means one or more comma-separated X. `lines(X)` means one or more X separated by sep. Allow blank lines at file boundaries. `str` is Text syntax.

~~~text
file      = lines(item)
item      = header | import | data | error | sig | eq | interface | impl
          | service | provider | foreign | test | law | contract
header    = "module" U "export" "(" [list(export)] ")"
export    = n | U ["(..)"]
import    = "import" U ["(" list(n | U ["(..)"]) ")"]
data      = ["opaque"] "type" head ("=" "{" list(field) "}" | "do" lines(ctor) "end")
head      = U ["(" list(n) ")"]
field     = n ":" T
ctor      = U ["(" list(T) ")"]
error     = "error" ctor
Q         = [U "."] U
T         = atomT ["->" T]
atomT     = Q ["(" ("_" | T) ["," list(T)] ")"] | n ["(" list(T) ")"]
          | "(" T ")" | "(" T "," T ")"
          | "(" ")" | "(" T "," T "," list(T) ")"
sig       = n ":" sigT [given] [needs] [fails]
sigT      = T | "(" list(param) ")" "->" T
param     = [n ":"] ["do"] T
given     = "given" list(Q "(" T ")")
needs     = "needs" list(Q)
fails     = "fails" list(Q)
eq        = n ["(" [list(P)] ")"] "=" E
interface = "interface" head [given] "do" lines(sig | law) "end"
impl      = "implement" Q "(" T ")" [given] "do" [lines(eq)] "end"
service   = "service" U "do" lines(sig | law) "end"
provider  = "provider" n ":" Q [needs] "do" [state sep] lines(eq) "end"
state     = "state" ":" T "=" E
foreign   = "foreign" str "do" lines(sig) "end"
test      = ["integration"] "test" str [supply] "do" lines(check) "end"
contract  = ["integration"] "contract" Q supply
law       = "law" str "for" list(field) ["when" E] "do" lines(check) "end"
check     = step | "expect" E ["fails" P | "succeeds"]
supply    = "with" list(Q "=" [U "."] n)
step      = [P "=" | n ":" T "="] E
body      = "do" lines(step) "end"
E         = lambda | "if" E "then" E "else" E | "fail" E | pipeline
lambda    = (lp | "(" [list(lp)] ")") "->" E
lp        = n | "_"
pipeline  = disj { "|>" [U "."] (n | U) args }
disj      = conj { "or" conj }
conj      = neg { "and" neg }
neg       = "not" neg | compare
compare   = sumExpr [("==" | "!=" | "<" | "<=" | ">" | ">=") sumExpr]
sumExpr   = product { ("+" | "-" | "<>") product }
product   = prefix { ("*" | "//" | "/" | "%") prefix }
prefix    = "-" prefix | postfix
postfix   = primary { "." (n | U) | args }
args      = "(" [list(arg)] ")"
arg       = [n ":"] E
primary   = n | U | "state" | "?" n | lit | "(" E ")" | "(" E "," E ")"
          | "[" [list(E) ["," ".." E]] "]"
          | "{" [n "|"] list(n ":" E) "}"
          | "match" E "do" lines(P "->" E) "end"
          | body | "attempt" body | supply body
          | "ensure" [n "=" E] "do" lines(step) "cleanup" n "do" lines(step) "end"
          | ("race" | "parallel") "do" lines(E) "end"
          | "retry" "(" "attempts" "(" digits ")" ["," "delay" ":" E] ")" body
          | "Clock.timeout" "(" E ")" body
lit       = number | str | "true" | "false" | "()"
P         = n | "_" | lit | "-" number | Q ["(" list(P) ")"]
          | "(" P "," P ")" | "[" [list(P) ["," ".." P]] "]"
          | "{" list(n ":" P) "}"
~~~

**Reading the grammar**

`T` stands for a type, `P` for a pattern and `E` for an expression. `Q` is an uppercase name with an optional module qualifier, as in `Shopping.Money`. The token `digits` is an unsigned integer literal. The word `delay` in a retry header is an ordinary name matched by its spelling. Read quoted compounds such as `(..)` as separate tokens. Recognize `Clock.timeout` as a special form before trying an ordinary selection. Nullary constructors omit parentheses. An equation without parameter parentheses defines a constant.

Type arrows associate to the right. The outer arrow of a function signature separates the parameters from the result. A parenthesized comma sequence immediately before that arrow gives the parameter list.

| Signature fragment | Parameters |
|---|---|
| `() -> a` | none |
| `Unit -> a` | one Unit |
| `(a, b) -> c` | two values |
| `((a, b)) -> c` | one pair |
| `(a, low: a, high: a) -> a` | three values, two with labels |
| `(List(a), do a -> b) -> List(b)` | a list and a block (§6.1) |

In types, only parameter lists allow empty groups or groups of three or more types. Only the parameter list of a signature may hold a label or a `do` marker. A parser can read the parenthesized group first and decide which it was when it sees whether `->` follows.

After parsing, require the type following `do` to have an outer arrow after removing redundant grouping. Reject both `do Int` and `do a` even if a caller could instantiate a with a function. Only ordinary function declarations can mark parameters. Block parameter patterns are names or `_`.

**Labels**

A parameter may carry a label, as in `clamp : (a, low: a, high: a) -> a given Ord(a)`. A direct call to a named function must give exactly the declared labels, in declaration order, as in `clamp(n, low: 0, high: 100)`. A parameter without a label takes a positional argument. A pipeline's inserted argument is written without a label.

Labels belong to the definition and not to the function's type. When a function is passed as a value, its parameters are positional. A label may repeat the parameter name used in the equations but need not. Use labels wherever two neighbouring parameters have the same type.

**Binding steps**

A step is a binding when a pattern is followed by `=`, or a name by `:`. Every pattern is also shaped like an expression except for `_`, so a parser can read an expression and reinterpret it when `=` follows. The pattern must be one that cannot fail to match: a name, `_`, a pair, a record, or the constructor of a type that has exactly one constructor, nested freely. `total: Int = sum(prices)` states the type of a name.

**Expression precedence**

| Tightest first | Association |
|---|---|
| field selection and calls | left |
| prefix `-` | right |
| `*`, `//`, `/`, `%` | left |
| `+`, `-`, `<>` | left |
| `==`, `!=`, `<`, `<=`, `>`, `>=` | nonassociative |
| `not` | right |
| `and` | left, short circuit |
| `or` | left, short circuit |
| `\|>` | left |

A lambda, `if` or `fail` starts a full expression. To use one as an operator operand, callee, field receiver or pipeline input, enclose it in parentheses. A lambda head must be followed by `->`.

The body after `->`, the operand of `fail` and the final branch of `if` consume a full expression. They stop at the enclosing separator or delimiter, including an argument comma, a claim suffix or a block boundary. Each `then` and `else` belongs to the nearest unfinished conditional at that nesting level.

| Source | Reading |
|---|---|
| `if a then b else c + 1` | Only the else branch adds one. |
| `if a then if b then c else d else e` | The inner conditional chooses between c and d. |
| `x -> y -> x` | The outer function returns a function that captures x. |
| `-x * y` | Multiply `(-x)` by y. |
| `not a == b` | Negate the comparison, as in Elixir. |
| `"n = " <> show(n + 1)` | Add first, then join. `1 + 2 <> "x"` is a type error. |
| `fail x \|> classify()` | Raise the result of `classify(x)`. |
| `x -> x \|> f() \|> g()` | The body is `g(f(x))`. |
| `(if a then f else g)(x)` | Call the selected function. |

A stage is a call to a named function or a constructor, optionally qualified by a service or a module, as in `units |> Money()`. The inserted argument occupies the first parameter. Evaluate the incoming value once before the written arguments. A stage ends at its closing parenthesis. Group the pipeline to operate on its result, as in `(xs |> first()) == None`.

A block or special form ending in `end` accepts the same suffixes as any other primary. For example, `do item end.price` selects a field and `do f end(x)` calls a function. The checker still requires a suitable result type.

**Required diagnostics**

Two mistakes are common enough that the parser must name them.

* An `end` with no opener. A conditional takes no `end`, and writing one closes the enclosing block early, so the error would otherwise surface lines later. When the token before a failing point is such an `end`, or the indentation of an `end` matches no open block, report that `end` and say that `if … then … else` has none.
* A line that starts with an infix operator after a complete step. Inside a block, `net = gross` followed by a line `- fees` is two steps. The unused-value rule (§6.1) rejects the second, and the message must suggest moving the operator to the end of the previous line.

## 3. Types, names and arithmetic

### 3.1 Checking a definition

Each ordinary top-level function or constant has one signature immediately followed by all its equations. Implementations and providers inherit their method signatures. Signatures allow mutually recursive functions. Constants must have pure initializers, and the checker rejects possible initialization cycles even through calls.

Lowercase type variables in a signature stand for all types of the appropriate kind. Each use gets a fresh instantiation. The checker infers local types by unifying them with their context, subject to the union constraints in §6.1. A local binding keeps one type throughout its scope.

The language has no implicit conversions, mutable bindings, nulls, macros or user exceptions. It has no data subtyping apart from the error unions of §6.1. Conditions and the operators `not`, `and` and `or` require Bool.

**Scopes and shadowing**

A declaration, an import list, a parameter, a pattern, a binding step, a lambda head or a law binder introduces a name. These are the names the author of a file chose, and one may not hide another. A local name may not repeat an enclosing local, a top-level declaration of the same file or an entry in one of its import lists. Sibling scopes are independent, so two equations may both call a parameter `cart`.

Names the author did not choose never cause such an error. A name from the prelude, or a name available only with a module qualifier, gives way to the file's own name of the same spelling (§3.2). A new prelude or library function therefore cannot break an existing program. When a call to a name that hides a prelude function fails to check, the diagnostic must mention the hidden function.

**Records and patterns**

Each record declaration introduces a distinct type. A literal takes its expected type or, without one, the unique visible type with that field set. Literals and patterns must specify every field exactly once. Updates preserve the type and may change any subset of existing fields once each.

Constructor arguments are positional. A pattern binds each fresh name once. A list pattern without a tail matches exactly its written length.

The checker requires equations and match arms to cover every input. It considers constructors, products, empty and nonempty lists, and literal cases. Open domains need a case for the remaining values. A later head can overlap an earlier one, but earlier heads must leave it some inputs to match.

### 3.2 Source modules

A named module occupies one file whose stem is the module name with the same letter case, so `Shopping` lives in `Shopping.crk`. The header comes first, followed by imports. A standalone file without a header forms a private module called Main. Module names are unique within a build.

The compiler looks for an imported module in the directory of the importing file, then in each directory given by `--path`, in order. The CLI then searches the project source directory and manifest `paths` in order, followed by the bundled library. A command on a single source file takes its project paths from the nearest enclosing `crk.json`. It follows the imports of the entry without requiring other project files to check. A dependency is a directory of source files added the same way.

The run command calls a nullary `main` in the selected file. Its result type must have Show (§4.3). A named module must export this entry point.

**Visibility**

Exports are explicit. An import makes every public name of a module available behind its qualifier, as in `Shopping.total(cart)`, the type `Shopping.Money` and the clause `needs Orders.Payments`. An import with a list also brings the listed names into scope unqualified. `import Shopping` alone gives qualified access only. The checker rejects import cycles.

Types, values (including constructors), services and modules have separate namespaces. A module and a service in scope may not share a spelling, because both qualify a name with a dot.

* An export or import entry `U` covers every public item with that spelling: a type, a service, an interface, or an error with its constructor. `T(..)` also exposes or imports a type's constructors or record fields. Bare `T` hides the representation. A constructor with the same spelling as its type occupies the value namespace.
* A service carries its methods and contracts. Call a method as `Service.method`.
* An interface carries its operations and laws. Listing it brings its operations into the value namespace. A method equation implements the existing operation without introducing a new name.
* Public signatures may mention only public types and requirements. Public implementations become available automatically under §4.1.

**Collisions and the prelude**

Two unqualified names with one spelling in one namespace collide when both come from import lists, or one comes from an import list and the other from the file's own declarations. Remove one entry from its list and qualify its uses.

The prelude is a module named Prelude that every file imports implicitly with all its names unqualified. It supplies the built-in types, the interfaces of §4 and the operations of §5. Its names never collide. A declaration, listed import or local with the same spelling takes precedence throughout its scope, and `Prelude.count` reaches the prelude's version.

**Opaque types**

Hidden constructors cannot be used for pattern coverage. An opaque declaration can export only the type name. Tools cannot derive anything from hidden data, so only the defining module can implement the following prelude interfaces for it (§4.3). The compiler derives all but Observe for transparent types.

| Facility | Interface and operations |
|---|---|
| Equality | `Eq` with `equal : (a, a) -> Bool` |
| Printing | `Show` with `show : a -> Text` |
| JSON | `Json` with `encode : a -> Text` and `decode : Text -> Maybe(a)` |
| Valid inputs for laws | `Generate` with `generate : (seed: Int, size: Int) -> a` |
| Comparison in laws without Eq | `Observe` with `same : (a, a, seed: Int, size: Int) -> Bool` |

An implementation for a type with parameters states what it needs of them, as in `implement Generate(Set(a)) given Generate(a), Ord(a)`. A generic generator can therefore build elements. Tools report a missing facility when they need it. Dependencies must supply source.

### 3.3 Numbers

Addition, subtraction, negation and multiplication preserve the operand type. Both operands must have the same numeric type. Use distinct nominal wrappers such as `Money(Int)` for minor units and `Quantity(Int)` for counts. Unwrap them explicitly to multiply. Applications enforce currency and range checks.

**Int** represents unbounded integers using BigInt. The divisor in `a // b` and `a % b` must be a nonzero Int literal with an optional minus sign. Division rounds toward negative infinity, so `-7 // 3 == -3` and `7 // -3 == -3`. The remainder takes the sign of the divisor, so `-7 % 3 == 2` and `a == (a // b) * b + a % b` always holds. For a computed divisor use `div` and `mod`, which round the same way and return None for zero.

**Float** uses IEEE 754 binary64. Literal conversion and each operation round to nearest with ties to even. The compiler cannot reassociate or fuse operations. The operator `/` performs Float division, including infinities and NaN.

Float equality treats the two signed zeros as equal and all NaNs as equal. NaN sorts above positive infinity. Arithmetic preserves zero signs, so replacing a divisor with an equal one can change the result.

**Decimal** uses an unbounded signed integer coefficient with six fractional digits. The compiler pads shorter literals and rejects excess digits. Addition and subtraction operate exactly on coefficients. Multiplication and `decimal_div` round once per operation to the nearest coefficient with ties to even. Zero has one representation. `to_decimal` converts an Int exactly, `decimal_floor` returns the largest Int not above its input, and `parse_decimal` and `format_decimal` convert from and to Text (§5).

Text compares lexicographically by Unicode scalar, with no normalization. Literal patterns use built-in equality.

## 4. Algebra

### 4.1 Selection

A kind describes how many type arguments a type constructor still needs. `Int` has kind Type. `List` and `Maybe` have kind Type → Type. Both can fill the parameter `f` in Functor because each accepts one type argument.

`Result` needs two arguments. Write `Result(_, e)` to fix its error type and leave its success slot open.

**Every type constructor has one position that can be left open: its first parameter.** The marker `_` may appear only there, and only in the type argument of an interface, an `implement` head or a `given` clause. The rule covers declared types, so `type Validation(a, e)` gives `Validation(_, e)`.

An error union is a complete type, with no open position (§6.1). It can fill a type variable but cannot be decomposed to infer f.

Matching `f(a)` against a type `C(t1, t2, …, tn)` therefore has one answer. `f` is `C(_, t2, …, tn)` and `a` is `t1`, and first-order unification is enough. For the prelude's `length : f(a) -> Int given Foldable(f)` applied to a `Result(Int, Text)`, `f` is `Result(_, Text)` and `a` is Int. A type that needs another position open is wrapped in a new type with its parameters reordered. A constructor that still needs two or more arguments cannot be an interface argument in this release, so an interface such as Bifunctor cannot be declared yet.

An interface has one parameter. The checker infers kinds from applications and requires consistent arity. Ordinary functions can quantify over constructors too. Here is the prelude definition of Functor.

~~~elixir
interface Functor(f) do
  map : (f(a), a -> b) -> f(b)
  law "identity" for u: f(a) do
    expect map(u, x -> x) == u
  end
  law "composition" for u: f(a), g: a -> b, h: b -> c do
    expect map(map(u, g), h) == map(u, x -> h(g(x)))
  end
end
~~~

There is **one** `map`. Outside Functor it implicitly requires `given Functor(f)`. Apart from the enclosing interface parameter, type variables belong to the individual method or law. A law may compare values of any type with `==` without adding a constraint to the operation. The runner resolves each comparison for every substitution it checks, using Eq where the compared type has it and Observe or structure otherwise (§4.3, §8.2).

The checker rejects an `implement` declaration when a law of the interface or of a parent could not run: a compared type cannot be compared under §8.2 at some substitution, a binder's type has no Generate, or no type in the suite satisfies the constraints of a variable. The message names the law, the type and the missing interface. A law that cannot run is a compile-time error and never an Incomplete report.

Implementations provide pure equations for every operation. Only an interface with no operations of its own permits an empty implementation body. The checker verifies each parent separately, rejects inheritance cycles and requires every path to select the same inherited implementation.

**Who can implement an interface?**

Either the module defining the interface or the module defining the outer type constructor may declare the implementation. The standard library owns built-in types and interfaces.

For example, the author of `Describe` may implement `Describe(Int)`, `Describe(List(a))` and `Describe(Invoice)` for an imported Invoice. A third module importing both names cannot. Implementations for opaque types still respect §3.2.

The unique key is the resolved interface paired with the resolved outer constructor. For example, `Functor(Result(_, e))` uses the key Functor and Result. Every filled parameter must be a distinct type variable. Constraints cannot distinguish implementations. Specializations and local overrides are forbidden.

When both names are public, the declaring module publishes the implementation automatically. The checker collects these declarations across the entire transitive import graph, including the prelude. Private implementations stay in their defining module.

The checker rejects distinct declarations with the same key anywhere in a program, including derived instances, even when unused. Multiple paths to the same declaration count once. Import order never breaks a tie.

**How a call selects an implementation**

The checker first infers the required types from arguments and the expected result. It then uses a declared `given` constraint or finds the unique available implementation. It recursively resolves any requirements on smaller type arguments. This chain of selections is the evidence for the call.

Generic definitions must state every requirement their parents do not imply. The checker rejects unresolved, cyclic or ambiguous evidence. It records the whole evidence tree as a dependency at each instantiation. Matching a method name alone is insufficient.

For example, `implement Semigroup(Maybe(a)) given Semigroup(a)` combines two Some payloads and treats None as identity. Text and List concatenate left then right and have empty identities. Int has no default Semigroup. Thus two Some Int values cannot be combined. `join([])` without context is ambiguous. With result `Maybe(Text)` it returns None.

### 4.2 Standard interfaces

The table gives signatures in interface scope and mandatory checks. In the equations below, `=` denotes equality in the specification. Check with `expect` in source. Variables range over all well-typed inputs, functions are pure, `id(x) = x` and `compose(g)(h)(x) = g(h(x))` in mathematical shorthand.

| Interface and parents | Operations | Laws |
|---|---|---|
| Eq(a) | `equal : (a, a) -> Bool` | reflexivity, symmetry, transitivity |
| Ord(a) given Eq(a) | `lte : (a, a) -> Bool` | totality, transitivity, mutual lte iff equal |
| Semigroup(a) | `concat : (a, a) -> a` | associativity |
| Monoid(a) given Semigroup(a) | `empty : () -> a` | left and right identity for concat |
| Functor(f) | `map` as above | identity and composition above |
| Apply(f) given Functor(f) | `ap : (f(a -> b), f(a)) -> f(b)` | `ap(ap(map(u, compose), v), w) = ap(u, ap(v, w))` |
| Applicative(f) given Apply(f) | `of : a -> f(a)` | identity, homomorphism, interchange and map agreement below |
| Chain(f) given Apply(f) | `chain : (f(a), a -> f(b)) -> f(b)` | associativity and ap agreement below |
| Monad(f) given Applicative(f), Chain(f) | no additional operations | `chain(of(x), g) = g(x)` and `chain(u, of) = u` |
| Foldable(f) | `fold : (f(a), b, (b, a) -> b) -> b` | the fold law and the content check below |
| Traversable(f) given Functor(f), Foldable(f) | `traverse : (f(a), a -> g(b)) -> g(f(b)) given Applicative(g)` | identity, composition, naturality and order below |

* Applicative checks `ap(of(id), v) = v`, `ap(of(g), of(x)) = of(g(x))`, `ap(u, of(y)) = ap(of(k -> k(y)), u)` and `ap(of(g), v) = map(v, g)`.
* Chain checks `chain(chain(u, g), h) = chain(u, x -> chain(g(x), h))` and `ap(u, v) = chain(u, k -> map(v, k))`.
* Foldable has the Fantasy Land law. Collect elements by folding from `[]` and appending each value. Folding that list with any seed and step must agree with the original fold. Every pure function of `fold`'s type satisfies this law, so it cannot fail by itself.
* The runner therefore adds a **content check** for every transparent Foldable type. It built the input, so it knows the elements: the values at positions of the open parameter, reached through constructors, records, pairs, lists and other transparent types. The collected list must hold exactly those elements, each as often as it occurs. The order is the implementation's choice. Where elements sit behind a function or an opaque type, the report states that content was not checked.

**What passing laws show**

A passing law shows that an implementation is an algebra. It does not show that it is the intended one. A list `ap` that runs value-first, a Text `concat` that puts its second argument first, a reversed `lte` and an `equal` that is always true are all lawful. Examples and the mutation checks of §8.3 must fix the intended behaviour.

Two rules narrow the gap. A hand-written Eq needs at least one passing claim of the form `expect x != y` at its type in the defining module. Without one, verification reports Incomplete for that implementation (§8.1). Functor composition follows from identity for any pure generic `map`, so reports list it without counting it as separate evidence.

**Traversable checks**

After Foldable, check Traversable with these four observations.

1. With the identity wrapper, traversing with a wrapped function and unwrapping the result must give the same answer as map.
2. With composed applicatives G(H(a)), traverse once with `x -> map(g(x), h)`. After unwrapping composition the result must agree with `map(traverse(u, g), v -> traverse(v, h))`. Composition nests `of` and lifts inner `ap` through outer `map` and `ap`.
3. Applying an applicative-preserving transformation to the result must agree with traversing with the transformed callback. Include the transformation from List to Maybe that takes the first element.
4. Pair each value with a log and concatenate logs in function-first order. When each callback logs its argument, the combined log must match the Foldable sequence exactly.

**Equality and ordering**

`==` uses Eq and `!=` negates it. The operator `<=` uses Ord and `>=` reverses the arguments. Strict comparisons exclude equality.

The prelude supplies Eq for primitives, Exit and every error union (§6.1). For transparent sums, records, pairs and lists the compiler derives equality by comparing tags and corresponding components. Every payload needs Eq. A repeated goal along a path of structural derivations reuses the derivation under construction, including when the goal starts at a container such as List(Tree). This exception excludes cycles through explicit implementations. Changing a type argument requires checking the new argument. For recurring growth such as Tree(a) containing Tree(List(a)), establish that the structural rule holds for arbitrary parameters with the requested interface, then discharge the requirements for the new arguments. Functions have no equality. Numbers, Text and Bool have Ord, with false before true.

**Standard implementations**

Maybe, List and Result with a fixed error type implement Functor through Monad, followed by Foldable and Traversable. Monad carries no rules about services, scheduling or errors. A Fantasy Land JavaScript adapter remains a later option.

* `map` preserves shape. None and Err skip the callback. The operation `of` wraps a value in Some, a singleton list or Ok respectively.
* `chain` substitutes successful values and flattens once, preserving list order.
* On lists, `ap` applies each function to every value before moving to the next function. On Result, it returns the first error in function-then-value order.
* `fold` and `traverse` visit successes left to right. Traversal sequences applicative combinations in the same order.

### 4.3 Interfaces for tools

Four more prelude interfaces serve printing, interchange and law checking. Each takes a parameter of kind Type and follows §4.1. The compiler derives Show, Json and Generate for a transparent type when its components have them, as it derives Eq. The prelude implements Eq, Show, Json and Generate for the primitives, Maybe, List, Result, pairs and error unions.

| Interface | Operations | Laws |
|---|---|---|
| Show(a) | `show : a -> Text` | none |
| Json(a) | `encode : a -> Text`, `decode : Text -> Maybe(a)` | `decode(encode(x)) == Some(x)` |
| Generate(a) | `generate : (seed: Int, size: Int) -> a` | none |
| Observe(a) | `same : (a, a, seed: Int, size: Int) -> Bool` | `same(x, x, seed, size)` is true |

* `show` returns the source form of a value where one exists: `42`, `1.5`, `1.5d`, `"tea"` with its quotes and escapes, `Some(3)`, `[1, 2]` and `{ price: 4 }`, in canonical layout on one line. Functions have no Show.
* `encode` and `decode` use the JSON form of §9.2.
* `generate` must be total. A nonnegative `size` bounds the amount of structure. For a function component of a transparent type, the derived generator uses the finite tables of §8.2. An opaque type writes its own generator and may build functions from generated data.
* `same` lets a type without Eq take part in laws. It derives probes from the seed, applies both values to them and compares the results, which must have Eq.

A parser is the usual example of a type that holds a function.

~~~elixir
opaque type Parser(a) do
  Parser(Text -> Maybe((a, Text)))
end

run : (Parser(a), Text) -> Maybe((a, Text))
run(Parser(step), input) = step(input)

implement Observe(Parser(a)) given Eq(a) do
  same(p, q, seed, size) = do
    input: Text = generate(seed: seed, size: size)
    run(p, input) == run(q, input)
  end
end
~~~

Once Parser also has a hand-written Generate, `implement Functor(Parser)` is accepted. Its identity law compares `map(u, x -> x)` with `u` by running both on generated inputs.

## 5. Library reference

The prelude supplies these names alongside the interfaces of §4. Signatures show argument order. The prefix in `Clock.wait` identifies the service at the call site. Inside the service the signature starts with `wait`.

Labels follow §2.3. A parameter marked `do` accepts a block, which may need services and may fail (§6.1). Every other callback is pure.

~~~text
length : f(a) -> Int given Foldable(f)
is_empty : f(a) -> Bool given Foldable(f)
to_list : f(a) -> List(a) given Foldable(f)
find : (f(a), a -> Bool) -> Maybe(a) given Foldable(f)
all : (f(a), a -> Bool) -> Bool given Foldable(f)
any : (f(a), a -> Bool) -> Bool given Foldable(f)
count : (f(a), a -> Bool) -> Int given Foldable(f)
contains : (f(a), a) -> Bool given Foldable(f), Eq(a)
sum : f(Int) -> Int given Foldable(f)
product : f(Int) -> Int given Foldable(f)
minimum : f(a) -> Maybe(a) given Foldable(f), Ord(a)
maximum : f(a) -> Maybe(a) given Foldable(f), Ord(a)
join : f(a) -> Maybe(a) given Foldable(f), Semigroup(a)
first : List(a) -> Maybe(a)
last : List(a) -> Maybe(a)
at : (List(a), Int) -> Maybe(a)
take : (List(a), Int) -> List(a)
drop : (List(a), Int) -> List(a)
reverse : List(a) -> List(a)
prepend : (List(a), a) -> List(a)
append : (List(a), a) -> List(a)
flatten : List(List(a)) -> List(a)
zip : (List(a), List(b)) -> List((a, b))
filter : (List(a), a -> Bool) -> List(a)
reject : (List(a), a -> Bool) -> List(a)
unique : List(a) -> List(a) given Eq(a)
sort : List(a) -> List(a) given Ord(a)
sort_by : (List(a), a -> k) -> List(a) given Ord(k)
each : (List(a), do a -> b) -> List(b)
concurrent : (List(a), do a -> b) -> List(b)
concurrent_limit : (List(a), limit: Int, do a -> b) -> List(b)
min : (a, a) -> a given Ord(a)
max : (a, a) -> a given Ord(a)
clamp : (a, low: a, high: a) -> a given Ord(a)
abs : Int -> Int
div : (Int, Int) -> Maybe(Int)
mod : (Int, Int) -> Maybe(Int)
parse_int : Text -> Maybe(Int)
floor : Float -> Maybe(Int)
to_float : Int -> Float
decimal_div : (Decimal, Decimal) -> Maybe(Decimal)
to_decimal : Int -> Decimal
decimal_floor : Decimal -> Int
parse_decimal : Text -> Maybe(Decimal)
format_decimal : (Decimal, places: Int) -> Text
default_to : (Maybe(a), a) -> a
is_some : Maybe(a) -> Bool
is_ok : Result(a, e) -> Bool
left : ((a, b)) -> a
right : ((a, b)) -> b
text_length : Text -> Int
text_lower : Text -> Text
text_upper : Text -> Text
text_slice : (Text, start: Int, end_at: Int) -> Text
text_join : (List(Text), with_separator: Text) -> Text
text_starts_with : (Text, Text) -> Bool
text_ends_with : (Text, Text) -> Bool
text_index : (Text, Text) -> Maybe(Int)
text_code : Text -> Maybe(Int)
text_scalar : Int -> Maybe(Text)
text_nfc : Text -> Text
text_nfkd : Text -> Text
text_category : Text -> Text
encode_component : Text -> Text
decode_component : Text -> Maybe(Text)
parse_float : Text -> Maybe(Float)
unfold : (s, s -> Maybe((a, s))) -> List(a)
split : (Text, on: Text) -> List(Text)
trim : Text -> Text
seconds : Int -> Duration
milliseconds : Int -> Duration
Clock.wait : Duration -> Unit needs Clock
Clock.hold : Duration -> Unit needs Clock
Clock.now : () -> Int needs Clock
Console.print : Text -> Unit needs Console
~~~

**Collections**

* The first thirteen functions work on any Foldable and visit elements in fold order. On a list, `find`, `all` and `any` stop as soon as the answer is known. On an empty collection `all` returns true, `any` returns false, `sum` returns zero and `product` returns one. `join` folds `concat` from the first element and returns None when there is none.
* Indices start at zero. Missing elements and extrema of empty collections yield None. `take` and `drop` clamp counts between zero and the list length. `zip` stops at the shorter input.
* Operations preserve encounter order unless they explicitly reorder the list. Both sorts are ascending and stable, and `sort_by` compares the keys its callback returns. `unique` keeps the first occurrence, and extrema choose the first equal value.
* `each`, `concurrent` and `concurrent_limit` run a block once per element (§7.2). A limit below one counts as one.

**Other conventions**

* `clamp` computes `min(max(value, low), high)`, so inverted bounds give the upper bound. `floor` returns None for nonfinite inputs. Conversion to Float rounds as in §3.3.
* `parse_int` accepts an optional minus sign followed by decimal digits and nothing else. `parse_decimal` also accepts a point followed by one to six digits. `format_decimal` rounds to the given number of places with ties to even, clamps that number between zero and six and always prints that many fractional digits.
* `default_to` replaces None with its second argument. Text length counts Unicode scalars. `split` removes nonoverlapping separators from left to right and retains empty pieces. An empty separator yields individual scalars. `trim` removes spaces, tabs and line endings from both ends.
* `text_slice` counts scalar positions, with an exclusive end. Negative positions count from the end. Clamp both bounds to the text and return empty text for a reversed interval. `text_index` returns the first position or None, and zero for an empty needle. Prefix and suffix tests are literal. `text_join` inserts a separator between consecutive inputs.
* `text_code` requires a single scalar. `text_scalar` rejects negatives, surrogates and values above U+10FFFF. `text_lower`, `text_upper`, `text_nfc` and `text_nfkd` follow the host ECMAScript Unicode data and use locale-independent case conversion. `text_category` distinguishes upper and lower case letters, other letters, numbers, marks and ECMAScript whitespace with the strings upper, lower, letter, number, mark and space. Other inputs, including multiple scalars, give other.
* `encode_component` percent-encodes UTF-8 bytes outside the RFC 3986 unreserved set using uppercase hexadecimal. `decode_component` replaces valid escapes, preserves literal plus signs and returns None for malformed escapes or invalid UTF-8. `parse_float` accepts a minus sign optionally, decimal digits, an optional point followed by digits and an optional e or E exponent with optional sign and mandatory digits. Reject nonfinite results.
* `unfold` starts from a seed and repeatedly calls the step function. None ends the list. Some((item, next)) appends item in encounter order and continues from next.
* Durations count nonnegative whole milliseconds. `seconds` and `milliseconds` replace negative inputs with zero.

**Built-in services**

Clock and Console are services that the host supplies. A program lists them in `needs` like any other service. Js is the third host service, and only `foreign` declarations introduce it (§9.3).

* `Clock.wait` suspends for a duration and is a cancellation point. `Clock.hold` suspends for the same time but a cancellation request takes effect only when it has elapsed. Fakes use it to stand for foreign work that cannot be interrupted (§7.2).
* `Clock.now` returns whole milliseconds. A real host counts from the Unix epoch. The simulated clock of a test counts from zero.
* `Console.print` writes one line. `crk run` and application hosts supply the real console. An ordinary test supplies a recorder, and `snapshot(Console)` returns the lines printed so far as a `List(Text)`.

**Optional standard modules**

After the normal import search (§3.2), the compiler searches its [standard library](stdlib/README.md). These are ordinary named Crk modules. The module sources define the public signatures, semantics, examples and laws. They share the same visibility and single-definition rules as application modules. No extra unqualified names are opened by installing them.

The optional `Json` module handles ordinary wire JSON with explicit number spellings and structured lookup errors. The prelude `Json(a)` interface still uses the typed representation in §9. These APIs can be used together.

## 6. Effects and services

### 6.1 Evaluation and failure

**A call runs where it is written.** Evaluation starts with the callee and proceeds through the arguments once, left to right. Fields, elements and operands follow source order too. Branches and short-circuit operators skip expressions they do not need.

| Source | What happens |
|---|---|
| `receipt = Payments.charge(amount)` | Charge once and bind the returned receipt. |
| `notify(Payments.charge(amount))` | Charge before calling notify. A failure skips notify. |
| `Clock.wait(seconds(1))` as a step | Wait and discard the result. |
| `Payments.charge(amount)` as the final expression | Charge and return the receipt as the block result. |

An ordinary block must end in an expression. There is no separate `<-` operator.

**Every result is used.** A step that is neither the last in its block nor a binding must have type Unit. Bind the value, or write `_ = expression` to discard it on purpose. The rule rejects a stray operand line (§2.3) and a `validate(order)` whose Result nobody reads. The last step is the value of the block and may have any type.

**Reading an effect signature**

The checker tracks two sets for each expression. `needs` lists the services the caller must supply. `fails` lists the typed errors that can escape. Combine the sets by union across evaluated subexpressions and possible branches, applying handlers within their scopes. A signature gives upper bounds that callers can rely on. An omitted clause means its set is empty.

**For a closed expression, empty sets mean purity.** Within a definition the checker also checks uses of block parameters and provider state. For example, `work()` has empty local sets but can invoke a caller's effects. Those uses are restricted by scope below and in §6.2. The two sets remain the only effect clauses in a signature. A pure expression always gives the same result and may serve as a callback, an algebra operation or a law. It stays pure when it uses these forms internally.

* A `with` that supplies every service its body needs. The provider's cell is created on entry, cannot leave the block and is discarded on exit (§6.2).
* `race`, `parallel`, `concurrent` and `attempt`, once their needs and failures are met inside. A block joins its children before it returns (§7.1). Without Clock, Console or Js there is nothing to wait for except those children, and the three scheduling rules of §7.2 hold on every host, so the outcome is fixed.

**Errors with data**

`error EmptyCart` declares an error without data. `error NotFound(Int)` declares one that carries data and is written like a constructor. Each field must be transparent data with Eq and no functions, so that errors can be compared, printed and passed to JavaScript. The built-in errors are `Timeout`, `JsError(Text)` and `BadData(Text)`.

At any expected result type, `fail NotFound(id)` evaluates its operand and exits immediately, skipping the remaining steps.

**Error unions**

`Errors(A, B)` is the built-in type of the values of the listed errors. Resolve the prelude name as a special form of kind Type. Require one or more concrete error names, optionally qualified. Reject type variables, nested unions, ordinary types and open slots. Deduplicate by declaration and sort by error name, breaking ties by module name. Order and repetition do not affect identity. A union may appear wherever a type may, except as the argument of `implement`. The prelude gives every union Eq, Show, Json and Generate.

* An error value such as `NotFound(3)` belongs to every union that lists `NotFound`. Where the context expects a union, the value is checked against it. With no expected type it has the union of that one error.
* A value of type `Errors(S)` is accepted where `Errors(S′)` is expected when every member of S is in S′. This is the one exception to the rule against subtyping. It applies to the union itself and not inside another type, so a `List(Errors(A))` is not a `List(Errors(A, B))`.
* When the branches of an `if` or `match`, or the elements of a list literal, have different unions and no expected type decides, the result has the union of their members.
* For each arm, take the inputs left by all earlier arms and intersect them with the whole current pattern (§3.1). Reject an empty intersection. At each union binding include a member exactly when some input in that intersection has that member at that position. A wildcard covers the same inputs as a fresh name and binds nothing. Subtract the matched inputs before checking the next arm. Apply the same rule to equations.
* `fail e` adds every member of the type of `e` to the `fails` set.

For `error Flag(Bool)`, matching `Flag(true)` leaves Flag possible. A subsequent `Flag(false)` removes it. Matching `(true, A)` still leaves `(false, A)` possible, so a subsequent `(_, rest)` must retain A in rest. The same calculation under Err gives the type of problem below.

**Inferring a call**

Instantiate the signature once per call. Collect constraints from the expected result and all arguments before selecting evidence (§4.1). Source order decides evaluation, never the solution.

1. Unify ordinary types by equality. When comparing already formed types, all arguments of a surrounding constructor, pair or function must agree exactly. A direct union in a value position need only be a subset of the expected union.
2. For a fresh variable in that direct position, an actual union gives a lower bound. An expected union on a direct result gives an upper bound. Merge bounds when variables unify. Variables quantified by the definition being checked are rigid.
3. Use an equality solution if present. Otherwise use the union of the lower bounds when there are any. With only upper bounds use their intersection if nonempty. Check every bound, reject conflicts and never infer an empty union. Apply the ordinary ambiguity rule to variables still undetermined.
4. Pass known expectations into branches, constructor fields and literal elements before checking them. Defer these checks when another constraint determines the expectation. With no such context synthesize their types using the joins above. A binding already inferred keeps its type. In particular `attempt` fixes its error argument from its body.

For `choose : (Bool, a, a) -> a`, `choose(flag, A, B)` infers `Errors(A, B)` in either argument order. For an existing `xs : List(Errors(A))`, `append(xs, B)` fails because xs fixes a by equality. A fresh `Err(A)` checks against `Result(Int, Errors(A, B))`. A value already typed `Result(Int, Errors(A))` does not. Branches returning two existing Results with different error arguments do not join.

**Handling failure**

`attempt do … end` catches the typed failures that escape its body and preserves service requirements. It returns `Result(a, Errors(S))`, where S is the `fails` set of the body. The checker rejects an `attempt` whose body cannot fail, so an empty union is never written.

~~~elixir
receipt_or_none : Cart -> Receipt needs Payments fails CardDeclined, PaymentsUnavailable
receipt_or_none(cart) = do
  result = attempt do
    checkout(cart)
  end
  match result do
    Ok(receipt) -> receipt
    Err(EmptyCart) -> ({ charge_id: "none" })
    Err(problem) -> fail problem
  end
end
~~~

With Sample 3's `checkout`, `result` has type `Result(Receipt, Errors(CardDeclined, EmptyCart, PaymentsUnavailable))`. After the `EmptyCart` arm, `problem` has type `Errors(CardDeclined, PaymentsUnavailable)`. Raising it again gives exactly the `fails` clause of the signature. Cancellation, defects and execution limits bypass `attempt`.

**Passing work to another function**

**A bare arrow type always means a pure function.** A function that is stored, returned or passed to an ordinary parameter must be pure. Passing `() -> total(cart)` delays the calculation until invocation. Passing `total(cart)` calculates it immediately.

Only a direct call to a resolved declaration uses its `do` markers, including after pipeline expansion. When a function with empty declared sets is used as an ordinary value, drop the markers and labels. Its callbacks must then be pure. For example, `f = each` permits `f(xs, x -> x)` but rejects `f(xs, Payments.charge)`. When a named function itself fills a block position, charge its declared sets to that call and likewise require pure callbacks for its own function arguments.

A function that needs services or can fail can be passed in one way: as a **block**, to a parameter that the callee marks with `do`.

~~~elixir
service Db do
  begin : () -> Unit
  commit : () -> Unit
  rollback : () -> Unit
end

in_transaction : (do () -> a) -> a needs Db
in_transaction(work) = ensure do
  Db.begin()
  work()
cleanup status do
  if status == Completed then Db.commit() else Db.rollback()
end
~~~

A caller writes `in_transaction(() -> Payments.charge(amount))`. That call needs Db and Payments and can fail as `charge` can.

1. **The argument.** A block argument is a lambda written at the call, the name of a function or service method, or one of the caller's own block parameters.
2. **The callee.** A block parameter can be called, and it can be passed on as a block argument. These are its only uses. Reject storage, return, aliases and passing it to an ordinary parameter, including a generic one. Every lambda between the use and the binder must itself be an immediate block argument. Thus returning `() -> sum(each([1], x -> work()))` is illegal even though the inner lambda is a block argument. A block may run in a child of the callee, because children are joined before the callee returns (§7.1).
3. **Counting effects.** The effects of a block are counted where the block is written. The sets of a call are the callee's declared sets plus the sets of every block argument, whether or not the callee runs it. The callee's signature lists only its own services and errors. A call to a block parameter adds nothing to them.
4. **Services stay with the writer.** A block uses the providers in scope where it was written. A `with` inside the callee does not rebind them.
5. **Failures pass through.** A failure raised inside a block belongs to the code that wrote the block. An `attempt` in the callee does not catch it. It leaves the callee as any failure does, so `ensure` runs its cleanup with status Failed and `retry` runs its body again. The callee cannot inspect the error or translate it with a handler. The outcome rules of §7.2 still select which failure, if any, escapes.

**Which attempt catches a failure**

Give each dynamic call receiving blocks a distinct boundary. A new lambda or named block captures the writer's provider bindings and the boundary of this call. Forwarding an existing block preserves both. A wrapper lambda is a new block, even when it calls an older one.

* Inside an invocation, ordinary handlers work as usual. When an unmarked failure leaves the invocation, mark it with the captured boundary. A failure already passing through keeps its original mark.
* Unwind in execution order. While marked, skip intervening `attempt` handlers. Clear the mark as the failure exits the designated call, before the caller handles it. A failure escaping another block after that can acquire a new mark. Never put a mark on the error data itself.
* A callee's own failure, including one while evaluating arguments to a block invocation, follows ordinary handling. Statically, `attempt` uses only its body's local `fails`. An attempt around just `work()` is rejected when work is a block parameter.

For example, in `attempt do if local then fail A else work() end` the local A becomes `Err(A)`. The same A escaping work passes through. Both paths have the same error tag. The boundary determines eligibility even in recursive calls to the same declaration.

A block cannot outlive the call it was passed to. It therefore cannot outlive a provider or a cell that it uses, which is the property that stored effectful functions would need set tracking to protect.

Interface operations and service methods take no block parameters. `map` keeps its pure callback, and the laws of §4 are unaffected. When an effectful function appears in a pure position, the diagnostic names the parameter and shows the two usual rewrites: `each` for a traversal, and a `match` on the result of a direct call.

Swift's non-escaping closure parameters and Effekt's block parameters work this way, and in Effekt a block's effects likewise belong to the code that wrote it. A later release may give arrow types their own service and failure sets, for functions that are stored or returned. Such a closure would evaluate only its captures when created and resolve services when invoked. Because a bare arrow already means pure, that change breaks no program.

### 6.2 Providers

A method call adds its service and declared failures. A provider implements every method, lists its direct service dependencies and may expose no extra failures. Its methods cannot call their own service.

Resolve all bindings in a `with` together, regardless of textual order.

1. Replace each supplied service with its provider's requirements. Repeat until only unsupplied services remain. These become the outward needs.
2. Check even unused bindings. Reject duplicate or shadowing supplies, dependency cycles and missing services at a closed entry point.
3. Keep the method's declared failures. Supplying a service cannot remove them, just as catching errors cannot supply a service.

The following examples use the providers in Samples 3, 4 and 6.

| Expression | Remaining needs | Possible escaping errors |
|---|---|---|
| checkout with always_declines | none | EmptyCart, CardDeclined, PaymentsUnavailable |
| checkout with stripe | Js | same three |
| Quotes.primary with slow_primary | Clock | none |
| fetch_quote with slow_primary | Clock | Timeout |

The stripe method catches JsError and BadData and raises PaymentsUnavailable. The fake can fail with fewer errors than promised, but callers still use the full declared set.

**State and observation**

Provider names belong to the value namespace for imports and exports. They can appear in expressions only as supply bindings.

A provider may declare one `state : T = initial` before its equations. Every entry into `with` evaluates the closed pure initializer once per binding. Children share that instance until cleanup finishes, when the runtime discards the cell. An application scope is one such entry that lasts from `start` to `stop` (§9.3), which is how a program keeps state between calls from JavaScript.

Only the provider's methods can use `state`, and only in two calls. `state.get()` returns the current T. `state.put(value)` replaces it and returns Unit. Each operation is atomic. Other tasks cannot interleave between waits, but a read followed by a wait and a write is not atomic. Every lambda enclosing a use of `state` inside the method must itself be an immediate block argument (§6.1). A returned lambda cannot hide a state read inside a traversal callback.

In a test, `snapshot(S)` takes a literal service name and reads the state value of its directly supplied stateful provider. It never returns the cell. Ordinary programs cannot use this observation.

### 6.3 Service contracts

An ordinary law uses typed binders. A service law is an effectful contract test using its qualified methods. For example, put this law inside a Store service with methods `put : (Text, Int) -> Unit` and `get : Text -> Maybe(Int)`.

~~~elixir
law "writes preserve other keys" for k: Text, j: Text, a: Int, b: Int when k != j and a != b do
  Store.put(k, a)
  Store.put(j, b)
  expect Store.get(k) == Some(a)
  expect Store.get(j) == Some(b)
end
~~~

**Running a contract**

A `contract` item runs the laws of one service against one supply. Its header is that of a test.

~~~elixir
contract Store with Store = in_memory
~~~

The runner enters the `with` afresh for every generated input. Each case therefore starts from the provider's initial state and ends with its cleanup. "Start the Store empty" needs no extra syntax: `in_memory` declares its `state` with an empty initial value.

A contract whose supply reaches a real service must be marked `integration`, as in `integration contract Payments with Payments = stripe`. It runs only under `crk verify --integration`, against whatever account or database the host configured for integration tests.

A provider of a service with laws that no contract names is reported as **not covered**. That is a warning and does not block verification. A provider that keeps only the last write must fail the first claim above. Test promised failure behaviour and concurrent access separately. Passing contracts cannot establish provider equivalence or justify rewriting a program.

## 7. Time and child lifetimes

### 7.1 Ownership and cleanup

Each block owns its children. Before returning, it waits for all descendants to stop, removes timers and waits for cleanup. On abnormal exit it cancels outstanding children and joins them before propagating the outcome. Tasks cannot detach.

**Cancellation** takes effect only at a wait. This includes waiting on a timer, a foreign call or child completion. A request reaches a task already waiting immediately. The scheduler removes cancelled timers immediately and drops work still queued to start. A request that arrives during a masked section is held and takes effect at the next wait the task reaches, if it reaches one. A request that arrives during `Clock.hold` takes effect when the hold has elapsed.

Busy synchronous code cannot be interrupted. A scope can therefore exceed its deadline or never return.

**Cleanup** uses `ensure do … cleanup status do … end`. The runtime registers cleanup before the first body step. Once children have stopped, it runs each registered cleanup once, from the innermost scope outwards.

The status has built-in type Exit. It is `Completed` on success, `Failed` on typed failure, `Cancelled` on cancellation and `Crashed` on a defect. Cleanup sees outer bindings, must handle its own typed errors and returns Unit.

In cleanup reject any invocation or forwarding of a block parameter bound outside that cleanup, even inside a nested block argument or an `attempt`. Check references to the enclosing binders, since empty local failure sets alone cannot prove this safe (§6.1). Cleanup may pass a fresh block whose effects it accounts for normally. For instance, it can handle the declared failures of a traversal with a locally written callback.

The runtime masks cancellation during cleanup, joins any children created there and preserves the original outcome, including any failure boundary.

**Acquiring a resource**

`ensure name = acquire do … cleanup status do … end` evaluates the acquiring expression first and binds its result for both the body and the cleanup. The example assumes a Files service with `open`, `count_lines` and `close`.

~~~elixir
count_lines : Text -> Int needs Files fails FileMissing
count_lines(path) = ensure file = Files.open(path) do
  Files.count_lines(file)
cleanup status do
  Files.close(file)
end
~~~

* The acquiring expression runs with cancellation masked. A request that arrives meanwhile is held.
* If acquisition fails, the failure propagates. Neither the body nor the cleanup runs, because there is nothing to release.
* If it succeeds, the runtime registers the cleanup in the same step. A held request then takes effect at once: the body is skipped and the cleanup runs with status Cancelled.

This is the bracket of Haskell and the `acquireRelease` of Effect. Without it, a handle that a foreign call delivers after cancellation would be dropped without release (§9.3). Keep acquisition short, since a deadline cannot interrupt it.

**Defects**

A defect is a failure outside the typed channel: an exceeded frame budget (§9.1), a host that breaks a calling convention, or an internal runtime error. A defect cancels the whole operation in which it arose, from the root of that operation: a test, a run of `main`, or one call through an application scope (§9.3). Registered cleanups still run, with `Crashed` in the scopes the defect passes through and `Cancelled` elsewhere. A defect inside one cleanup does not stop the others. The host then receives the first defect. Verification reports Crashed, or Incomplete for an exceeded budget. A hard crash such as process exit or memory exhaustion offers no cleanup guarantee.

For a stock release test, reserve stock and enter `ensure` without an intervening wait. Cancel during a wait inside the body. Have cleanup release stock unless the status is Completed. Check that the caller sees the restored snapshot as soon as the scope exits.

### 7.2 Scheduling

Ordinary tests start with a fresh simulated Clock at zero. Integration and application hosts supply a real Clock when required.

**The scheduler**

These three rules are the scheduler of the language on every host, and the runtime implements them itself (§9.1). Under the simulated Clock they make a test deterministic. On a real host only timer expiry and the settlement of foreign calls arrive from outside.

1. Queue children in source or input order. Run the oldest ready task until it waits or completes. Ready continuations join the back of the queue.
2. Report completion to the owning operation immediately. Select winners and request cancellation before starting another queued child.
3. When idle, advance to the earliest timer. Fire one timer and drain runnable work before firing the next. At equal instants ordinary wakes precede deadlines. Within each class use registration order.

Even a zero wait suspends. Pure steps consume no simulated time. Real clocks use monotonic deadlines with the same ordering for simultaneous queued timers. External arrival order is uncontrolled.

**Branches and traversal**

Both `race` and `parallel` require at least two branch expressions of one result type, one per logical line. Use a nested `do` block for multiple steps in one branch.

| Form | On success | On typed failure |
|---|---|---|
| `race` | Return the first success after cancelling and joining the losers. | Keep other branches running. If all fail, propagate the error of the first branch in source order. |
| `parallel` | Return a list in source order. | Cancel and join siblings on the first observed failure, then propagate it. |
| `each(xs, x -> work(x))` | Run one body at a time in input order and collect the results. | Stop at the first failure and propagate it. |
| `concurrent(xs, x -> work(x))` | Queue one child per element and collect results in input order. | Follow the parallel rule. |

`each`, `concurrent` and `concurrent_limit` are prelude functions with a block parameter (§5, §6.1). They return `[]` for empty input, and a call includes the needs and failures of its block. `concurrent_limit` keeps at most `limit` children alive and starts the next element in input order when one finishes.

Treat marked and ordinary failures alike for scheduling. Carry the entire selected failure, including its boundary, through child completion, joins, timeout and retry. A race success discards earlier failures. An all-failed race keeps the first source branch's failure. Retry discards earlier failures and preserves the last on exhaustion. A handler outside the operation checks eligibility only after selection.

Once a `race` has its winner, or another form has the failure it will propagate, the outcome of the form is decided. Joining the cancelled siblings is then masked in the same way as cleanup.

In Sample 3 a synchronous first decline starts only one charge in either form. If it waits before declining, concurrent siblings can start. The runtime must cancel and join them. Check both start counts and final cleanup.

**Deadlines and retries**

`Clock.timeout(t) do … end` adds Clock and built-in Timeout. The runtime evaluates the duration once, registers the deadline and starts a child. At expiry the runtime requests cancellation of the child and joins it. If the child ends cancelled, the form raises Timeout. If the child completes or fails anyway, because its outcome was already decided, that outcome stands. Early completion removes the unused deadline.

Two equal sleeps within the deadline in Sample 4 favour primary. A replica finishing at exactly two seconds beats expiry if primary is slower. If both sleep longer, the deadline cancels both.

**What a deadline bounds.** Cancellation is a request. A task at `Clock.wait` stops at once. Foreign work stops when its adapter honours the abort signal (§9.3). Work that ignores the signal, which `Clock.hold` models in tests, runs to its end while its owner waits. A deadline therefore bounds when work is abandoned. It bounds when the caller resumes only if everything under it cooperates.

Sample 4 shows both cases. With a primary that waits, the caller has `Quote(2)` after one second. With a primary that holds for thirty seconds, the replica still wins at one second, the deadline at two seconds changes nothing because the race is decided, and the caller has `Quote(2)` after thirty seconds. Nothing is left running, and the wait is the price.

`retry(attempts(3)) do … end` requires a positive integer literal that includes the first try. After each typed failure and cleanup, the next attempt starts the body afresh without delay. `retry(attempts(3), delay: seconds(1)) do … end` waits that long before each further attempt and adds Clock to the needs. Attempts share surrounding state. Repeating external effects can duplicate writes.

Retry returns the first success or propagates the last failure. It never retries cancellation or defects. A timeout outside retry budgets all attempts together. A timeout inside gives each attempt its own budget.

**Observing shutdown**

A defect aborts the whole operation even if another child succeeds. The test-only function `pending_children : () -> Int` counts live descendants of the test root, excluding the observer. Count a queued child once and any orphaned timer or queued continuation once. §7.1 guarantees that every child is joined, so a count above zero can only mean a fault in the runtime. The claim in Samples 3 and 4 is a self-test of the runtime and says nothing further about the program.

The runner also checks for leaks at exit. Reports must identify any additional schedules explored individually. They provide sampled evidence.

## 8. Verification

### 8.1 Claims and outcomes

Every test or law must contain at least one top-level `expect`. Steps and claims run in order.

* `expect p` requires a Bool result of true.
* `expect call fails P` requires a typed failure that matches the error pattern P, such as `CardDeclined`, `NotFound(7)` or `NotFound(_)`. The checker rejects an error the call cannot raise.
* `expect call succeeds` requires normal return.

Both suffixes observe all typed failures of the expression. A false claim or unexpected typed failure fails the case immediately.

Ordinary laws and filters are pure. Service contracts follow §6.3. Test headers supply providers around the whole body. Only integration tests can use real dependencies, and they run separately.

| Report | Meaning |
|---|---|
| Passed | All claims of this example completed successfully |
| Exhaustive | Completed every member of a known finite input product, with every accepted case passing |
| Sampled | Met the requested accepted count without finding a failure |
| Failed | A concrete counterexample, including failing claim and observed outcome |
| Incomplete | Empty accepted domain, insufficient accepted cases, interrupted check, resource limit, or a hand-written Eq with no inequality claim (§4.2) |
| Not covered | A provider that no contract names, or Foldable content that could not be checked. A warning that does not block |
| Crashed | Runtime or host defect, including unexpected stack overflow |
| Timed out | Verification watchdog expired |

Static errors block execution. A language-level Timeout is a typed error that can be asserted. A watchdog timeout never satisfies a claim. Report counts even on early exit. Incomplete checks, crashes and watchdog timeouts block verification and cannot become passes.

The checker enforces type, pattern coverage and effect discipline for checked code. It gives no guarantee of termination, bounded resources, correct business rules, honest external behaviour or sandboxing. The host must isolate untrusted programs.

### 8.2 Checking laws

**Which laws run?**

Verification automatically schedules all attached and inherited laws for **every** implementation, including built-ins and derived instances. This happens even when no user test calls the implementation. Identical inherited checks with the same evidence run once.

Missing methods or constraints are static errors, and so is a law that could not run (§4.1). A failed check prevents a clean verification report. The runner's own test suite establishes the built-in Eq implementations, including unequal pairs. A hand-written Eq follows §4.2.

**Choosing inputs**

Instantiate generic law variables from a published finite suite. A type variable without a constraint takes Int alone. A generic function cannot treat one unconstrained type differently from another, so further choices would repeat one test. A constrained variable takes each of Bool, Int and Text that satisfies its constraints, plus the concrete instantiations the target uses when they can be generated. Use Maybe and List for auxiliary applicatives.

Record substitutions and required evidence. Never silently omit an obligation. When no type in the suite satisfies the constraints of a variable, the declaration is rejected under §4.1 until an implementation for a suite type exists.

**Comparing in a law.** `==` and `!=` in a law use the first of three rules that applies to the compared type at the substitution.

1. The type has Eq. Use it.
2. The type has Observe. Call `same` with 20 seeds derived from the seed of the case, at the size of the case. The two values count as equal when every call agrees. A failure reports the seed and size that told them apart.
3. The type is a Maybe, List, Result, pair, record or other transparent type. Compare constructors, then apply these rules to the corresponding parts.

A function type, or an opaque type with neither interface, cannot be compared, and §4.1 rejects the implementation.

Generate pure total callbacks as finite input/output tables with a default, using Eq on keys. For callbacks taking callbacks, use a fixed finite set of generated probes and key by the tuple of observed outputs. Compare only observable data, applying function results to generated arguments where a law specifies pointwise checks. Never infer equality of functions.

For a known finite input product of at most 256 tuples, enumerate every tuple. This includes products built from Unit, Bool and finite sums such as errors without data. A binder of function type is never part of a finite product, so a law with a callback reports Sampled. Otherwise sample. The default target per substitution is 1,000 accepted tuples within 10,000 draws.

A `when` filter runs before the claims. Report generated, rejected and accepted counts separately. A rejected tuple never counts as a success.

Generate primitives with boundary cases, lists by length and recursive sums with a decreasing node budget and terminating base constructors. Report types without finite inhabitants or valid generators. For opaque data use the Generate implementation of the type. Include the generator version, size policy, seed, substitution, schedule and budgets in the report.

**Shrinking and replay**

After a failure, try subtrees, shorter lists and numbers nearer zero in deterministic order. Keep only accepted inputs that fail the same claim. Stop at a local minimum or after the shrink budget runs out. The default is 500 trials.

Report the original input, the smallest found and the shrink path. A replay token identifies the check, configuration, seed and case index. Replay regenerates the input and follows the recorded path under identical versions or reports a mismatch. Preserve failing inputs for regression. Sampling establishes only the observations made.

### 8.3 Strength and future proofs

For each changed definition try type-correct operator substitutions, same-type argument swaps and constant results. Rerun affected claims fresh against each mutant with the same inputs in isolation. Report killed, surviving, uncovered and inconclusive mutants, including which claims still passed. Do not execute mutations against real services.

A survivor invites review, since equivalent mutations exist. Reversing inputs cannot distinguish a median that always gives None. Include concrete nonempty answers. Samples 1, 3, 4 and 5 give further controls.

There is no prover in the first release. A future **Proved when evaluation finishes** verdict would express partial correctness only. Restrict rewrites to deterministic pure terms and independently established rules. Derive disjoint cases by excluding every earlier pattern.

For `classify([]) = 0` followed by `classify(xs) = 1`, a symbolic list requires a split or Unknown. Never collapse repeated charges, trust sampled laws, or infer termination from `loop(x) == loop(x)`.

Exact Int addition commutativity would be a separate trusted rule in Sample 1. Bound expansion and case splits, return Unknown on exhaustion and keep testing. Induction can wait for a later release. Measure time and defects actually saved over enumeration and sampling.

## 9. JavaScript target

### 9.1 Execution

The compiler emits ES modules with TypeScript declarations. The generated code uses plain tagged objects, immutable records and arrays with a small runtime of our own. It has no crocks dependency. Internally, array views with offsets give constant-time list tails. At the boundary the runtime materializes arrays.

**Output**

`crk build` writes one `Name.js` and one `Name.d.ts` for each module, plus `crk_runtime.js` with its declarations, into the directory `out` beside the sources or the one named by `--out`. A file without a header keeps its stem. Generated modules import one another and the runtime by relative path only, so the directory loads in a browser as ES modules without a bundler. A relative foreign path is rewritten to reach the original JavaScript file from the output directory. A bare package specifier is emitted unchanged, so a browser needs an import map or a bundler for it.

**Scheduler**

The runtime contains its own scheduler: the queue, the three rules and the timer order of §7.2, with cancellation only at waits and no interleaving between waits. It does not hand scheduling to a general effects library, because such a library may preempt a busy task or interrupt one that never waits, and provider state relies on neither happening. A library may be used internally only where these rules are preserved. The runtime's tests must show that two busy tasks do not interleave and that a busy task is not interrupted.

**Call depth**

Every call in tail position reuses the frame of its caller, whether it calls the same function, another function or a block parameter. Frame reuse must preserve live block captures and failure boundaries (§6.1). Library folds compile to loops. Other calls use explicit continuation frames kept on the heap. Structural operations such as equality and decoding run iteratively.

Each task has a budget of active language frames. The default is 1,000,000. The option `--max-frames` and the `start` options (§9.3) change it. Count entry as one, check before pushing a frame and pop it on return. A tail call or loop iteration reuses a frame. A child inherits its parent's logical depth. Optimizations must preserve this accounting.

Exceeding the budget stops the operation as a defect does (§7.1), independently of native stack size or warm-up. Cleanups run and the host receives a frame-budget error. Verification reports Incomplete with the budget shown, since a larger budget might pass. Before release, test cold and warm workers, deep data, long chains and cancellation.

### 9.2 Data boundary

The following representations are type-directed in both directions. Emit corresponding readonly TypeScript types.

| Language | JavaScript |
|---|---|
| Unit, Bool, Text | null, boolean, string of valid Unicode scalars |
| Int | bigint. On input a number is also accepted when it is a safe integer. Output is always bigint |
| Duration | nonnegative milliseconds as bigint. A nonnegative safe integer number is also accepted on input |
| Float | number, including nonfinite values |
| Decimal | object with sole field `units` holding the bigint coefficient |
| List, pair | dense array, dense array of length two |
| record | plain object with exactly its declared fields |
| constructor or error | plain object with string `tag` equal to the constructor name and dense array `args` in declaration order, even when empty |

For errors, derive the tag from the declared union at the boundary. If distinct members share a short name, qualify each colliding tag with its defining module, as in `Stock.Missing` and `Orders.Missing`. All other tags stay short. Apply the rule recursively to JavaScript, TypeScript and JSON in both directions, using the full declared failure set for wrapper errors. Reject a short tag when qualification is required. Internally retain declaration identity through widening and narrowing so a later encoding can use its own target union.

For example, `Charged("c1")` is `{tag:"Charged", args:["c1"]}` and Declined is `{tag:"Declined", args:[]}`. Never accept a tag alone. Check arity, every nested field and element, exact own data properties, ordinary object or null prototypes for records and tags, and ordinary arrays without holes or extra keys. Reject cycles, accessors, symbols, unexpected nulls and unsupported shapes.

Copy into owned immutable storage as validated, retaining no foreign references. Export fresh copies too.

Alongside each generated type codec, the same-name JavaScript object supplies `from` for validated copies and `tryFrom` for a Result with a Text diagnostic. A sum type includes a method per constructor and a `match` method requiring every handler. A declared error supplies `create` for its single-error representation. These helpers construct and consume ordinary boundary values. TypeScript exposes the value and the type under one import.

Reject functions, opaque values and unconstrained polymorphic data across this boundary. A JavaScript timestamp that is a safe integer decodes as Int. Any other number needs Float.

Generate JSON codecs, printers and inputs only for supported transparent data. JSON follows this table except bigint positions use canonical base-ten strings (no plus, leading zeros or negative zero), and special Float values use strings `"NaN"`, `"+Infinity"`, `"-Infinity"`, `"-0"`. Reject malformed input.

Round-trip Int 9007199254740993 as `9007199254740993n` in JS and `"9007199254740993"` in JSON. Test mutation of an imported nested record after return.

### 9.3 Calls in both directions

**Importing JavaScript**

A `foreign` block names a JavaScript module or a host callback group and declares the functions available to the surrounding source file. Each declaration must end in `needs Js fails JsError, BadData`. There is no purity override.

* A name of the form `host:shop` selects an application-supplied callback group. The group starts with an ASCII letter followed by letters, digits or underscores. Each group and method pair must be unique in one import graph. The compiler checks the declarations and emits TypeScript contracts without resolving a path.
* A path beginning with `./` or `../` resolves relative to the declaring source file, even when generated JavaScript lives elsewhere. Sample 6 uses `"./stripe.js"`.
* A bare npm package name such as `"date-tools"` or `"@shop/dates"` selects the installed package entry point. A suffix such as `"@shop/dates/parse"` requests a package subpath. Use Node's ES module import resolution from the declaring file, respecting the package's export map and import conditions. The project installs dependencies separately. The runtime never downloads them.

For example, suppose an installed package provides a named function that parses text into milliseconds as a JavaScript number.

~~~elixir
foreign "@shop/dates/parse" do
  parseDate : Text -> Float needs Js fails JsError, BadData
end
~~~

**Checking and calling an import**

For file and package imports, a misspelt export is a build mistake. Checks therefore run before any call.

1. **At build.** When the build can read the module, resolve it and check that every declared name is a callable named export. A failure is a build error naming the module and the export.
2. **At startup.** A host that supplies Js loads every foreign module the program can reach before it runs any language code, and repeats the check. A failure is a startup defect naming the module and the export. `start` rejects and `crk run` exits with a failure status. There is no fallback to a property of the default export.
3. **At each call.** Invoke the function afresh on every call, including retries, with the positional arguments followed by one final argument, an `AbortSignal`. A synchronous throw raises `JsError` carrying the message of the thrown Error, or the thrown value converted to text. Await any returned Promise to settlement. Rejection raises `JsError` in the same way.
4. Decode the settled value under §9.2. A malformed result or an exception during data inspection raises `BadData` carrying a description of the first mismatch. Internal runtime defects remain crashes.

For a host group, the first two steps are replaced by binding checks. An application can supply a complete `options.host` object at startup. Validate each declared group and callback and reject unknown keys, accessors, missing entries and non-callables. Without this option the application starts without host callbacks. `app.withHost(partial)` snapshots just the supplied overrides on top of the startup bindings and returns a view of the call methods. Check each supplied binding immediately. Any call that reaches an unbound callback fails as a configuration defect before invoking JavaScript. Steps 3 and 4 apply unchanged. File and package imports cannot be rebound through this API.

The callbacks of a call are inherited by its children, forwarded blocks and providers. Concurrent calls can choose separate views while sharing provider state. Stopping the application stops all its views. Host functions and host exceptions are never accessible as Crk data. A host using the runtime's optional `unwrap` helper may recover the original exception when the exact JsError reaches the application boundary. A reconstructed error with identical text cannot retrieve it.

Handling either typed error leaves the Js requirement in place. Section 11.2 excludes checks that can reach these imports from reuse.

Expect to write a small adapter module for most packages. Several widely used ones, such as lodash, ms and dayjs, offer only a default export, and few functions return exactly the shapes of §9.2.

**Cancellation**

Foreign waits are cancellation points. On cancellation the runtime aborts the signal it passed, keeps observing the Promise until it settles, discards the outcome and then completes the cancellation. An adapter that hands the signal on, for example to `fetch`, settles promptly. One that ignores it delays its owner until the work ends (§7.2), and a Promise that never settles blocks shutdown.

A value that arrives after cancellation is discarded. Acquire anything that must be released through the acquiring form of `ensure`, which masks cancellation until the cleanup is registered (§7.1). The host must ensure settlement includes all associated work. Detached external work and rollback of remote changes are beyond the language guarantee.

**Calling language functions from JavaScript**

The compiler generates JavaScript wrappers for exported monomorphic functions over supported data. Other exports remain available to language clients. Block parameters are functions and never cross this boundary. The form of a wrapper follows from the two sets in the signature. Encode failures using §9.2 even when only one member of the declared set occurs at run time.

| Signature | Wrapper |
|---|---|
| no `needs`, no `fails` | Synchronous. Returns a copied value |
| no `needs`, some `fails` | Synchronous. Returns a tagged Result, with a declared failure as `Err` |
| some `needs` | Reached through an application scope. Returns a Promise of a tagged Result |

Invalid arguments throw TypeError from a synchronous wrapper and reject the Promise of an asynchronous one. `crk run` supplies the real Clock, Console and Js to `main` when its signature needs them.

**Application scope**

A function that needs services is called through an application scope. The scope supplies the services once and keeps provider state between calls, which a `with` inside each exported function could not do. A module with at least one wrapper that needs a service also exports `start`.

~~~js
import { start, in_memory } from "./Todos.js";

const app = await start({ Store: in_memory });
const added = await app.add("Buy tea");   // { tag: "Ok", args: [ ... ] }
await app.stop();
~~~

1. **Supply.** `start(supply, options)` takes exactly one entry for each service the application needs. Those are the services in the `needs` of the wrapped functions, then those in the `needs` of each provider supplied, until nothing new is added. An entry is a provider exported by a language module, or one of the host services `real_clock`, `real_console` and `real_js` exported by `crk_runtime.js`. For example, `checkout` in Sample 3 needs Payments and the `stripe` provider in Sample 6 needs Js, so the `start` of `Orders.js` takes `{ Payments: stripe, Js: real_js }`.
2. **Starting.** `start` checks the supply as a `with` does (§6.2) and is stricter in one way. A `with` accepts a binding that its body does not use. `start` rejects an entry that the application does not need, because at run time it looks the same as a misspelt one. The Promise rejects with a TypeError naming every service that is missing, not needed or part of a cycle. Otherwise `start` loads the foreign modules, evaluates each provider's initial state once and resolves to the application object.
3. **Calls.** The object has a `stop` and one wrapper per exported function that needs a service. Functions that need none are exported directly from the module. Each call runs as a child task of the scope and returns a Promise of a tagged Result. A declared failure becomes `Err` holding the error's tagged object. Cancellation and defects reject the Promise with the host error kinds `CrkCancelled` and `CrkDefect`.
4. **Sharing.** Calls in flight are siblings under one scope, so §6.2 and §7 apply unchanged. They share provider state, do not interleave between waits, and each owns its own children. A defect ends only the call it arose in.
5. **Stopping.** `stop()` requests cancellation of the calls in flight, joins them, runs cleanup, discards the cells and resolves. A call made afterwards rejects with `CrkStopped`.
6. **Options.** `options.maxFrames` sets the frame budget of §9.1.

The generated TypeScript declarations describe these calling conventions, including the shape of the supply, so a TypeScript host sees a missing service at compile time. A bigint cannot pass through `JSON.stringify`. For each exported type with Json, the generated module exports an encoder and a decoder named after it, such as `encodeTodo` and `decodeTodo`.

**Generated names**

`start`, `stop`, `withHost` and the names of encoders and decoders exist only in the JavaScript output. Language code cannot refer to them. None of them may clash with a value that the module exports itself, which can be a function, a constant or a provider.

* When a module has a generated `start`, it cannot also export a value named `start` or `stop`.
* When a module has a generated encoder and decoder for a type, it cannot also export a value with either of those names, such as `encodeTodo`.

The checker rejects the module. The message names the export to rename and says what generated the other name. A service method may have any of these names, because a method is not exported on its own.

## 10. Trees and edits

Tools use two versioned algebraic data types. Programs cannot inspect or transform their own source through these interfaces.

**Lossless source tree**

A source tree consists of `Node(production, ordered children, byte span)` and `Token(kind, original bytes, byte span)`. Spans are half-open offsets in the original UTF-8 revision. Leaves include punctuation, comments, whitespace, line endings and end-of-file.

Incomplete edits have error nodes. Concatenating the leaves of `parse(bytes)` must reproduce the exact bytes even when checking fails.

**Normalized semantic tree**

The root is `Module(name, exports, imports, declarations)`. The table gives every variant with its fields in order. A `ref` is the module-qualified key of a declaration (§11.1). A `slot` numbers a local binder in lexical introduction order within one equation, test or law. Every expression node also stores its inferred type, `needs` and `fails`. A separate map retains locations and original spellings.

| Part | Variants and fields |
|---|---|
| Declarations | `Data(name, parameters, opaque, shape)`, `Error(name, types)`, `Definition(name, signature, equations)`, `Interface(name, parameter, parents, operations, laws)`, `Implementation(interface ref, target type, constraints, equations)`, `Service(name, methods, laws)`, `Provider(name, service ref, needs, state, methods)`, `Foreign(path, signatures)`, `Test(name, integration, supply, checks)`, `Law(name, binders, filter, checks)`, `Contract(service ref, integration, supply)` |
| Data shapes | `RecordShape(fields)` with `Field(name, type)`, `SumShape(constructors)` with `Constructor(name, types)`, `State(type, initial)` |
| Signatures | `Signature(parameters, result, given, needs, fails)` with `Parameter(label, block, type)` |
| Types | `Named(ref, arguments)`, `Open(ref, remaining arguments)`, `Variable(slot)`, `Applied(slot, arguments)`, `Function(parameters, result)`, `PairType(first, second)`, `UnitType`, `Errors(refs in sorted order)` |
| Equation | `Equation(patterns, body)` |
| Patterns | `Bind(slot)`, `Wild`, `LiteralPattern(value)`, `ConstructorPattern(ref, patterns)`, `RecordPattern(ref, patterns in field order)`, `PairPattern(first, second)`, `ListPattern(prefix, optional tail)` |
| References | `Local(slot)`, `Global(ref)`, `Hole(name, expected type, scope)` |
| Values and operations | `Literal(value)`, `Call(callee, arguments, evidence)`, `Lambda(slots, body)`, `Select(record, field)`, `Record(ref, values in field order)`, `Update(record, fields)`, `Pair(first, second)`, `List(elements, optional tail)`, `Unary(operator, operand)`, `Binary(operator, left, right, evidence)` |
| Control flow | `If(condition, then, else)`, `Match(subject, arms)` with `Arm(pattern, body)`, `Block(steps)`, `Fail(error)`, `Attempt(body)`, `Supply(bindings, body)`, `Ensure(optional acquire, body, status slot, cleanup)`, `Race(branches)`, `Parallel(branches)`, `Timeout(duration, body)`, `Retry(attempts, optional delay, body)` |
| Steps | `BindStep(pattern, optional type, expression)`, `Evaluate(expression)`, `Claim(expression, expectation)` with expectation `IsTrue`, `Fails(pattern)` or `Succeeds` |

Expressions include references, values, operations and control flow. State and test intrinsics appear as calls to resolved built-ins. A block argument is an ordinary `Lambda` or reference in an argument position that the direct callee's signature marks. A local block parameter reference forwards the existing block. Other block arguments create a fresh capture (§6.1). Recover these distinctions from resolved binders and signatures. Dynamic boundary identities never enter the tree. Holes support queries but have no executable identity.

Normalization resolves names, so qualifiers and import lists leave no trace beyond the `ref`. It numbers binders, decodes literals, expands pipelines into calls, puts labelled arguments in parameter order and sorts union members. It drops trivia and redundant grouping while preserving evaluation order. An operator that resolves through an interface, such as `==` or `<>`, records its evidence as a call does.

**Encoding.** The canonical encoding that §11.1 hashes writes the version, then each node as its variant name followed by its fields in the order above. Every field and list is length-delimited. A `ref` is written as the declaration key inside a recursive group and as the dependency digest outside it.

**Printing.** Printing a checked tree gives canonical source. It reuses the spelling recorded for each local binder and substitutes a fresh name only where the recorded one would capture or shadow. Public names stay unchanged. Reparsing in the same environment must give the same normalized tree.

**Round trip and editing**

For the same preceding `double : Int -> Int`, the lines `double(x)=x+x` and `double(x) = x + x # duplicated` round-trip separately through Source including the second line's comment. Both give `Equation([Bind(0)], Binary(+, Local(0), Local(0), none))` with Int operands. Printing that equation gives `double(x) = x + x`, which resolves back to the same node.

Structural replacement addresses the **source tree**, because only that tree keeps comments, grouping and pipelines. A request gives the expected source revision (the digest of the entire original byte sequence), a node path in the source tree and the replacement. Compare and apply atomically, reject stale revisions even on trivia changes, then parse and check again. The semantic tree is read-only output for queries, search and hashing. Text editing is available first.

## 11. Reuse and tools

### 11.1 Two identities

Resolve names before hashing. Use versioned, length-delimited canonical tree encodings, stable module-qualified declaration keys and ordered references.

For recursive groups, hash the whole strongly connected component in key order with internal references by index and external references by dependency digest. Recompute resolution when imports, exports or candidate sets change. Never rely on written names alone.

**Interface identity determines what to recheck.** Include each type's whole declaration, parameters, fields, constructors and visibility. A function contributes resolved parameter and result types, labels, block markers, `given`, `needs` and `fails`. Nothing else about a function is visible to its callers.

Include service methods, provider requirements, interface parents, available evidence and generated signatures. Recheck a changed definition and dependants whose used interfaces or resolution changed. Adding a constructor rechecks all matches even when written signatures stay the same.

**Execution identity determines what to rerun.** Include the normalized body, interface identity and all possible transitive dependencies. Follow every branch and possible dynamic target, even on paths the last run skipped.

* Track constructors, selected implementations, nested evidence, generated operations and runtime primitives.
* Track constants, closures, captures, callbacks, providers bound by `with`, initial state and cleanup.
* Track contracts and their supplies, laws, Generate and Observe implementations and shrinkers.

A private pricing change reruns tests that can reach it without forcing callers through type checking. Comments change neither identity.

### 11.2 Eligibility and audits

Reuse only completed positive local results for closed checks with fully known dependencies. Language callbacks and fresh local state qualify. Tracked language providers or the deterministic simulated Clock must meet every need inside the check.

Any possible path to foreign code prevents reuse. Even complete file hashes miss changes to the environment, locale or clock. Real services, integration tests and untracked opaque behaviour also prevent reuse. Rerun whenever identity is uncertain. Never store crashes, watchdog timeouts, resource exhaustion or incomplete work.

**Cache key**

The key includes the entire execution identity of the check and its verification plan.

| Category | Inputs |
|---|---|
| Build and host | Compiler, flags, target, runtime and library builds, Node, engine and Unicode versions, platform |
| Execution | Input data and supplies, scheduler policy and schedule, recursion, memory, step and time budgets |
| Law checking | Seeds, generator and shrinker revisions, accepted target, generation and shrink limits, enumeration cutoff |

A reused report gives the original evidence and its provenance. It says nothing about resources available today.

**Local selection**

During editing, a local command may explicitly select only the checks affected since a successful local selection. Type-check the current project, resolve the complete plan and apply the execution identity and eligibility rules above. Keep original job indices and seeds. For a fully checked project entry, an exact match on all resolved file paths and bytes, compiler, runtime, host and verification settings permits loading a complete eligible plan by identity. A plan with warnings is incomplete for this purpose. A selected job always executes afresh. Report the skipped identities separately. No previous verdict counts toward a pass or supplies a witness. A successful empty change set only means that nothing was selected. It supplies no new verification evidence. CI, explicit fresh verification, replay, integration and mutation must never skip checks via this mechanism.

**Audits**

Start with isolated local caches and fresh CI runs. During validation compare every proposed hit with independent fresh execution. Vary bindings, implementations, engine, scheduler and budgets. Any mismatch fails the build, quarantines the cache and requires fresh verification.

Later shared CI results require authenticated trusted producers, identical complete keys, isolation from untrusted builds and continuing random fresh audits. The same blocking mismatch rule applies. Source-free dependencies would need a verifiable link between the interface, executable and transitive dependencies before reuse.

### 11.3 Commands

One-shot commands offer `--json` with revision, locations, diagnostic codes, expected and actual types and effects, relevant definitions and suggested fixes where applicable.

| Command | Purpose |
|---|---|
| `crk init DIR [--template main, library or host]` | create a project with examples and tests. `--agent` adds a project guide |
| `crk --version`, `crk doctor` | identify the compiler, check project paths, modules, callbacks and output inventory |
| `crk build --check` | compare managed project outputs without writing files |
| `crk learn [TOPIC]`, `crk examples [TERM]` | read the guide and search numbered examples |
| `crk explore [DIR]` | inspect modules, services, imports, exports and declared checks |
| `crk check --suggest` | check without loading foreign code and explain common repairs |
| `crk format`, `crk build`, `crk run FILE` | format, compile, execute main() and print its result with `show` |
| `crk verify` | check affected definitions, laws and ordinary tests |
| `crk verify --all --fresh` | run all ordinary checks without reuse |
| `crk verify --integration` | run integration tests and contracts fresh against the accounts the host configured |
| `crk replay TOKEN`, `crk mutate` | reproduce a case, check claim strength |
| `crk why TEST`, `crk show NAME` | explain dependencies and reuse, show signatures, examples, callers and checks |
| `crk find WORDS` | search library names and summaries, with one runnable test for each operation |
| `crk search TYPE`, `crk hole NAME` | search by type and explain an expected expression |
| `crk context [NAME]` | select source, types, uses and relevant checks within a byte budget |
| `crk edit FILE` | preview revision-checked replacements under §10, commit with `--write` |
| `crk check --stdin FILE` | check an unsaved replacement and its saved imports |
| `crk interop`, `crk library` | inspect the JavaScript boundary or bundled API |
| `crk verify --changed` | local selection with explicit skips |
| `crk mcp [DIR]` | provide read-only project and library queries to coding agents over stdio |
| `crk watch`, `crk lsp` | repeat project checks on save or serve editor requests over stdio |

`crk build`, `crk run` and `crk verify` accept `--path DIR` for module lookup (§3.2) and `--max-frames N` (§9.1). `crk build` accepts `--out DIR`. When `main` ends in a typed failure, `crk run` prints the error with `show` on the error stream and exits with status 1. A defect or startup failure exits with status 2.

For `map(cart.items, ?calculate)` expected to produce List(Int), suggest the pure `cost : Item -> Int` in Sample 2 with its definition location.

On edits run affected ordinary checks. Before merge add mutations and affected integration checks. Run external contracts on an independent schedule even without edits. Background sampling uses new seeds. A widely used definition can invalidate everything. Existing JS tests and live interactions receive no automatic speedup.

## 12. Delivery and evaluation

### 12.1 Build order

1. Build the parser, source tree round trip, formatter, short reference and diagnostics, including the two required diagnostics of §2.3.
2. Add a pure type checker with higher kinds, interfaces and evidence, error unions, block parameters, resolved tree round trip and effect-aware signatures. Build the module loader here, limited to the prelude and single files, and write the prelude in the language.
3. Implement JavaScript output and declarations in the layout of §9.1, explicit frames, the scheduler and runtime primitives.
4. Add the run command for standalone programs, starting with Sample 0.
5. Add tests, automatic interface laws with Generate and Observe, the Foldable content check, sampling, enumeration, replay and mutation reports. Run Sample 7 here as the first program demonstrating the central algebra.
6. Open the module loader to user modules, with imports, qualified names and explicit exports as designed in §3.2.
7. Implement services, state, errors, cleanup, concurrency, contracts and simulated time on the runtime's scheduler.
8. Add JavaScript wrappers and the application scope of §9.3. Run Sample 8 here as the first application: a to-do list backed by a simulated database and called from a web page.
9. Add checked JavaScript imports, then local caching with independent comparisons.

Ship effects, Decimal, Foldable and Traversable before the first public release. Keep these for later: source-free distribution, shared results, effectful functions that are stored or returned, interfaces over constructors that need two or more arguments, broader DSL tooling and proofs. A later optional project policy may forbid foreign reachability transitively from selected modules, independently of cache eligibility.

### 12.2 Comparison during the build

Run comparisons alongside implementation. Profile about 200 representative historical changes where available. Record per-test time, functions reached, network, database, filesystem, browser and clock use, and what changed-file selection already avoids. Separate new work from migration.

If fraction p of elapsed time is removable, the ideal speedup is at most 1/(1−p), only 1.25× at 20%. Compare actual savings with migration and maintenance costs before expanding cache work.

Use plain TypeScript for pure rules and TypeScript with Effect for effects, with fast-check and conservative changed-file selection checked against fresh runs. Include Gleam and ReScript on the same tasks.

Include Samples 3, 4 and 6 and a real application slice as capabilities arrive. Record unsupported cases. Compare cold and warm runs, leaf and shared edits, large list walks, allocation, BigInt cost, deep recursion and real waits.

Report p95 edit-to-verification time, compute per correct change, human review time and escaped defects. Measure reuse of components, human comprehension and detection of planted mistakes as well as test strength. Existing review probes are hypotheses for this workload.

### 12.3 First-use trial

Use the [public workflow checks](evaluation/README.md) to verify that a given installation supplies the intended operations before starting the trial. The public tasks and their expected answers cannot serve as held-out results.

Publish a versioned short agent guide (`SKILL.md`, initially about 6,000 tokens) with syntax, names, order, effects, mistakes and the edit–verify loop. Supply searchable examples with diagnostics and signatures on demand. Check them against each release.

Before execution tooling, repeat the median, stock rollback, timed quotes, date adapter and access-rule pilot in fresh sessions with docs alone versus docs plus guide. Repeat the to-do list trial from the review of draft 2 as well, and count the guesses each model reports. That trial found 15 to 19 per model. A remembered fake-date test must disclose that it never exercises JS.

With the parser and formatter, run 30–50 tasks across more than one model family. Include held-out discovery, writing, comprehension, debugging and modification tasks. Match models, budgets and tasks across languages, randomize order, exclude earlier answers and repeat sessions.

Record first-pass parse and correctness, invented names or conventions, disagreement, tokens and time. Have independent reviewers score semantic errors, including plausible same-type swaps.

Repeat with tools and hidden behaviour checks including forbidden interactions. Count weakened tests, unjustified purity and unresolved tasks as failures. Track repair attempts, escaped defects per attempted change, correct changes per hour and per unit of compute.

Compare text edits with typed-hole replacement when available. Defer fine-tuning until repeated gaps survive documentation and tool improvements.

Before collecting results freeze tasks, budgets, sample sizes and success thresholds. The proposed target against the strongest baseline is fewer escaped defects with no drop in independently correct completion rate or correct changes per hour and per compute unit.

Publish uncertainty and results by family. If the target is missed, revise the design and tools implicated by the failures. If savings cannot cover maintenance, stop expanding that optimization.
