// node fences.mjs < texts.json: for each text, which of its lines are in a block of code by the page's rule (src/lists.js).
// test_kept.py compares them with the server's.
import fs from "fs";
import { fenced } from "../src/lists.js";
console.log(JSON.stringify(JSON.parse(fs.readFileSync(0, "utf8")).map((t) => fenced(t.split("\n")))));
