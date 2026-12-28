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
import { format } from "./dist/format.js";
import {
  mkdtempSync,
  openSync,
  writeFileSync,
  closeSync,
  unlinkSync,
  rmdirSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
function stable(s, want) {
  const code = Buffer.from(s);
  const t = checked(code);
  const result = format(code).formatted;
  if (want !== undefined) assert.equal(result, want);
  const meaningful = (tree) =>
    [...leaves(tree)]
      .filter((t) => !["newline", "space"].includes(t.kind))
      .map((t) => [t.kind, t.text]);
  assert.deepEqual(meaningful(checked(result)), meaningful(t));
  assert.equal(format(Buffer.from(result)).formatted, result);
  return result;
}
test("document layout and normalization", () => {
  for (const s of fixtures) {
    stable(s, s);
    stable(s.replaceAll("\n", "\r\n"), s);
    const spaced = [...leaves(checked(s))]
      .map((t) =>
        t.kind === "newline"
          ? "\n\n"
          : t.kind === "space"
            ? ""
            : "  " + t.text + "\t",
      )
      .join("");
    stable(spaced, s);
    stable(
      s
        .replaceAll(", ", ",\n")
        .replaceAll(" = ", " =\n")
        .replaceAll("\n  |>", " |>"),
      s,
    );
  }
});
test("comments, continuation, grouping, blocks and reserved fields", () => {
  stable(
    "#first\nx= #more\n1+2 #after\n#second\ny=(x)",
    "#first\nx = #more\n  1 + 2 #after\n\n#second\ny = (x)\n",
  );
  stable(
    "x=do #head\n#inside\n  a\n (b)\n{ end: b }.end\nend(x)",
    "x = do #head\n  #inside\n  a\n  (b)\n  { end: b }.end\nend(x)\n",
  );
  stable(
    "x=do y=a |> b() |> c()\n f(y |> g()) end",
    "x = do\n  y = a\n    |> b()\n    |> c()\n  f(y |> g())\nend\n",
  );
  stable("x=do [a,..xs] = v\n -a end");
  stable(
    "x=retry(attempts(3),delay:seconds(1)) do with A=M.a do A.f() end end",
  );
  stable("x=parallel do f()\n g() end");
  stable("f = do\n a = 1\n # comment\n a\nend # ok\n# last");
});
test("width stages use Unicode scalar counts", () => {
  const x = "🌍".repeat(89);
  stable('x=["' + x + '",0]', 'x = ["' + x + '", 0]\n');
  stable('x=["' + x + 'a",0]', 'x = [\n  "' + x + 'a",\n  0\n]\n');
  const type = "A".repeat(65);
  stable(
    "long : (" + type + ", B) -> C given Eq(a) needs Db fails Missing",
    "long : (" +
      type +
      ", B) -> C\n  given Eq(a)\n  needs Db\n  fails Missing\n",
  );
  const long = "a".repeat(90);
  stable(
    "x = if p then " + long + " else 0",
    "x = if p\n  then " + long + "\n  else 0\n",
  );
  stable(
    "x = [[" + long + ", bbbbbbbbbbb], c]",
    "x = [\n  [\n    " + long + ",\n    bbbbbbbbbbb\n  ],\n  c\n]\n",
  );
  stable("x = " + long + long);
});
test("CLI revision hashes the original input and errors are machine readable", () => {
  const run = (input) => {
    const dir = mkdtempSync("dist/test-"),
      src = dir + "/in",
      out = dir + "/out";
    writeFileSync(src, input);
    const rd = openSync(src, "r"),
      wr = openSync(out, "w");
    try {
      const { status } = spawnSync(
        process.execPath,
        ["dist/cli.js", "format", "--json"],
        { stdio: [rd, wr, "inherit"], timeout: 5000 },
      );
      return { status, stdout: readFileSync(out, "utf8") };
    } finally {
      closeSync(rd);
      closeSync(wr);
      unlinkSync(src);
      unlinkSync(out);
      rmdirSync(dir);
    }
  };
  const ok = run("x=1");
  assert.equal(ok.status, 0);
  const result = JSON.parse(ok.stdout);
  assert.equal(result.formatted, "x = 1\n");
  assert.match(result.revision, /^[0-9a-f]{64}$/);
  assert.notEqual(result.revision, JSON.parse(run("x=1\n").stdout).revision);
  const bad = run("x = xs |> sum");
  assert.equal(bad.status, 1);
  assert.ok(JSON.parse(bad.stdout).diagnostics[0].fix);
});
test("incomplete files retain trivia and EOF, including deep edits", () => {
  for (const s of [
    "  # todo\n\t",
    "",
    "x = " + "(".repeat(10000),
    "x = " + "-".repeat(20000),
  ])
    assert.ok(checked(s, false).diagnostics.length);
});
test("every guide example is already canonical", () => {
  const examples = blocks("SKILL");
  assert.ok(examples.length >= 14);
  for (const s of examples) stable(s, s);
});
