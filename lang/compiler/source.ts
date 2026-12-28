import { isUtf8 } from "node:buffer";

export type Span = { start: number; end: number };
export type Token = Span & {
  kind: string;
  bytes: Buffer;
  text: string;
  role?: string;
};
export type Node = Span & { production: string; children: Child[] };
export type Child = Token | Node;
export type Diagnostic = Span & { code: string; message: string; fix?: string };
export function diagnostic(
  { start, end }: Span,
  code: string,
  message: string,
  fix?: string,
): Diagnostic {
  return { start, end, code, message, fix };
}
export function* leaves(root: Child) {
  const stack = [root];
  while (stack.length) {
    const n = stack.pop()!;
    if ("kind" in n) yield n;
    else
      for (let i = n.children.length - 1; i >= 0; i--)
        stack.push(n.children[i]);
  }
}
const words = new Set(
  "and attempt attempts cleanup contract do else end ensure error expect export fail fails false for foreign given if implement import integration interface law match module needs not opaque or parallel provider race retry service state succeeds test then true type when with".split(
    " ",
  ),
);

// Latin-1 is a one-to-one index over bytes. Decode only the slices owned by tokens.
const rules = [
  ["space", /[ \t]+/y],
  ["newline", /\r?\n/y],
  ["comment", /#[^\r\n]*/y],
  ["str", /"(?:[^"\\\r\n]|\\[^\r\n])*(?:"|\\?)/y],
  ["n", /[a-z][a-zA-Z_0-9]*/y],
  ["U", /[A-Z][a-zA-Z_0-9]*/y],
  ["number", /[0-9]+(?:\.[0-9]+)?d?/y],
  ["symbol", /\|>|->|==|!=|<=|>=|<>|\/\/|\.\.|[<>+*\/%=.:,|?_()[\]{}-]/y],
  ["bom", /\xef\xbb\xbf/y],
  ["invalid", /[\x80-\xff]+|[^]/y],
] as const;
export type Entry = {
  token: Token;
  leading: Token[];
  newline: boolean;
  mate?: number;
};
export function scan(bytes: Buffer, errors: Diagnostic[]) {
  const input = bytes.toString("latin1"),
    entries: Entry[] = [],
    brackets: number[] = [];
  let leading: Token[] = [],
    newline = false;
  for (let start = 0; ;) {
    let kind: string = "eof",
      end = start;
    if (start < input.length)
      for (const [k, re] of rules) {
        re.lastIndex = start;
        if (re.test(input)) {
          end = re.lastIndex;
          kind = k;
          break;
        }
      }
    const raw = bytes.subarray(start, end),
      text = raw.toString();
    if (kind === "n" && words.has(text)) kind = "keyword";
    const token = { start, end, bytes: raw, text, kind };
    if (!isUtf8(raw))
      errors.push(diagnostic(token, "UTF8", "Invalid UTF-8 sequence"));
    else if (kind === "invalid" || kind === "bom")
      errors.push(
        diagnostic(
          token,
          "BYTE",
          kind === "bom"
            ? "Unexpected byte order mark"
            : "Unexpected character " + JSON.stringify(text),
          "Remove this character",
        ),
      );
    else if (kind === "str") checkString(token, errors);
    if (["space", "newline", "comment"].includes(kind)) {
      leading.push(token);
      newline ||= kind === "newline";
    } else {
      const entry: Entry = { token, leading, newline };
      const prev = entries.at(-1)?.token;
      if (kind === "keyword" && prev?.text === ".") token.kind = "n";
      if (
        text === ":" &&
        prev?.kind === "keyword" &&
        entries[brackets.at(-1) ?? -1]?.token.text === "{"
      )
        prev.kind = "n";
      if (["(", "[", "{"].includes(text)) brackets.push(entries.length);
      if ([")", "]", "}"].includes(text) && brackets.length)
        entries[brackets.pop()!].mate = entries.length;
      entries.push(entry);
      if (kind === "eof") return entries;
      leading = [];
      newline = false;
    }
    start = end;
  }
}
function checkString(t: Token, errors: Diagnostic[]) {
  const s = t.text;
  for (let i = 1; i < s.length; i++) {
    if (s[i] === '"') return;
    if (s.startsWith("#{", i)) {
      errors.push(
        diagnostic(
          t,
          "INTERPOLATION",
          "Text has no interpolation. Join with <> and show(n).",
          'Use "total: " <> show(n) or escape \\#{',
        ),
      );
      return;
    }
    if (s[i] === "\\") {
      const escape = /^\\(?:[nrt"\\#]|u\{([a-fA-F0-9]{1,6})\})/.exec(
        s.slice(i),
      );
      const n = parseInt(escape?.[1] ?? "0", 16);
      if (!escape || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) {
        errors.push(
          diagnostic(
            t,
            "ESCAPE",
            "Expected a valid escape encoding a Unicode scalar",
          ),
        );
        return;
      }
      i += escape[0].length - 1;
    } else if (/\p{Cc}/u.test(s[i])) {
      errors.push(
        diagnostic(t, "CONTROL", "Escape control characters in Text"),
      );
      return;
    }
  }
  errors.push(
    diagnostic(t, "QUOTE", "Unterminated Text", "Add a closing double quote"),
  );
}
