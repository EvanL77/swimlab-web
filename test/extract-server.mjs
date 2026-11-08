// Serves the repo for the batch re-extraction harness (test/extract.html) and
// saves the landmarks it posts back.
//
//   node test/extract-server.mjs [port]    (default 8124)
//
// Then open http://localhost:8124/test/extract.html. Static files come from
// the repo root, with byte ranges so the harness can seek the clips in
// data/clips. POST /save/<variant>/<clip>.json writes test/extracted/<variant>/.
// It listens on localhost only.
import { createServer } from "node:http";
import { createReadStream, mkdirSync, statSync, writeFileSync } from "node:fs";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const outRoot = join(root, "test", "extracted");
const port = Number(process.argv[2] ?? 8124);

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".json": "application/json",
  ".mov": "video/quicktime",
  ".mp4": "video/mp4",
};

// A path under `base`, or null if `rel` would escape it.
function inside(base, rel) {
  const full = normalize(join(base, decodeURIComponent(rel)));
  return full === base || full.startsWith(base.endsWith(sep) ? base : base + sep) ? full : null;
}

function save(req, res, rel) {
  const parts = rel.split("/");
  if (parts.length !== 2 || !/^[\w.-]+$/.test(parts[0]) || !/^[\w.-]+\.json$/.test(parts[1])) {
    return send(res, 400, "expected /save/<variant>/<clip>.json");
  }
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const body = Buffer.concat(chunks).toString("utf8");
    try {
      JSON.parse(body);
    } catch {
      return send(res, 400, "body is not JSON");
    }
    const dir = join(outRoot, parts[0]);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, parts[1]), body);
    console.log(`saved test/extracted/${rel}`);
    send(res, 200, "ok");
  });
}

function serve(req, res, path) {
  const file = inside(root, path === "/" ? "index.html" : path.slice(1));
  let stat;
  try {
    stat = file && statSync(file);
  } catch {}
  if (!stat?.isFile()) return send(res, 404, "not found");

  const type = TYPES[extname(file).toLowerCase()] ?? "application/octet-stream";
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
  if (range && (range[1] || range[2])) {
    const start = range[1] ? Number(range[1]) : Math.max(0, stat.size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), stat.size - 1) : stat.size - 1;
    if (start > end) return send(res, 416, "bad range");
    res.writeHead(206, {
      "Content-Type": type,
      "Content-Length": end - start + 1,
      "Content-Range": `bytes ${start}-${end}/${stat.size}`,
      "Accept-Ranges": "bytes",
    });
    return createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { "Content-Type": type, "Content-Length": stat.size, "Accept-Ranges": "bytes", "Cache-Control": "no-store" });
  createReadStream(file).pipe(res);
}

function send(res, status, text) {
  res.writeHead(status, { "Content-Type": "text/plain" });
  res.end(text);
}

createServer((req, res) => {
  const { pathname } = new URL(req.url, "http://localhost");
  if (req.method === "POST" && pathname.startsWith("/save/")) return save(req, res, pathname.slice("/save/".length));
  if (req.method === "GET" || req.method === "HEAD") return serve(req, res, pathname);
  send(res, 405, "method not allowed");
}).listen(port, "127.0.0.1", () => console.log(`extraction harness: http://localhost:${port}/test/extract.html`));
