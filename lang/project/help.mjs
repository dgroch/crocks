import { alternatives } from '../checker/explain.mjs'

// One inventory for the terminal, machine-readable discovery and agent guide.
// Descriptions of operations that may run code are part of the response.
const paths = {
  '--project DIR':'Use a project directory or crk.json in place of the positional directory.',
  '--path DIR':'Add an import search directory. Repeat for additional paths.'
}
const lib = {'--library':'Query bundled declarations instead of project sources.'}
const frames = {'--max-frames N':'Limit language call depth, default 1000000.'}
const out = {'--out DIR':'Choose a dedicated output directory.'}
const budgets = {
  '--cases N':'Accepted cases per sampled law, default 1000.',
  '--draws N':'Limit draws per sampled law, default 10000.',
  '--shrinks N':'Limit attempts to simplify a failing input, default 500.',
  '--seed N':'Choose a nonnegative generation seed, default 1.',
  '--timeout-ms N':'Limit verification worker startup and each check, default 30000.'
}
const registry = new Map()
function define(name,summary,usage,examples = [],options = {},notes = [],execution = 'static') {
  const formats = execution==='stdio' ? {} : {'--json':name==='watch' ?
    'Write one JSON object per cycle.' : 'Return structured JSON on stdout.'}
  registry.set(name,{name,summary,usage:'crk '+name+(usage ? ' '+usage : ''),
    options:{...options,...formats},examples:examples.map(s=>'crk '+s),notes,execution})
}

define('help','Discover commands and flags','[COMMAND]',['help build','verify --help --json'])
define('version','Identify the compiler, runtime and platform','',['--version','version --json'])
define('init','Create a working project','[DIR]',['init demo --agent','init shop --template host'],{
  '--template NAME':'Choose main (default), library with a JS client or host with a TypeScript client.',
  '--agent':'Write a starter AGENTS.md alongside the project.'
},['Creates new files and checks for collisions first.'])
define('doctor','Check project paths, compiler and output inventory','[DIR]',['doctor','doctor app --json'],paths,
  ['Inspects disk without loading adapters. Use build --check to test freshness.'])
define('learn','Read the short guide, a topic, a command or a sample','[TOPIC | NUMBER | all]',
  ['learn','learn effects','learn verification','learn 3','learn help build'])
define('examples','Find numbered samples by word or title','[WORDS]',['examples checkout','examples 3'])
define('library','Browse available modules and signatures','[MODULE]',['library','library Text','library Prelude'])
define('find','Search library operations by task and get runnable tests','WORDS',
  ['find "round money"','find Number.to_cents --source'],{
    '--source':'Print the Crk test for one exact name. Use separately from JSON and pagination.',
    '--limit N':'Return 1 to 50 matches, default 5.',
    '--offset N':'Skip this many matches, default 0.'
  })
define('explore','Map imports, exports, services and declared checks','[FILE | DIR]',['explore --json'],paths)
define('context','Get focused source, types, callers, checks and edit paths','[NAME] [FILE | DIR]',
  ['context Main.twice --max-bytes 4096','context Text.words --library'],{
    ...paths,...lib,'--max-bytes N':'Limit the UTF-8 content excerpt, minimum 256 and default 8192. JSON metadata is extra.'
  })
define('show','Inspect one declaration and its users','NAME [FILE | DIR]',
  ['show Main.twice','show Text.trim --library'],{...paths,...lib})
define('search','Find functions by compatible signature','TYPE [FILE | DIR]',
  ['search "Int -> Int"','search "Text -> List(Text)" --library'],{...paths,...lib})
define('hole','Explain an unfilled expression and suggest values','NAME [FILE | DIR]',
  ['hole price src/Main.crk'],paths,['Use ?price in an expression to ask for the inferred type and available candidates.'])
define('why','Trace static dependencies for a check or declaration','NAME [FILE | DIR]',
  ['why Main.twice'],{...paths,...lib},['Copy exact check names from explore --json.'])
define('check','Validate types, effects and imports','[FILE ... | DIR]',
  ['check --suggest','check --stdin src/Main.crk --json < draft.crk','check --drafts changes.json --json'],{...paths,
    '--drafts FILE':'Read a JSON object with a drafts array and check all callers. Use - for stdin.',
    '--suggest':'Show a source excerpt and repair hints where available.',
    '--stdin':'Read one draft with its imports. Supply a filename for module resolution. Defaults to Main.crk.'
  },['JSON includes structured repair suggestions. For coordinated changes use --drafts or the crk_check MCP tool.',
    'Each draft has file and either source or revision plus edits. Try an edit such as {"match":"n * 2","text":"n + n"}.'])
define('edit','Preview a revision-checked patch against dependent code','FILE',
  ['edit src/Main.crk --patch repair.json','edit src/Main.crk --write < repair.json'],{...paths,
    '--patch FILE':'Read a JSON patch or a diagnostic with a proposed edit. Defaults to stdin.',
    '--write':'Apply the checked preview to one file if its revision still matches.'
  },['Use focus.revision from context --json. Each edit supplies text and a unique match, syntax path or UTF-8 byte range.'])
define('format','Print, check or apply canonical formatting','[FILE | DIR]',
  ['format src/Main.crk','format --check','format src/Main.crk --write'],{
    '--check':'Report files that would change and exit 1 for a difference.',
    '--write':'Preflight the selected files and update changed source.'
  },['Use a file to print source. For a project choose --check or --write.'])
