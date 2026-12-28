import { parse } from "./parser.js";
import { type Token, type Node, type Child, leaves } from "./source.js";

type Part = {
  token: Token;
  before: number;
  pipe: boolean;
  signature?: Node;
  conditional?: Node;
  comments: { text: string; trailing: boolean }[];
  list?: List;
};
type List = { open: Part; items: Part[]; eligible: boolean };

// Use syntax, not existing line positions, to decide which breaks are mandatory.
function plan(tree: Node) {
  const parts: Part[] = [];
  let before = 0,
    newline = true,
    comments: Part["comments"] = [];
  let previous: Node | undefined,
    previousName = "";
  type Frame = {
    child: Child;
    parent?: Node;
    whole?: boolean;
    signature?: Node;
    conditional?: Node;
  };
  const stack: Frame[] = [{ child: tree }];
  const brackets: (List | undefined)[] = [];
  while (stack.length) {
    const { child, parent, whole, signature, conditional } = stack.pop()!;
    if ("production" in child) {
      const kind = child.production;
      if (parent === tree) {
        const name =
          Array.from(leaves(child)).find(
            (t) => !["space", "newline", "comment"].includes(t.kind),
          )?.text ?? "";
        const tight =
          (kind === "Import" &&
            ["Header", "Import"].includes(previous?.production ?? "")) ||
          (kind === "Equation" &&
            ["Equation", "Signature"].includes(previous?.production ?? "") &&
            name === previousName);
        before = previous && !tight ? 2 : 1;
        previous = child;
        previousName = name;
      }
      if (kind === "Line") before = 1;
      for (let j = child.children.length - 1; j >= 0; j--) {
        stack.push({
          child: child.children[j],
          parent: child,
          whole:
            kind === "Step" ||
            kind === "Equation" ||
            (kind === "Pipeline" && whole),
          signature: kind === "Signature" ? child : signature,
          conditional: kind === "If" ? child : conditional,
        });
      }
      continue;
    }
    if (child.kind === "space") continue;
    if (child.kind === "newline") {
      newline = true;
      continue;
    }
    if (child.kind === "comment") {
      comments.push({ text: child.text, trailing: !newline });
      continue;
    }
    const { role, text } = child;
    const part: Part = {
      token: child,
      before,
      comments,
      signature,
      conditional,
      pipe: !!whole && text === "|>",
    };
    const top = brackets.at(-1);
    if (role === "close") {
      part.list = brackets.pop();
    } else {
      if (
        top &&
        (parts.at(-1) === top.open || parts.at(-1)?.token.text === ",")
      ) {
        top.items.push(part);
        if (top.items.length > 1) top.eligible = true;
      }
      if (role === "attached" || role === "open") {
        part.list = {
          open: part,
          items: [],
          eligible:
            text !== "(" ||
            role === "attached" ||
            parent?.production === "Parameters" ||
            parent?.production === "Header" ||
            parent?.production === "Import",
        };
        brackets.push(part.list);
      }
      if (role === "block") brackets.push(undefined);
      if (role === "closer") brackets.pop();
    }
    parts.push(part);
    before = 0;
    newline = false;
    comments = [];
  }
  return parts;
}
function space(a: Token | undefined, b: Token) {
  if (
    !a ||
    b.role === "label" ||
    b.role === "attached" ||
    [",", ")", "]", "."].includes(b.text)
  )
    return "";
  if (["(", "[", "?", ".", ".."].includes(a.text) || a.role === "minus")
    return "";
  return " ";
}

export function print(tree: Node) {
  const parts = plan(tree);
  const broken = new Set<List>(),
    clauses = new Set<Node>(),
    branches = new Set<Part>();
  const candidates = new Map<Node, Part[]>();
  for (const p of parts) {
    if (p.signature && p.token.role === "clause")
      candidates.set(p.signature, []);
    if (p.conditional && p.token.role === "branch") {
      const pair = candidates.get(p.conditional) ?? [];
      pair.unshift(p);
      candidates.set(p.conditional, pair);
    }
    if (p.list && p.list.items[0]?.token.text === "..") p.list.eligible = false;
  }
  function widenBreak(line: Part[]) {
    for (const p of line)
      if (
        p.signature &&
        candidates.has(p.signature) &&
        !clauses.has(p.signature)
      ) {
        clauses.add(p.signature);
        return true;
      }
    for (const p of line) {
      const l = p.list;
      if (l && l.open === p && l.eligible && l.items.length && !broken.has(l)) {
        broken.add(l);
        return true;
      }
    }
    for (const p of line)
      if (p.conditional) {
        const target = candidates
          .get(p.conditional)
          ?.find((t) => !branches.has(t));
        if (target) {
          branches.add(target);
          return true;
        }
      }
    return false;
  }
  // Render from a fresh indentation stack on every pass. Each retry commits
  // at least one new break, so an indivisible long line cannot cause a loop.
  for (;;) {
    let output = "",
      line = "",
      members: Part[] = [],
      retry = false,
      indent = 0;
    const scopes: { base: number; list?: List }[] = [];
    const ifBase = new Map<Node, number>();
    function flush(count = 1) {
      if ([...line].length > 100 && widenBreak(members)) retry = true;
      output += line + "\n".repeat(count);
      members = [];
      line = "";
    }
    let prev: Token | undefined;
    for (const p of parts) {
      const t = p.token,
        role = t.role;
      let count = p.before;
      const scope = scopes.at(-1);
      const close =
        role === "closer" || (role === "close" && p.list && broken.has(p.list));
      if (close) {
        indent = scopes.pop()!.base;
        count = 1;
      } else if (
        scope?.list &&
        (scope.list.items[0] === p ||
          (prev?.text === "," && scope.list.items.includes(p)))
      ) {
        indent = scope.base + 1;
        count = 1;
      } else if (
        p.pipe ||
        (role === "clause" && p.signature && clauses.has(p.signature))
      ) {
        indent = (scope?.base ?? -1) + 2;
        count = 1;
      } else if (branches.has(p)) {
        indent = (ifBase.get(p.conditional!) ?? indent) + 1;
        count = 1;
      } else if (count) indent = (scope?.base ?? -1) + 1;
      const eof = t.kind === "eof";
      if (p.comments.length && !count && !eof) {
        count = 1;
        indent++;
      }
      for (const c of p.comments) {
        if (c.trailing) line += " " + c.text;
        else {
          if (line) flush(count || 1);
          line = "  ".repeat(eof ? 0 : indent) + c.text;
          count = 1;
        }
      }
      if (eof) break;
      if (count && line) flush(count);
      if (p.conditional && t.kind === "keyword" && t.text === "if")
        ifBase.set(p.conditional, indent);
      line += (line ? space(prev, t) : "  ".repeat(indent)) + t.text;
      members.push(p);
      if (role === "block") scopes.push({ base: indent });
      if (p.list && p.list.open === p && broken.has(p.list))
        scopes.push({ base: indent, list: p.list });
      prev = t;
    }
    if (line) flush();
    if (!retry) return output;
  }
}
export function format(bytes: Uint8Array) {
  const tree = parse(bytes);
  return {
    diagnostics: tree.diagnostics,
    formatted: tree.diagnostics.length ? null : print(tree),
  };
}
