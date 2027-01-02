// Tests de la version Cloudflare (sans réseau) :  node --test tests/test_worker.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import path from "node:path";

class MemCache { constructor(){ this.m = new Map(); }
  async match(u){ const e = this.m.get(String(u)); return e ? new Response(e.b, { headers: e.h }) : undefined; }
  async put(u, r){ this.m.set(String(u), { b: await r.text(), h: Object.fromEntries(r.headers) }); } }
globalThis.caches = { default: new MemCache() };
const W = (await import(pathToFileURL(path.resolve("dist/worker.js")).href)).default;
const env = { ACCESS_CODE: "s3cret" };
const ctx = { waitUntil: p => p };
const realFetch = globalThis.fetch;
let routes = {};
globalThis.fetch = async (url, opts) => {
  for (const [k, v] of Object.entries(routes)) if (String(url).includes(k)) return typeof v === "function" ? v(url, opts) : v.clone();
  throw new Error("réseau coupé (test)");
};
const call = (p, opts = {}, cookie) => W.fetch(new Request("https://x.test" + p, { ...opts, headers: { ...(opts.headers || {}), ...(cookie ? { Cookie: cookie } : {}) } }), env, ctx);
let COOKIE = "";

test("les fichiers de l'app sont servis sans code", async () => {
  for (const f of ["/", "/core.js", "/style.css", "/manifest.webmanifest", "/icon-192.png", "/sw.js"]) assert.equal((await call(f)).status, 200, f);
  assert.equal((await call("/../server.py")).status, 404);
  assert.equal((await call("/nope.js")).status, 404);
});

test("l'API exige le code d'accès", async () => {
  const r = await call("/api/config");
  assert.equal(r.status, 401);
  assert.equal(r.headers.get("X-CardScan-Auth"), "1");
  assert.equal((await call("/api/login", { method: "POST", body: JSON.stringify({ code: "faux" }) })).status, 401);
  const ok = await call("/api/login", { method: "POST", body: JSON.stringify({ code: "s3cret" }) });
  assert.equal(ok.status, 200);
  const sc = ok.headers.get("Set-Cookie");
  assert.match(sc, /HttpOnly/); assert.match(sc, /Secure/); assert.match(sc, /SameSite=Strict/);
  COOKIE = sc.split(";")[0];
  assert.deepEqual(await (await call("/api/config", {}, COOKIE)).json(), { ai: false, psa: false, hosted: true });
  assert.equal((await call("/api/config", {}, "cs_auth=bidon")).status, 401);
});

test("relais TCGdex : cache, copie de secours, 404 respectée", async () => {
  routes = { "api.tcgdex.net": new Response('{"name":"Mew-EX","pricing":{"cardmarket":{"trend":500}}}') };
  assert.equal((await (await call("/api/tcgdex/fr/cards/bw6-120", {}, COOKIE)).json()).name, "Mew-EX");
  // le cache « frais » expire : on le vide, la source renvoie une page de maintenance → copie de secours
  for (const k of [...caches.default.m.keys()]) if (k.includes("/fresh/")) caches.default.m.delete(k);
  routes = { "api.tcgdex.net": new Response("<html>maintenance</html>") };
  const r = await call("/api/tcgdex/fr/cards/bw6-120", {}, COOKIE);
  assert.equal(r.status, 200); assert.equal(r.headers.get("X-CardScan-Stale"), "1");
  routes = { "api.tcgdex.net": new Response("{}", { status: 404 }) };
  assert.equal((await call("/api/tcgdex/fr/cards/zz-9", {}, COOKIE)).status, 404);
  routes = {};
  assert.equal((await call("/api/tcgdex/fr/cards/never-1", {}, COOKIE)).status, 502);
  assert.equal((await call("/api/tcgdex/xx/evil", {}, COOKIE)).status, 404);
});

test("catalogue du scellé : seulement le scellé, prix, tri", async () => {
  routes = {
    "tcgcsv.com/tcgplayer/categories": new Response(JSON.stringify({ results: [{ categoryId: 3, name: "Pokemon" }, { categoryId: 85, name: "Pokemon Japan" }] })),
    "tcgcsv.com/tcgplayer/3/groups": new Response(JSON.stringify({ results: [{ groupId: 2, name: "Base", publishedOn: "1999-01-01" }, { groupId: 1, name: "PRE", publishedOn: "2025-01-17" }] })),
    "tcgcsv.com/tcgplayer/3/1/products": new Response(JSON.stringify({ results: [
      { productId: 1, name: "ETB", imageUrl: "a_200w.jpg", extendedData: [] },
      { productId: 2, name: "Umbreon", extendedData: [{ name: "Number", value: "1" }] }] })),
    "tcgcsv.com/tcgplayer/3/1/prices": new Response(JSON.stringify({ results: [{ productId: 1, marketPrice: 95.5, subTypeName: "Normal" }] })),
  };
  const g = await (await call("/api/sealed/groups/pokemon", {}, COOKIE)).json();
  assert.equal(g.cat, 3); assert.equal(g.groups[0].name, "PRE");
  const p = await (await call("/api/sealed/3/1", {}, COOKIE)).json();
  assert.deepEqual(p.map(x => [x.id, x.usd]), [[1, 95.5]]);
  assert.ok(p[0].img.endsWith("_400w.jpg"));
});