define('roundtrip','Check lossless and formatted source round trips','[FILE ... | DIR]',['roundtrip'],paths)
define('parse','Inspect the lossless source tree','FILE ...',['parse src/Main.crk --json'])
define('prelude','Inspect the checked prelude','',['prelude --json'])
define('interop','Inspect JavaScript exports, data types and required adapters','[FILE | DIR]',
  ['interop','interop src/Prices.crk --stub host:shop'],{...paths,...out,
    '--stub SPECIFIER':'Print a JS adapter template for a declaration in a specified Crk file.'
  },['--out selects the location for generated type references. The template is printed without writing a file.'])
define('build','Compile ES modules and TypeScript declarations','[FILE | DIR]',
  ['build','build --check','build --source-map','build src/Main.crk --out scratch'],{...paths,...out,...frames,
    '--check':'Compare project output with disk. Exit 1 if stale without updating files.',
    '--source-map':'Include inline JavaScript source maps for local debugging.'
  },['The project inventory protects hand edits. File builds use a separate destination.','Builds can execute JavaScript module initialization, including --check. Use trusted adapters.'],'adapters')
define('run','Execute a zero-argument main with real services','[FILE | DIR]',
  ['run','run src/Main.crk --max-frames 10000'],{...paths,...out,...frames},
  ['Set main in crk.json or name the entry file. A named module must export main.','Without --out the build is temporary. An uncaught typed failure exits 1.'],'program')
define('verify','Run tests, laws and service contracts','[FILE | DIR]',
  ['verify --changed --cases 20','verify --all --fresh','verify --json --seed 7'],{...paths,...frames,...budgets,
    '--changed':'Select affected checks for local feedback. Unchanged checks are listed as skipped.',
    '--fresh':'Bypass local caches and selection shortcuts.',
    '--all':'Run the full plan. Incompatible with --changed.',
    '--integration':'Select explicit integrations using real dependencies. Run only with intended accounts.'
  },['Ordinary checks use simulated time. Builds can run JavaScript module initialization.',
    'Use --all --fresh for release checks. Exit 1 indicates a blocking outcome or empty plan. Save the replay token on failure.'],'program')
define('replay','Reproduce a counterexample with the saved seed and shrink path','TOKEN',
  ['replay TOKEN --json'],{'--timeout-ms N':budgets['--timeout-ms N']},
  ['Use only trusted tokens. A token specifies a file and can select integration tests. A reproduced failure exits 1.'],'program')
define('mutate','Assess which changes the tests can detect','FILE',['mutate src/Main.crk --cases 20 --json'],
  {'--path DIR':paths['--path DIR'],...frames,...budgets},
  ['Tries changes in temporary copies. Inspect surviving changes for equivalence.'],'program')
define('watch','Recheck, rebuild or verify a project on changes','[check | build | verify] [DIR]',
  ['watch check','watch build --source-map','watch verify --cases 20 --json'],{...paths,...budgets,
    '--source-map':'Include inline maps in build mode only.'
  },['Defaults to check. Generation budgets apply to verify only. Verify uses local selection.',
    'Build and verify can load adapters. Stop with Control + C.'],'conditional')
define('lsp','Serve editor features over stdio','',['lsp --stdio'],{'--stdio':'Select the standard input/output transport.'},
  ['Use a Language Server Protocol client. The editor sends unsaved source through the protocol.'],'stdio')
define('mcp','Serve read-only project tools to a coding agent','[DIR]',['mcp . --stdio'],
  {'--stdio':'Use newline-delimited JSON-RPC over standard input/output.'},
  ['The client can read source in the selected project. The server does not run tests or adapters.'],'stdio')

const canonical = name=>['-v','--version'].includes(name) ? 'version' : name
export const commandInfo = name=>registry.get(canonical(name))
export const knownCommand = name=>registry.has(canonical(name))
export const catalog = [...registry.values()].map(({name,summary,usage,execution})=>({name,summary,usage,execution}))
export const indexText = [
  'Crk · Node.js 24','',
  ...catalog.map(({name,summary})=>'  crk '+name.padEnd(12)+summary),'',
  'Use crk help COMMAND or crk COMMAND --help for options and examples.',
  'Omit the project path to use the nearest crk.json. Use --json for structured output.',
  'Build and verification can run JavaScript adapter initialization. Use trusted projects.'
].join('\n')
const hints = new Map([['test','verify'],['tests','verify'],['compile','build'],['fmt','format'],['new','init'],['info','doctor']])
export function unknown(command) {
  const hint = hints.get(command) || alternatives(command,[...registry.keys()])[0]?.name
  return 'Unknown command '+command+'. '+(hint ? 'Try crk help '+hint : 'Run crk help for the command list.')
}

export function commandText({usage,summary,options,examples,notes}) {
  return [summary,'',usage,...Object.entries(options).map(([key,text])=>'  '+key.padEnd(20)+text),
    '','Examples',...examples.map(s=>'  '+s),...(notes.length ? [''] : []),...notes].join('\n')
}

export function helpCli(argv,output) {
  const json = argv.includes('--json')
  const args = argv.filter(a=>!['--help','-h','--json'].includes(a))
  const explicit = args[0]==='help'
  const target = args[explicit ? 1 : 0]
  const item = commandInfo(target)
  const error = explicit && args.length>2 ? 'Use crk help COMMAND.' : target && !item ? unknown(target) : undefined
  const body = error ? '' : item ? commandText(item) : indexText
  const status = error ? 2 : 0
  if (json) output.log(JSON.stringify({command:'help',ok:!error,status,output:body,
    diagnostics:error ? [{code:'COMMAND_ERROR',message:error}] : [],
    ...(!error && (item ? {topic:item} : {commands:catalog}))},null,2))
  else if (error) output.error(error)
  else output.log(body)
  return status
}
