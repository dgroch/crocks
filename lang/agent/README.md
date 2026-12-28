# Crk tools for coding agents

Use `crk mcp /absolute/path/to/project` as a local [Model Context Protocol](https://modelcontextprotocol.io/) server. The compiler supplies the server with no extra runtime dependencies. It reads a project from disk on each request. Its only transport is newline-delimited JSON-RPC over stdio. It opens no listening socket.

## Connect a client

With Crk installed as a project dependency, run this command **from the project root** to register the local server in Codex. Choose an appropriate project for the client. Tools can return its source and comments to the client.

```sh
codex mcp add crk -- node "$PWD/node_modules/crocks/lang/crk" mcp "$PWD"
```

Alternatively, put this entry in a client that accepts an `mcpServers` object. Replace both paths. If using a compiler checkout, the first path ends in `crocks/lang/crk`.

```json
{
  "mcpServers": {
    "crk": {
      "command": "node",
      "args": ["/project/node_modules/crocks/lang/crk", "mcp", "/project"]
    }
  }
}
```

The project argument can also be a crk.json path. Omit it when the client starts in a directory under the desired manifest. To work without an MCP client, the equivalent CLI commands are listed by `crk --help`.

## Work through a change

| Tool | Input | Result |
|---|---|---|
| `crk_learn` | optional `topic` like `effects`, `"3"`, `commands` or `help build` | Short guide, focused section, runnable sample or CLI reference |
| `crk_examples` | optional `term` | Numbered samples matching source or title |
| `crk_library` | optional `module` | Installed modules or exported signatures |
| `crk_find` | `term` such as `"round money"`, optional `limit`, `offset` | Bundled signatures, summaries and complete test source by task or name |
| `crk_explore` | none | Entry points, imports, services and check counts |
| `crk_context` | optional `name`, `maxBytes`, `library` | Source, contracts, uses, callers and related examples |
| `crk_search` | `type`, optional `library`, `offset`, `limit` | Paginated signature matches |
| `crk_hole` | `name` | Expected type, scope and candidate expressions |
| `crk_why` | `name` of a check or declaration | Static dependencies and reuse information |
| `crk_check` | none or a source buffer | Project check with repairs and precise source revisions |
| `crk_interop` | optional `module` | JavaScript-visible functions, codecs, providers and callbacks |

To discover the installed CLI, use `crk_learn` with `{"topic":"commands"}` and then `{"topic":"help verify"}`. The second response includes `commandInfo.options`, `examples`, `notes` and `execution` alongside the readable content. Asking for a command's documentation never runs it.

All project queries accept an optional pair of arguments. `file` identifies an existing source relative to the selected project. `source` supplies the complete proposed contents of that one file. The checker sees the replacement for this request only. This lets the client catch broken dependents before writing to disk.

For example, in the default starter, call `crk_hole` with these arguments.

```json
{
  "name": "value",
  "file": "src/Main.crk",
  "source": "module Main export (main)\nmain : () -> Int\nmain() = ?value\n"
}
```

Expect an Int. Try the same buffer with `crk_check` after filling the hole. A type failure returns `isError`, the offending file, a diagnostic and suggestions where available. Each tool supplies structured content and a serialized JSON text equivalent. Context defaults to 8192 bytes for its excerpt. All tool responses are limited to 192 KiB of unescaped structured JSON, with search pagination and narrower queries available. Messages on stdin are limited to 4 MiB each.

## Check a change across modules

A project query can also take a `drafts` array in place of `file` and `source`. For example, suppose the project includes src/Price.crk and src/Cart.crk. The caller needs to change at the same time as the exported function. Send the following arguments to `crk_check`, or save them outside the project as changes.json and use `crk check --drafts changes.json --json`.

```json
{
  "drafts": [
    {
      "file": "src/Price.crk",
      "source": "module Price export (charge)\ncharge : Int -> Int\ncharge(n) = n * 2\n"
    },
    {
      "file": "src/Cart.crk",
      "source": "module Cart export (total)\nimport Price\ntotal : () -> Int\ntotal() = Price.charge(21)\n"
    }
  ]
}
```

The checker combines all drafts before resolving imports and checking callers. Reuse the same drafts with `crk_context` and `name` set to `Price.charge`, or with `crk_interop` to inspect the proposed host API. Check only applies static Crk rules. Application hosts still need their own tests and TypeScript checks.

For a full replacement, each draft can include the saved file's `revision` from `crk context --json` under `focus.revision`. A mismatch returns `STALE_REVISION`. Successful checks return the saved and proposed revisions in `drafts[].revision` and `drafts[].sourceRevision`. A diagnostic uses the bytes actually checked, which may be an unsaved draft.

### Send only the changing text

To propose a small edit, supply `file`, the saved `revision` and an array of `edits`. In an unmodified default starter the following command checks a change to `Main.twice` with its callers. The original file stays on disk. The JSON sent over stdin also works as the arguments of `crk_check`.

```sh
crk context Main.twice --json | node -e '
  const {focus} = JSON.parse(require("node:fs").readFileSync(0,"utf8"))
  const edits = [{match:"n * 2",text:"n + n"}]
  console.log(JSON.stringify({drafts:[{file:"src/Main.crk",revision:focus.revision,edits}]}))
' | crk check --drafts - --json
```

Use the revision from the saved file. A request does not retain prior drafts, so send all proposed changes together each time. Include a full source for one file and compact edits for another if useful. On `STALE_REVISION`, get fresh context and review the change again.

Each edit supplies literal replacement `text` and one address. All addresses refer to the same saved file, in any order. Overlapping edits and two insertions at one position are rejected.

- `match` is an exact, nonempty phrase that must occur once. Strings, comments and overlapping occurrences count too. Include surrounding text to disambiguate a match.
- `path` is a syntax address from `focus.paths` or `crk parse`. The replacement must occupy one node at the original path. An optional `kind`, `start` or `end` must agree with the original node.
- `start` and `end` form a half-open UTF-8 byte range. Both must fall on character boundaries.

Use 1 to 32 existing, discovered project files. Each path is relative to the project root. A file can have 1 to 128 edits. Limit each proposed file to 500,000 UTF-16 code units. The MCP message size limit still applies. Duplicate paths, adding files and combining drafts with library queries are unsupported. There is no write mode. For a separate one-file preview or write use [crk edit](../checker/README.md#review-and-apply-one-edit).

## Boundaries

The server reads Crk project sources, the manifest, the bundled guide and the installed standard library. It rejects imported sources and configured directories outside the selected tree and library, including symlinks resolving outside. Use the CLI directly for projects that intentionally span other directories. Treat code, comments and filenames as project data.

The tool set cannot change files, execute Crk programs, run tests, load foreign JavaScript, install packages or deploy anything. Use `crk edit` locally for a checked patch preview. Run `crk verify --all --fresh` in the trusted project to establish ordinary test results. Static references do not establish runtime coverage.
