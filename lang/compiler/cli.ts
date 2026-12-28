#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { format } from "./format.js";
const args = process.argv.slice(2);
const json = args.includes("--json");
const [cmd, path, ...extra] = args.filter((x) => x !== "--json");
if (cmd !== "format" || extra.length || path?.startsWith("--")) {
  console.error("Usage: crk format [FILE|-] [--json]");
  process.exitCode = 2;
} else
  try {
    const bytes = readFileSync(!path || path === "-" ? 0 : path);
    const revision = createHash("sha256").update(bytes).digest("hex");
    const result = format(bytes);
    if (json) console.log(JSON.stringify({ revision, ...result }));
    else if (result.formatted !== null) process.stdout.write(result.formatted);
    else
      for (const d of result.diagnostics)
        console.error(
          path ?? "stdin",
          d.start + ".." + d.end,
          d.code,
          d.message,
          d.fix ?? "",
        );
    if (result.diagnostics.length) process.exitCode = 1;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (json)
      console.log(JSON.stringify({ diagnostics: [{ code: "IO", message }] }));
    else console.error(message);
    process.exitCode = 2;
  }