test("taux $→€ : valeur aberrante refusée", async () => {
  routes = { "frankfurter": new Response('{"rates":{"EUR":0.86}}') };
  assert.equal((await (await call("/api/fx", {}, COOKIE)).json()).USD_EUR, 0.86);
});

test("IA : sans clé → message clair ; avec clé → réponse JSON et modèle de secours", async () => {
  assert.equal((await call("/api/identify", { method: "POST", body: JSON.stringify({ image: "data:image/jpeg;base64,AAAA" }) }, COOKIE)).status, 400);
  env.ANTHROPIC_API_KEY = "sk-ant-test";
  const seen = [];
  routes = {
    "/v1/models": new Response(JSON.stringify({ data: [{ id: "claude-haiku-9-9" }] })),
    "/v1/messages": (u, o) => { const m = JSON.parse(o.body).model; seen.push(m);
      return m === "claude-haiku-9-9" ? new Response(JSON.stringify({ content: [{ type: "text", text: '{"name":"Mew","number":"120/124"}' }] }))
                                      : new Response('{"error":{"message":"model not found"}}', { status: 404 }); },
  };
  const r = await call("/api/identify", { method: "POST", body: JSON.stringify({ image: "data:image/jpeg;base64,AAAA", mode: "slab" }) }, COOKIE);
  const d = await r.json();
  assert.equal(r.status, 200); assert.equal(d.name, "Mew"); assert.equal(d.model, "claude-haiku-9-9");
  assert.deepEqual(seen.slice(0, 2), ["claude-haiku-5-5", "claude-sonnet-5-5"]);
  delete env.ANTHROPIC_API_KEY;
});

test("ACCESS_CODE manquant → message d'aide", async () => {
  const saved = env.ACCESS_CODE; delete env.ACCESS_CODE;
  const r = await call("/api/config");
  assert.equal(r.status, 500); assert.match((await r.json()).error, /ACCESS_CODE/);
  env.ACCESS_CODE = saved;
});

