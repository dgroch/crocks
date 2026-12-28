import { start, in_memory, summary } from "./out/Todos.js";

const app = await start({ Store: in_memory });

const tea = await app.add("  Buy tea ");
// { tag: "Ok", args: [{ id: 1n, title: "Buy tea", done: false }] }

await app.add("Post letter");
await app.toggle(1);
const line = await app.status();
// { tag: "Ok", args: ["1 of 2 done"] }

const missing = await app.toggle(9);
// { tag: "Err", args: [{ tag: "NotFound", args: [9n] }] }

const blank = await app.add("   ");
// { tag: "Err", args: [{ tag: "TitleEmpty", args: [] }] }

summary([{ id: 1, title: "Buy tea", done: true }]);
// "1 of 1 done"

document.querySelector("#status").textContent = line.args[0];
await app.stop();
