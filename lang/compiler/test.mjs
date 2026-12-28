import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parse } from "./dist/parser.js";
import { leaves } from "./dist/source.js";

const blocks = (file) =>
  Array.from(
    readFileSync("../" + file + ".md", "utf8").matchAll(
      /^~~~elixir\n([\s\S]*?)^~~~/gm,
    ),
    (m) => m[1],
  );
const fixtures = [...blocks("SPEC"), ...blocks("SAMPLES")];
const nodes = (n) => n.children.filter((c) => c.production);
function checked(input, valid = true) {
  const bytes = Buffer.from(input),
    tree = parse(bytes);
  if (valid) assert.deepEqual(tree.diagnostics, []);
  const tokens = [...leaves(tree)];
  assert.deepEqual(Buffer.concat(tokens.map((t) => t.bytes)), bytes);
  assert.equal(tokens.at(-1).kind, "eof");
  let pos = 0;
  function visit(n) {
    assert.equal(n.start, pos);
    if (n.children) n.children.forEach(visit);
    else pos += n.bytes.length;
    assert.equal(n.end, pos);
  }
  visit(tree);
  return tree;
}
test("all specification and sample files", () => {
  assert.equal(fixtures.length, 18);
  for (const s of fixtures) {
    checked(s);
    checked(s.replaceAll("\n", "\r\n"));
  }
});
test("byte damage and truncation", () => {
  let seed = 123;
  const random = (n) =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % n;
  for (const s of [...fixtures, 'x = "𐀀" # ää']) {
    const b = Buffer.from(s);
    for (let j = 0; j < 30; j++) {
      const cut = random(b.length);
      checked(b.subarray(0, cut), false);
      const damaged = Buffer.from(b);
      damaged.fill(random(256), cut, Math.min(cut + random(10) + 1, b.length));
      checked(damaged, false);
    }
  }
});
test("signature table", () => {
  for (const [s, count, labels, blocks] of [
    ["() -> a", 0, 0, 0],
    ["Unit -> a", 1, 0, 0],
    ["(a, b) -> c", 2, 0, 0],
    ["((a, b)) -> c", 1, 0, 0],
    ["(a, low: a, high: a) -> a", 3, 2, 0],
    ["(List(a), do a -> b) -> List(b)", 2, 0, 1],
  ]) {
    const fn = nodes(nodes(checked("f : " + s))[0])[0];
    assert.equal(fn.production, "FunctionType");
    const params = nodes(nodes(fn)[0]);
    assert.equal(params.length, count);
    const roles = params.flatMap((p) => p.children.map((c) => c.role));
    assert.equal(roles.filter((x) => x === "label").length, labels);
    assert.equal(roles.filter((x) => x === "marker").length, blocks);
    if (s.startsWith("((")) assert.equal(nodes(nodes(params[0])[0]).length, 2);
  }
});
function shape(n) {
  if (["Reference", "Literal"].includes(n.production))
    return [...leaves(n)].at(-1).text;
  const key =
    n.production === "Binary"
      ? n.children.find((t) => t.kind === "symbol" || t.kind === "keyword").text
      : n.production;
  return key + "(" + nodes(n).map(shape).join(",") + ")";
}
test("expression readings and operator table", () => {
  for (const [s, want] of [
    ["if a then b else c + 1", "If(a,b,+(c,1))"],
    ["if a then if b then c else d else e", "If(a,If(b,c,d),e)"],
    ["x -> y -> x", "Lambda(Lambda(x))"],
    ["-x * y", "*(Unary(x),y)"],
    ["not a == b", "Unary(==(a,b))"],
    [
      '"n = " <> show(n + 1)',
      '<>("n = ",Call(show,Arguments(Argument(+(n,1)))))',
    ],
    ['1 + 2 <> "x"', '<>(+(1,2),"x")'],
    ["fail x |> classify()", "Fail(Pipeline(x,Arguments()))"],
    [
      "x -> x |> f() |> g()",
      "Lambda(Pipeline(Pipeline(x,Arguments()),Arguments()))",
    ],
    [
      "(if a then f else g)(x)",
      "Call(Group(If(a,f,g)),Arguments(Argument(x)))",
    ],
    [
      "a or b and not c < -f(x).y * d + e |> g()",
      "Pipeline(or(a,and(b,Unary(<(c,+(*(Unary(Select(Call(f,Arguments(Argument(x))))),d),e))))),Arguments())",
    ],
    ["a / b // c % d - e - f", "-(-(%(//(/(a,b),c),d),e),f)"],
  ])
    assert.equal(shape(nodes(nodes(checked("v = " + s))[0])[0]), want, s);
});
test("targeted syntax errors", () => {
  for (const [src, re] of [
    ['x = "total: #{n}"', /<>.*show/],
    ["x = a == b == c", /chain/],
    ["x = (a, b, c)", /two components/],
    ["x = xs |> sum", /parentheses/],
    ["implement Functor(Pair(a, _))", /first type argument/],
    ["x = if a then b else c end", /if .* has no end/],
    ["x = do\n  if a then b else c\n  end\n  f()\nend", /if .* has no end/],
    ['x = "\\u{110000}"', /scalar/],
    ['x = "\\u{d800}"', /scalar/],
    ["x = f(type: 1)", /expression/],
  ]) {
    const [d] = checked(src, false).diagnostics;
    assert.match(d.message, re, src);
    assert.ok(d.code && d.start >= 0 && d.end >= d.start);
    if (d.code === "END") assert.equal(d.start, src.indexOf("end"));
  }
  for (const op of [
    "-",
    "+",
    "<>",
    "and",
    "or",
    "*",
    "/",
    "//",
    "%",
    "==",
    "!=",
    "<",
    ">",
    "<=",
    ">=",
  ]) {
    const src = "f = do\n  net = gross\n  " + op + " fees\n  net\nend";
    const [d] = checked(src, false).diagnostics;
    assert.equal(d.start, src.indexOf(op));
    assert.match(d.fix, /end of the previous line/);
  }
  checked("f = do\n -x |> log()\n -x\nend");
  checked("f = do\n Box(x) = box\n _ = f(x)\n x\nend");
  checked("f = { type: true, end: 0, state: 1 }.type");
  checked('f = "\\#{n}\\u{10ffff}"');
});
test("bad bytes have exact locations", () => {
  for (const raw of [Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from([0xff])]) {
    const src = Buffer.concat([Buffer.from('x = "𐀀"\r\n'), raw]);
    const [d] = checked(src, false).diagnostics;
    assert.equal(d.start, src.length - raw.length);
    assert.equal(d.end, src.length);
  }
});
