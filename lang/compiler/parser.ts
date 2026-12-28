import {
  scan,
  diagnostic,
  type Node,
  type Child,
  type Diagnostic,
} from "./source.js";
type Rule = () => unknown;
const levels = [
  ["|>"],
  ["or"],
  ["and"],
  [],
  ["==", "!=", "<", ">", "<=", ">="],
  ["+", "-", "<>"],
  ["*", "//", "/", "%"],
];
const aborted = Symbol();
export function parse(input: Uint8Array) {
  const diagnostics: Diagnostic[] = [];
  const entries = scan(Buffer.from(input), diagnostics);
  const badBytes = new Set(diagnostics.map((d) => d.start));
  const openIndents: number[] = [];
  const suspectEnds: typeof entries = [];
  function indent(index: number) {
    while (index > 0 && !entries[index].newline) index--;
    const trivia = entries[index].leading;
    return trivia.at(-1)?.kind === "space" ? trivia.at(-1)!.bytes.length : 0;
  }
  function strayEnd(e: (typeof entries)[number]) {
    diagnostics.push(
      diagnostic(
        e.token,
        "END",
        "Unmatched end. An if … then … else expression has no end.",
        "Remove this end",
      ),
    );
  }
  function leadingOperator(index: number) {
    const fix = "Move the operator to the end of the previous line";
    diagnostics.push(
      diagnostic(
        entries[index].token,
        "LEADING_OPERATOR",
        "This operator starts a new step. " + fix,
        fix,
      ),
    );
  }
  const children: Child[] = [];
  let i = 0,
    depth = 0;
  const entry = (offset = 0) => entries[i + offset] ?? entries.at(-1)!;
  const tok = (offset = 0) => entry(offset).token;
  function key(offset = 0) {
    const t = tok(offset);
    return ["n", "U", "number", "str", "eof"].includes(t.kind)
      ? "@" + t.kind
      : t.text;
  }
  const at = (s: string) => key() === s;
  const boundary = () => !depth && entry().newline;
  function fail(message: string, fix?: string): never {
    if (at("end") && !openIndents.length) strayEnd(entry());
    else if (entry().newline && levels.flat().includes(key()) && !at("|>"))
      leadingOperator(i);
    else {
      const previous = entries[i - 1];
      if (previous?.token.role === "closer" && previous.token.text === "end")
        strayEnd(previous);
      diagnostics.push(diagnostic(tok(), "SYNTAX", message, fix));
    }
    throw aborted;
  }
  function take(role?: string) {
    const { token, leading } = entry();
    function append(t: typeof token) {
      if (badBytes.has(t.start))
        children.push({
          production: "Error",
          start: t.start,
          end: t.end,
          children: [t],
        });
      else children.push(t);
    }
    for (const t of leading) append(t);
    if (role) token.role = role;
    append(token);
    i++;
  }
  function eat(s: string, role?: string) {
    if (!at(s)) return false;
    take(role);
    return true;
  }
  function need(s: string, role?: string) {
    if (!eat(s, role))
      fail(
        "Expected " +
          (s === "@n"
            ? "a lowercase name"
            : s === "@U"
              ? "an uppercase name"
              : s.replace("@", "")) +
          ", found " +
          (tok().text || "end of file"),
      );
  }
  // Reduce the suffix starting at mark. Reusing a mark folds postfix and infix chains left.
  function wrap(mark: number, production: string) {
    const parts = children.splice(mark);
    const node: Node = {
      production,
      children: parts,
      start: parts[0]?.start ?? tok().start,
      end: parts.at(-1)?.end ?? tok().start,
    };
    children.push(node);
    return node;
  }
  function group(name: string, rule: Rule) {
    const m = children.length;
    rule();
    return wrap(m, name);
  }
  function list(element: Rule) {
    do {
      element();
    } while (eat(","));
  }
  function brackets(open: string, body: Rule, role = "open") {
    need(open, role);
    depth++;
    body();
    depth--;
    need(open === "(" ? ")" : open === "[" ? "]" : "}", "close");
  }
  function parens(element: Rule, empty = false, role = "attached") {
    brackets(
      "(",
      () => {
        if (!empty || !at(")")) list(element);
      },
      role,
    );
  }
  function qualified() {
    need("@U");
    if (!boundary() && eat(".")) need("@U");
  }
  function field(type: Rule) {
    need("@n");
    need(":", "label");
    type();
  }
  function label() {
    if (at("@n") && key(1) === ":") {
      take();
      take("label");
    }
  }
  function typ(signature = false): Node {
    const mark = children.length;
    let params = false;
    if (at("(")) {
      const after = entries[(entry().mate ?? -2) + 1];
      params = after?.token.text === "->" && (depth > 0 || !after.newline);
      let count = 0;
      group(params ? "Parameters" : "TypeGroup", () =>
        parens(
          () => {
            count++;
            group(params ? "Parameter" : "Component", () => {
              if (params && signature) {
                label();
                eat("do", "marker");
              }
              typ();
            });
          },
          true,
          "open",
        ),
      );
      if (!params && (count === 0 || count > 2))
        fail(
          "Only a parameter list before -> can have zero or more than two types",
        );
    } else {
      const upper = at("@U");
      if (upper) qualified();
      else if (at("_"))
        fail(
          "Only the first type argument of a constructor may be _",
          "Put _ first, as in Result(_, e)",
        );
      else need("@n");
      if (!boundary() && at("("))
        brackets(
          "(",
          () => {
            if (!upper || !eat("_")) typ();
            while (eat(",")) typ();
          },
          "attached",
        );
      wrap(mark, "TypeName");
    }
    if (!boundary() && eat("->")) {
      if (!params) {
        wrap(mark, "Parameter");
        wrap(mark, "Parameters");
      }
      typ();
      return wrap(mark, "FunctionType");
    }
    return children[mark] as Node;
  }
  function given() {
    if (at("given"))
      group("Given", () => {
        take("clause");
        list(() => {
          qualified();
          brackets("(", () => typ(), "attached");
        });
      });
  }
  function effects(name: string) {
    if (at(name))
      group(name, () => {
        take("clause");
        list(qualified);
      });
  }
  function signature() {
    return group("Signature", () => {
      need("@n");
      need(":");
      typ(true);
      given();
      effects("needs");
      effects("fails");
    });
  }
  function equation() {
    return group("Equation", () => {
      need("@n");
      if (at("(")) parens(pattern, true);
      need("=");
      expr();
    });
  }
  function ctor() {
    group("Constructor", () => {
      need("@U");
      if (!boundary() && at("(")) parens(() => typ());
    });
  }
  function head() {
    need("@U");
    if (at("(")) parens(() => need("@n"));
  }
  function exposed() {
    if (!eat("@n")) {
      need("@U");
      if (at("(")) brackets("(", () => need(".."), "attached");
    }
  }
  function supply() {
    group("Supply", () => {
      need("with");
      list(() => {
        qualified();
        need("=");
        if (eat("@U")) need(".");
        need("@n");
      });
    });
  }
  function block(item: Rule, empty = false, stop = "end") {
    const outer = depth;
    depth = 0;
    group("Block", () => {
      const opening = i;
      need("do", "block");
      openIndents.push(indent(opening));
      let count = 0;
      while (!at(stop)) {
        if (count && !entry().newline) fail("Expected a newline or " + stop);
        group("Line", item);
        count++;
      }
      if (!count && !empty) fail("Expected an item before " + stop);
      if (stop === "end" && entry().newline && !openIndents.includes(indent(i)))
        suspectEnds.push(entry());
      openIndents.pop();
      need(stop, "closer");
    });
    depth = outer;
  }
  function law() {
    return group("Law", () => {
      need("law");
      need("@str");
      need("for");
      list(() => field(() => typ()));
      if (eat("when")) expr();
      block(check);
    });
  }
  function member() {
    return at("law") ? law() : signature();
  }
  function item() {
    switch (key()) {
      case "module":
        return group("Header", () => {
          take();
          need("@U");
          need("export");
          parens(exposed, true, "open");
        });
      case "import":
        return group("Import", () => {
          take();
          need("@U");
          if (!boundary() && at("(")) parens(exposed, false, "open");
        });
      case "opaque":
      case "type":
        return group("Data", () => {
          eat("opaque");
          need("type");
          head();
          if (eat("=")) brackets("{", () => list(() => field(() => typ())));
          else block(ctor);
        });
      case "error":
        return group("ErrorDeclaration", () => {
          take();
          ctor();
        });
      case "@n":
        return key(1) === ":" ? signature() : equation();
      case "interface":
        return group("Interface", () => {
          take();
          head();
          given();
          block(member);
        });
      case "implement":
        return group("Implementation", () => {
          take();
          qualified();
          brackets("(", () => typ(), "attached");
          given();
          block(equation, true);
        });
      case "service":
        return group("Service", () => {
          take();
          need("@U");
          block(member);
        });
      case "provider":
        return group("Provider", () => {
          take();
          need("@n");
          need(":");
          qualified();
          effects("needs");
          let first = true;
          block(() => {
            if (first && at("state"))
              group("State", () => {
                take();
                need(":");
                typ();
                need("=");
                expr();
                if (at("end")) fail("Expected a provider method after state");
              });
            else equation();
            first = false;
          });
        });
      case "foreign":
        return group("Foreign", () => {
          take();
          need("@str");
          block(signature);
        });
      case "law":
        return law();
      case "integration":
      case "test":
      case "contract": {
        const contract = key(at("integration") ? 1 : 0) === "contract";
        return group(contract ? "Contract" : "Test", () => {
          eat("integration");
          if (eat("contract")) {
            qualified();
            supply();
          } else {
            need("test");
            need("@str");
            if (at("with")) supply();
            block(check);
          }
        });
      }
      default:
        fail("Expected a declaration");
    }
  }
  function check() {
    if (at("expect"))
      return group("Claim", () => {
        take();
        expr();
        if (eat("fails")) pattern();
        else eat("succeeds");
      });
    return step();
  }
  function step() {
    const start = i;
    const mark = children.length;
    // A pattern starts with a single token, a bracketed form, a signed
    // number or a possibly qualified constructor with optional arguments.
    let last = entry().mate ?? (at("-") ? i + 1 : i);
    if (at("@U")) {
      if (key(1) === "." && key(2) === "@U") last += 2;
      const args = entries[last + 1];
      if (args?.token.text === "(" && !args.newline) last = args.mate ?? last;
    }
    const next = entries[last + 1];
    if (at("@n") && key(1) === ":" && !entry(1).newline) {
      take();
      take("label");
      typ();
      need("=");
    } else if (next?.token.text === "=" && !next.newline) {
      pattern();
      need("=");
    }
    const result = expr();
    if (
      entries[start].token.text === "-" &&
      result.production !== "Pipeline" &&
      entry().newline &&
      !["end", "cleanup", "@eof"].includes(key())
    ) {
      leadingOperator(start);
      wrap(mark, "Error");
    }
    return wrap(mark, "Step");
  }
  function collection(p: boolean) {
    const value = p ? pattern : expr;
    if (at("["))
      return group(p ? "ListPattern" : "List", () =>
        brackets("[", () => {
          if (at("]")) return;
          value();
          while (eat(",")) {
            if (eat("..")) {
              value();
              break;
            }
            value();
          }
        }),
      );
    return group(p ? "RecordPattern" : "Record", () =>
      brackets("{", () => {
        if (!p && at("@n") && key(1) === "|") {
          take();
          take();
        }
        list(() => field(value));
      }),
    );
  }
  function pattern(): Node {
    if (at("[") || at("{")) return collection(true);
    return group("Pattern", () => {
      if (at("("))
        brackets("(", () => {
          if (!at(")")) {
            pattern();
            need(",");
            pattern();
          }
        });
      else if (eat("-", "minus")) need("@number");
      else if (at("@U")) {
        qualified();
        if (!boundary() && at("(")) parens(pattern);
      } else if (
        ["@n", "_", "@number", "@str", "true", "false"].includes(key())
      )
        take();
      else fail("Expected a pattern");
    });
  }
  function expr(): Node {
    if (at("if"))
      return group("If", () => {
        take();
        expr();
        need("then", "branch");
        expr();
        need("else", "branch");
        expr();
      });
    if (at("fail"))
      return group("Fail", () => {
        take();
        expr();
      });
    const arrow = at("(")
      ? entries[(entry().mate ?? -2) + 1]
      : at("@n") || at("_")
        ? entry(1)
        : undefined;
    if (arrow?.token.text === "->" && (depth || !arrow.newline))
      return group("Lambda", () => {
        function param() {
          if (!eat("_")) need("@n");
        }
        if (at("(")) parens(param, true, "open");
        else param();
        need("->");
        expr();
      });
    return binary(0);
  }
  function binary(level: number): Node {
    const mark = children.length;
    if (level === levels.length) return prefix();
    if (level === 3 && eat("not")) {
      binary(level);
      return wrap(mark, "Unary");
    }
    let result = binary(level + 1);
    while ((!boundary() || at("|>")) && levels[level].includes(key())) {
      take();
      if (level === 0) {
        if (at("@U") && key(1) === ".") {
          take();
          take();
        }
        if (!eat("@U")) need("@n");
        if (!at("("))
          fail(
            "A pipeline stage requires argument parentheses",
            "Add () after the stage name",
          );
        args();
      } else binary(level + 1);
      result = wrap(mark, level ? "Binary" : "Pipeline");
      if (level === 4 && !boundary() && levels[level].includes(key()))
        fail("Comparisons cannot be chained", "Join two comparisons with and");
    }
    return result;
  }
  function args() {
    group("Arguments", () =>
      parens(
        () =>
          group("Argument", () => {
            label();
            expr();
          }),
        true,
      ),
    );
  }
  function prefix(): Node {
    const mark = children.length;
    if (eat("-", "minus")) {
      prefix();
      return wrap(mark, "Unary");
    }
    let result = primary();
    while (!boundary()) {
      if (eat(".")) {
        if (!eat("@U")) need("@n");
        result = wrap(mark, "Select");
      } else if (at("(")) {
        args();
        result = wrap(mark, "Call");
      } else break;
    }
    return result;
  }
  function primary(): Node {
    if (
      at("@U") &&
      tok().text === "Clock" &&
      key(1) === "." &&
      tok(2).text === "timeout" &&
      (depth || !entry(1).newline)
    )
      return group("Timeout", () => {
        take();
        take();
        take();
        brackets("(", expr, "attached");
        block(step);
      });
    switch (key()) {
      case "@n":
      case "@U":
      case "state":
        return group("Reference", () => take());
      case "true":
      case "false":
      case "@number":
      case "@str":
        return group("Literal", () => take());
      case "?":
        return group("Hole", () => {
          take();
          need("@n");
        });
      case "(": {
        const mark = children.length;
        let name = "Unit";
        brackets("(", () => {
          if (at(")")) return;
          expr();
          name = "Group";
          if (eat(",")) {
            expr();
            name = "Pair";
            if (at(","))
              fail(
                "A pair has exactly two components",
                "Nest pairs or use a record",
              );
          }
        });
        return wrap(mark, name);
      }
      case "[":
      case "{":
        return collection(false);
      case "match":
        return group("Match", () => {
          take();
          expr();
          block(() =>
            group("Arm", () => {
              pattern();
              need("->");
              expr();
            }),
          );
        });
      case "do":
        return group("Body", () => block(step));
      case "attempt":
        return group("Attempt", () => {
          take();
          block(step);
        });
      case "with":
        return group("SupplyBody", () => {
          supply();
          block(step);
        });
      case "ensure":
        return group("Ensure", () => {
          take();
          if (eat("@n")) {
            need("=");
            expr();
          }
          block(step, false, "cleanup");
          need("@n");
          block(step);
        });
      case "race":
      case "parallel":
        return group(key(), () => {
          take();
          block(expr);
        });
      case "retry":
        return group("Retry", () => {
          take();
          brackets(
            "(",
            () => {
              need("attempts");
              brackets(
                "(",
                () => {
                  if (!/^[0-9]+$/.test(tok().text))
                    fail("Expected unsigned integer attempts");
                  need("@number");
                },
                "attached",
              );
              if (eat(",")) {
                if (tok().text !== "delay") fail("Expected delay:");
                take();
                need(":", "label");
                expr();
              }
            },
            "attached",
          );
          block(step);
        });
      default:
        fail("Expected an expression, found " + (tok().text || "end of file"));
    }
  }
  // Recover at a physical line. Retain both the reduced prefix and unparsed remainder.
  if (at("@eof")) {
    diagnostics.push(
      diagnostic(tok(), "EMPTY", "Expected at least one declaration"),
    );
    children.push({ production: "Error", start: 0, end: 0, children: [] });
  }
  while (!at("@eof")) {
    const mark = children.length,
      start = i;
    try {
      item();
      if (!at("@eof") && !boundary())
        fail("Expected a newline between declarations");
    } catch (error) {
      if (error !== aborted) {
        if (!(error instanceof RangeError)) throw error;
        diagnostics.push(
          diagnostic(tok(), "DEPTH", "Syntax nested too deeply"),
        );
      }
      depth = 0;
      openIndents.length = 0;
      while (!at("@eof") && (i === start || !entry().newline)) take();
      wrap(mark, "Error");
    }
  }
  take();
  // Indentation is evidence for locating a structural error, never a
  // separator. Arbitrary indentation of a complete file remains legal.
  if (diagnostics.some((d) => d.code === "SYNTAX" || d.code === "END")) {
    for (const e of suspectEnds)
      if (
        !diagnostics.some((d) => d.start === e.token.start && d.code === "END")
      )
        strayEnd(e);
  }
  diagnostics.sort((a, b) => a.start - b.start);
  const tree = wrap(0, "File");
  return Object.assign(tree, { version: 1, diagnostics });
}
