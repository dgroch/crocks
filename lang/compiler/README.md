# crk · draft 3 front end

Use Node 22 or newer. In this directory run `npm ci`, `npm run build` and
`npm test`. The tests build again and read the Markdown fixtures in the
parent directory. There are no runtime dependencies.

Run `node dist/cli.js format [FILE|-] [--json]` or use the package bin
`crk` after `npm link`. Input defaults to stdin. Output goes to stdout,
leaving files untouched. Syntax errors go to stderr with exit status 1.
Usage or I/O errors exit 2. JSON includes the SHA-256 revision of the
original bytes, diagnostics and formatted source (null for invalid input).

Import `parse` from `dist/parser.js` with a Buffer or Uint8Array. Its result
is the versioned File node with diagnostics. Iterate `leaves(tree)` from
`dist/source.js` to recover the bytes, including trivia and EOF. All
`start` and `end` offsets are zero-based and end-exclusive. Recovery resumes
at a physical line, so fix the first error and reparse before chasing later
ones. Deep nesting can reach Node's stack limit and produce a DEPTH
diagnostic. Formatting checks syntax only. See [the guide](../SKILL.md).
