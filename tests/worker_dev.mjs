// Lance la version Cloudflare (dist/worker.js) en local avec Node, pour les tests.
//   ACCESS_CODE=1234 PORT=8787 node tests/worker_dev.mjs
import http from "node:http";
import { pathToFileURL } from "node:url";
import path from "node:path";

class MemCache {                              // remplace caches.default de Cloudflare
  constructor(){ this.m = new Map(); }
  async match(url){ const e = this.m.get(String(url)); return e ? new Response(e.body, { headers: e.headers }) : undefined; }
  async put(url, res){ this.m.set(String(url), { body: await res.text(), headers: Object.fromEntries(res.headers) }); }
}
globalThis.caches = { default: new MemCache() };

const worker = (await import(pathToFileURL(path.resolve("dist/worker.js")).href)).default;
const env = { ACCESS_CODE: process.env.ACCESS_CODE || "1234" };
if (process.env.ANTHROPIC_API_KEY) env.ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;

http.createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c);
  const body = chunks.length ? Buffer.concat(chunks) : undefined;
  const request = new Request("https://cardscan.test" + req.url, { method: req.method, headers: req.headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : body });
  const waits = [];
  const r = await worker.fetch(request, env, { waitUntil: p => waits.push(p) });
  const headers = Object.fromEntries(r.headers);
  if (headers["set-cookie"]) headers["set-cookie"] = headers["set-cookie"].replace("; Secure", "");   // http local
  res.writeHead(r.status, headers);
  res.end(Buffer.from(await r.arrayBuffer()));
  await Promise.allSettled(waits);
}).listen(+process.env.PORT || 8787, "127.0.0.1", () => console.log("worker dev prêt"));
