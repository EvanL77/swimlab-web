// The counter lives in index.html's <script id="analysis"> tag so the page
// works when opened straight from disk. This runs that same script for Node.
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const match = html.match(/<script id="analysis">([\s\S]*?)<\/script>/);
if (!match) throw new Error('index.html has no <script id="analysis"> tag');

export default new Function(`${match[1]}\nreturn SwimLabAnalysis;`)();