test("IA : réponse entourée de texte / ```json / virgule en trop, puis modèle suivant si illisible", async () => {
  const login = await call("/api/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: "s3cret" }) });
  const ck = (login.headers.get("set-cookie") || "").split(";")[0];
  env.ANTHROPIC_API_KEY = "k";
  const replies = ["Je vois une carte, désolé pas de JSON.", 'Voici :\n```json\n{"game":"Pokemon","name":"Mew-EX","number":"120/124",}\n```'];
  let n = 0;
  routes = { "api.anthropic.com/v1/models": new Response(JSON.stringify({ data: [] })),
             "api.anthropic.com/v1/messages": () => new Response(JSON.stringify({ content: [{ type: "text", text: replies[Math.min(n++, 1)] }], stop_reason: "end_turn" })) };
  const img = "data:image/jpeg;base64,AAAA";
  const r = await call("/api/identify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ image: img }) }, ck);
  const d = await r.json();
  assert.equal(r.status, 200); assert.equal(d.name, "Mew-EX"); assert.equal(d.number, "120/124"); assert.equal(d.model, "claude-sonnet-5-5");
  n = 0; replies[1] = replies[0];
  const r2 = await call("/api/identify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ image: img }) }, ck);
  const d2 = await r2.json();
  assert.equal(r2.status, 502); assert.match(d2.error, /illisible.*pas de JSON/);
  delete env.ANTHROPIC_API_KEY; routes = {};
});

test("PSA : sans jeton → aide ; fiche + photos normalisées et mises en cache ; erreurs claires", async () => {
  const login = await call("/api/login", { method: "POST", body: JSON.stringify({ code: "s3cret" }) });
  const ck = (login.headers.get("set-cookie") || "").split(";")[0];
  let r = await call("/api/psa/cert/71533770", {}, ck);
  assert.equal(r.status, 400); assert.equal((await r.json()).noToken, true);
  env.PSA_TOKEN = "tok";
  let calls = 0, auth = "";
  routes = {
    "GetByCertNumber/71533770": (u, o) => { calls++; auth = o.headers.Authorization; return new Response(JSON.stringify({ IsValidRequest: true, ServerMessage: "Request successful",
      PSACert: { CertNumber: "71533770", Year: "2001", Brand: "POKEMON JAPANESE E-SERIES SPLIT EARTH", CardNumber: "002", Subject: "CHIKORITA", Variety: "1ST EDITION",
                 CardGrade: "MINT 9", GradeDescription: "MINT 9", TotalPopulation: 829, PopulationHigher: 1093, SpecID: 123 } })); },
    "GetImagesByCertNumber/71533770": new Response(JSON.stringify([{ IsFrontImage: false, ImageURL: "https://img.test/back.jpg" }, { IsFrontImage: true, ImageURL: "https://img.test/front.jpg" }])),
    "GetByCertNumber/11111111": new Response(JSON.stringify({ IsValidRequest: false, ServerMessage: "No data found" })),
    "GetByCertNumber/22222222": new Response("{}", { status: 429 }),
    "GetByCertNumber/33333333": new Response("{}", { status: 401 }),
  };
  r = await call("/api/psa/cert/71533770", {}, ck);
  const d = await r.json();
  assert.equal(r.status, 200); assert.equal(auth, "bearer tok");
  assert.equal(d.grade, "MINT 9"); assert.equal(d.pop, 829); assert.equal(d.popHigher, 1093); assert.equal(d.subject, "CHIKORITA");
  assert.equal(d.front, "https://img.test/front.jpg"); assert.equal(d.back, "https://img.test/back.jpg");
  await call("/api/psa/cert/71533770", {}, ck);
  assert.equal(calls, 1, "2e appel servi par le cache (quota PSA préservé)");
  assert.equal((await call("/api/psa/cert/11111111", {}, ck)).status, 404);
  r = await call("/api/psa/cert/22222222", {}, ck); assert.equal(r.status, 429); assert.match((await r.json()).error, /100/);
  r = await call("/api/psa/cert/33333333", {}, ck); assert.equal(r.status, 502); assert.match((await r.json()).error, /Jeton PSA refusé/);
  assert.equal((await call("/api/psa/cert/abc", {}, ck)).status, 404);
  delete env.PSA_TOKEN; routes = {};
});

test("Pop par nom : fiche vérifiée dans les résultats web, population officielle, cache, plan B sans jeton", async () => {
  const login = await call("/api/login", { method: "POST", body: JSON.stringify({ code: "s3cret" }) });
  const ck = (login.headers.get("set-cookie") || "").split(";")[0];
  const find = q => call("/api/psa/find", { method: "POST", body: JSON.stringify({ q }) }, ck);
  assert.equal((await find("x")).status, 400);
  assert.equal((await find("Eevee 399")).status, 400);                       // pas de clé Claude
  env.ANTHROPIC_API_KEY = "k";
  const U = "https://www.psacard.com/auctionprices/tcg-cards/2019-pokemon-japanese-sm-promo/eevee-holo/summary/2858315", S = "https://cardwire.com/eevee-399";
  let ai = 0, sent, reply = { name: "Eevee #399", psaUrl: U, psa10: 409, psa9: 137, total: 546, source: S, date: "déc. 2026", remark: null }, seen = [U, S];
  routes = { "/v1/models": new Response('{"data":[]}'),
    "/v1/messages": (u, o) => { ai++; sent = JSON.parse(o.body); return new Response(JSON.stringify({ stop_reason: "end_turn", content: [
      { type: "text", text: "Je cherche." }, { type: "web_search_tool_result", content: seen.map(url => ({ type: "web_search_result", url })) },
      { type: "web_search_tool_result", content: { type: "web_search_tool_result_error", error_code: "unavailable" } }, { type: "text", text: JSON.stringify(reply) }] })); },
    "GetPSASpecPopulation/2858315": (u, o) => { assert.equal(o.headers.Authorization, "bearer tok"); return new Response(JSON.stringify({ SpecID: 2858315, Description: "EEVEE", PSAPop: { Total: 700, Grade10: 480, Grade9: 170, Grade8: 20, Grade8Q: 2, Grade8_5: 1 } })); } };
  let d = await (await find("Eevee (SM-P 399)")).json();                     // sans jeton : chiffres du web, avec source
  assert.equal(d.specId, "2858315"); assert.equal(d.confirmed, true); assert.equal(d.pop, null); assert.equal(d.web.psa10, 409); assert.match(d.popError, /non configuré/);
  assert.equal(sent.tools[0].type, "web_search_20250305"); assert.match(sent.messages[0].content[0].text, /Eevee \(SM-P 399\)/);
  env.PSA_TOKEN = "tok";
  d = await (await find("eevee  (sm-p 399)")).json();
  assert.equal(ai, 1, "même carte : pas de 2e recherche payante"); assert.equal(d.pop.total, 700); assert.equal(d.pop.grades["10"], 480); assert.equal(d.pop.grades["8"], 22); assert.equal(d.pop.grades["8.5"], 1);
  seen = []; reply = { ...reply, psaUrl: U.replace("2858315", "9999999") };   // adresse et source jamais vues dans la recherche
  d = await (await find("Mew 1")).json();
  assert.equal(d.confirmed, false); assert.equal(d.web, null);
  reply = { ...reply, psaUrl: "https://www.psacard.com/pop/tcg-cards/2019/x/162289" };
  assert.equal((await (await find("Mew 2")).json()).specId, null, "page de série refusée");
  delete env.PSA_TOKEN; delete env.ANTHROPIC_API_KEY; routes = {};
});

test("code d'accès : espaces en trop tolérés, majuscules non", async () => {
  assert.equal((await call("/api/login", { method: "POST", body: JSON.stringify({ code: " s3cret \n" }) })).status, 200);
  assert.equal((await call("/api/login", { method: "POST", body: JSON.stringify({ code: "S3cret" }) })).status, 401);
});
