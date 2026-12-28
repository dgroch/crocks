import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parse, sourceTree, printSource } from './parser.mjs'
import { format } from './format.mjs'
import { printChecked } from './print.mjs'
import { check } from './check.mjs'

const samples = readFileSync(new URL('../SAMPLES.md',import.meta.url),'utf8')
const programs = [...samples.matchAll(/~~~elixir\n([\s\S]*?)~~~/g)].map(m => m[1])
assert.equal(programs.length,10)
const checked = source => check(source,{tree:true}).tree

for (const [i,source] of programs.entries()) {
  test('Sample ' + i + ' source and format round trips', () => {
    const tree = sourceTree(source)
    assert.equal(tree.diagnostic,undefined)
    assert.equal(printSource(tree),source)
    assert.equal(tree.end,Buffer.byteLength(source))
    const formatted = format(source)
    assert.equal(format(formatted),formatted)
    assert.equal(printChecked(parse(formatted)),printChecked(parse(source)))
  })
  if (![3,6].includes(i)) test('Sample ' + i + ' checked tree survives printing', () => {
    const tree = checked(source)
    const printed = printChecked(JSON.parse(JSON.stringify(tree)))
    assert.deepEqual(checked(printed),tree)
  })
}

test('lossless Unicode, CRLF, comments and incomplete source', () => {
  for (const source of ['# τ\r\nf : Text\r\nf = "🍎" # é\r\n','f = do\n  (x,\n','x = "unfinished']) {
    const tree = sourceTree(source)
    assert.equal(printSource(tree),source)
    assert.equal(tree.end,Buffer.byteLength(source))
    assert.equal(Boolean(tree.diagnostic),!source.startsWith('#'))
    if (tree.diagnostic) assert.ok(tree.children.some(n => n.kind === 'Error'))
  }
})

test('grammar constructs outside samples', () => {
  const source = `module Demo export (Pairing(..), run)
import M (X(..), use)
opaque type Pairing(a, b) = { type: a, state: b }
interface Extract(f) do
  extract : f(a) -> a
end
implement Extract(Result(_, e)) given Eq(e) do
  extract(Ok(x)) = x
end
run : (List(Int), do Int -> Int) -> Int needs M.Files fails M.Missing
run([x, ..xs], apply) = ensure handle = M.Files.open(x) do
  (a, b) = (x, 2)
  record = { type: a, state: b }
  [record.type, ..xs] |> first()
cleanup status do
  M.Files.close(handle)
end
run([], _) = ?empty
integration contract M.Files with M.Files = M.remote`
  assert.equal(format(format(source)),format(source))
  assert.equal(printSource(sourceTree(source)),source)
})

test('diagnose extra end, stray operators and malformed text', () => {
  assert.throws(() => parse('f(x) = if x then 1 else 2 end'),/if .* has no end/)
  assert.throws(() => parse('f() = do\n  net = 10\n  - 2\n  net\nend'),/end of the previous line/)
  assert.throws(() => parse('a = "#{x}"'),/<> show/)
  assert.throws(() => parse('a = "\\u{d800}"'),/scalar/)
  assert.throws(() => parse('f = x < y < z'),/chained comparison/)
  assert.throws(() => parse('f = _'),/name/)
})

test('layout, attachments, grouping and width', () => {
  assert.equal(format('# note\r\nf:Int -> Int\r\nf(x)=(x+1)  # done\r\n'),
    '# note\nf : Int -> Int\nf(x) = (x + 1) # done\n')
  const long = 'f : (' + Array(28).fill('Int').join(', ') + ') -> Text needs Console fails Timeout'
  const result = format(long)
  assert.ok(result.includes('\n  needs Console\n  fails Timeout'))
  assert.ok(result.split('\n').every(line => line.length <= 100))
  assert.equal(format(result),result)
  assert.equal(format('f(x)=do\ny=x+\n# why\n1\ny\nend'), 'f(x) = do\n  y = x +\n  # why\n    1\n  y\nend\n')
})

test('higher-kinded given is used within definition and resolved per call', () => {
  const source = `lift : (f(a), a -> b) -> f(b) given Functor(f)
lift(xs, op) = map(xs, op)
convert : Result(Int, Text) -> Result(Text, Text)
convert(xs) = lift(xs, x -> show(x))`
  const report = check(source)
  assert.equal(report.evidence[0].given,true)
  assert.deepEqual(report.evidence.find(e => e.key === 'Functor/Result').arguments,['Text'])
  assert.throws(() => check(source.replace(' given Functor(f)','')),/no evidence/)
  assert.throws(() => check(source.replace('f(a), a -> b','f(a), f -> b')),/kind/)
})

test('interface dependencies and parent selection', () => {
  const source = `interface Describe(a) do
  describe : a -> Text
end
implement Describe(List(a)) given Show(a) do
  describe(xs) = show(xs)
end
label : () -> Text
label() = describe([2])`
  const { evidence } = check(source)
  assert.equal(evidence[0].dependencies[0].key,'Show/Int')
  assert.throws(() => check(source.replace(' given Show(a)','')),/no evidence/)
  assert.throws(() => check(source.replace('List(a)','List(Int)')),/invalid implementation/)
})

test('cycles, divisors and on-disk prelude', () => {
  assert.throws(() => check('x : Int\nx = f()\nf : () -> Int\nf() = x'),/initialization cycle/)
  assert.throws(() => check('f : Int -> Int\nf(n) = 7 % n'),/nonzero Int/)
  assert.throws(() => check('f : Int\nf = 1 // 0'),/nonzero Int/)
  assert.throws(() => check('f : Decimal\nf = 1.1234567d'),/six fractional/)
  const prelude = readFileSync(new URL('prelude.crk',import.meta.url),'utf8')
  assert.equal(format(format(prelude)),format(prelude))
})

test('all spec examples are lossless and format twice identically', () => {
  const spec = readFileSync(new URL('../SPEC.md',import.meta.url),'utf8')
  for (const [,source] of spec.matchAll(/~~~elixir\n([\s\S]*?)~~~/g)) {
    const tree = sourceTree(source)
    assert.equal(tree.diagnostic,undefined)
    assert.equal(printSource(tree),source)
    assert.equal(format(format(source)),format(source))
  }
})

test('prelude implements the library reference and checks its bodies', async () => {
  const { checkPrelude } = await import('./check.mjs')
  const spec = readFileSync(new URL('../SPEC.md',import.meta.url),'utf8')
  const library = spec.split('## 5. Library reference')[1].split('~~~text\n')[1].split('~~~')[0]
  const prelude = readFileSync(new URL('prelude.crk',import.meta.url),'utf8')
  for (const line of library.trim().split('\n')) {
    const signature = line.replace(/^(Clock|Console)\./,'').replace(/ needs (Clock|Console)$/,'')
    assert.ok(prelude.includes(signature),line)
  }
  const names = checkPrelude().definitions.map(d => d.name)
  assert.equal(names.length,41)
  assert.ok(names.includes('each'))
  assert.ok(names.includes('fold') === false)
})

test('constructor slots remain fixed across arguments and results', () => {
  const valid = `transform : Result(Int, Text) -> Result(Int, Text)
transform(x) = map(x, n -> n + 1)`
  check(valid)
  assert.throws(() => check(valid.replace('-> Result(Int, Text)','-> Result(Int, Bool)')),/expected/)
  assert.throws(() => check(`interface Special(f) do
  special : f(a) -> Int
end
f : () -> Int
f() = special([1])`),/no evidence/)
})

test('checked form drops trivia and desugars a pipeline', () => {
  const prefix = 'double : Int -> Int\ndouble(x) = x + x\nmain : () -> Int\n'
  assert.deepEqual(checked(prefix + 'main() = 21 |> double() # ok'),checked(prefix + 'main() = double((21))'))
})

test('records, laws, patterns and constrained equality reject invalid code', () => {
  assert.throws(() => check(programs[2].replace('price: Money(4)','price: 4')),/expected Money/)
  assert.throws(() => check(programs[8].replace('Store.list()) == Some(item)','Store.list()) == true')),/expected Maybe/)
  assert.throws(() => check('type Box do\n Wrap(Int -> Int)\nend\nsame_box : Box -> Bool\nsame_box(x) = x == x'),/no evidence/)
  assert.throws(() => check('f : List(Int) -> Int\nf([]) = 0'),/non-exhaustive/)
})

test('prelude names are available for local shadowing', () => {
  check('sum : Int -> Int\nsum(x) = x + 1')
  check('f : Int -> Int\nf(length) = length')
})

test('sampling incomplete edits across every program preserves exact input', () => {
  for (const source of programs) {
    for (let stop = 0; stop <= source.length; stop += 7) {
      const prefix = source.slice(0, stop)
      assert.equal(printSource(sourceTree(prefix)),prefix)
    }
  }
})

test('format and roundtrip CLI commands leave their inputs intact', async () => {
  const { main } = await import('./cli.mjs')
  const { fileURLToPath } = await import('node:url')
  const file = fileURLToPath(new URL('example.crk',import.meta.url))
  const original = readFileSync(file,'utf8')
  for (const command of ['check','format','parse','roundtrip']) {
    const lines = []
    const status = main([command,file],{log:s => lines.push(s),error:assert.fail})
    assert.equal(status,0)
    assert.equal(lines.length,1)
    if (command === 'format') assert.equal(lines[0] + '\n',original)
  }
  assert.equal(readFileSync(file,'utf8'),original)
})
