/* =====================================================================
   Card Scan — version en ligne (Cloudflare Worker)
   Remplace server.py : sert l'app et relaie les sources externes.
   Ne pas modifier dist/worker.js à la main : il est généré par
   scripts/build_worker.py à partir de ce fichier et du dossier web/.

   Secrets à créer dans Cloudflare (Settings → Variables and Secrets) :
     ACCESS_CODE        ton code d'accès personnel (obligatoire)
     ANTHROPIC_API_KEY  ta clé Claude (optionnelle : sans elle, pas d'IA)
     PSA_TOKEN          ton jeton PSA, gratuit sur psacard.com/publicapi (optionnel : note, pop et photos des dalles PSA, pop par nom de carte)
   ===================================================================== */

const ASSETS = /*__ASSETS__*/{};
const PROMPTS = /*__PROMPTS__*/{};
const MODELS_DEFAULT = ["claude-haiku-5-5", "claude-sonnet-5-5"];
const MIME = { html: "text/html; charset=utf-8", css: "text/css; charset=utf-8", js: "application/javascript; charset=utf-8",
               json: "application/json; charset=utf-8", webmanifest: "application/manifest+json", png: "image/png", svg: "image/svg+xml" };
const UA = { "User-Agent": "CardScan/1.0 (Cloudflare)", "Accept": "application/json" };

/* ---------- utilitaires ---------- */
const json = (obj, status = 200, extra = {}) =>
  new Response(JSON.stringify(obj), { status, headers: { "Content-Type": MIME.json, "Cache-Control": "no-store", ...extra } });
async function sha256(s){
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, "0")).join("");
}
function getCookie(req, name){
  const m = (req.headers.get("Cookie") || "").match(new RegExp("(?:^|; )" + name + "=([^;]+)"));
  return m ? m[1] : "";
}
function validJSON(text){ try { const d = JSON.parse(text); return d && typeof d === "object" ? d : null; } catch (e) { return null; } }

/* ---------- cache + copies de secours (Cache API, rien à configurer) ---------- */
const CACHE_HOST = "https://cache.cardscan.internal/";
async function cacheGet(key){
  const r = await caches.default.match(CACHE_HOST + "fresh/" + encodeURIComponent(key));
  return r ? r.text() : null;
}
async function cachePut(key, text, ttl){
  const headers = { "Content-Type": "application/json", "Cache-Control": "public, max-age=" + ttl };
  await caches.default.put(CACHE_HOST + "fresh/" + encodeURIComponent(key), new Response(text, { headers }));
  await caches.default.put(CACHE_HOST + "stale/" + encodeURIComponent(key),
    new Response(text, { headers: { ...headers, "Cache-Control": "public, max-age=31536000", "X-Saved": new Date().toISOString() } }));
}
async function staleGet(key){
  const r = await caches.default.match(CACHE_HOST + "stale/" + encodeURIComponent(key));
  return r ? r.text() : null;
}
const ttlFor = p => /\/cards\/[^?]+$|\/card\//.test(p) ? 6 * 3600 : 24 * 3600;

/** Relais générique : cache frais → source → copie de secours. Une 404 de la source reste une 404. */
async function relay(key, url, ttl, ctx){
  const hit = await cacheGet(key);
  if (hit != null) return new Response(hit, { headers: { "Content-Type": MIME.json } });
  let err;
  try {
    const r = await fetch(url, { headers: UA, cf: { cacheTtl: 0 } });
    if (r.status === 404) return json({ error: "404" }, 404);
    if (!r.ok) throw new Error("HTTP " + r.status);
    const text = await r.text();
    if (!validJSON(text)) throw new Error("réponse illisible (format changé ?)");
    ctx.waitUntil(cachePut(key, text, ttl));
    return new Response(text, { headers: { "Content-Type": MIME.json } });
  } catch (e) { err = e.message; }
  const old = await staleGet(key);
  return old != null ? new Response(old, { headers: { "Content-Type": MIME.json, "X-CardScan-Stale": "1" } })
                     : json({ error: "Source injoignable : " + err }, 502);
}
async function fetchJSON(key, url, ttl, ctx){
  const r = await relay(key, url, ttl, ctx);
  if (!r.ok) throw new Error((await r.json()).error || "HTTP " + r.status);
  return r.json();
}

/* ---------- scellé (tcgcsv) ---------- */
const TCGCSV = "https://tcgcsv.com/tcgplayer/";
const SEALED_GAMES = { "pokemon": ["pokemon", 3], "pokemon-jp": ["pokemon japan", 85], "onepiece": ["one piece card game", 68], "riftbound": ["riftbound", null] };
const csvList = d => Array.isArray(d) ? d : (d && Array.isArray(d.results) ? d.results : null);
async function sealedCategory(game, ctx){
  const [key, def] = SEALED_GAMES[game] || [];
  if (!key) return null;
  try {
    const cats = csvList(await fetchJSON("csv:categories", TCGCSV + "categories", 7 * 86400, ctx)) || [];
    const exact = cats.find(c => (c.name || "").toLowerCase() === key);
    if (exact) return exact.categoryId;
    const part = cats.find(c => (c.name || "").toLowerCase().includes(key) && (game !== "pokemon" || !(c.name || "").toLowerCase().includes("japan")));
    if (part) return part.categoryId;
  } catch (e) {}
  return def;
}
async function sealedGroups(game, ctx){
  const cat = await sealedCategory(game, ctx);
  if (!cat) return json({ error: "Jeu introuvable sur TCGplayer" }, 404);
  const groups = csvList(await fetchJSON(`csv:${cat}/groups`, `${TCGCSV}${cat}/groups`, 86400, ctx)) || [];
  const out = groups.map(g => ({ id: g.groupId, name: g.name || "", abbr: g.abbreviation || "", date: (g.publishedOn || "").slice(0, 10) }))
                    .sort((a, b) => b.date.localeCompare(a.date));
  return json({ cat, groups: out });
}
async function sealedProducts(cat, group, ctx){
  const products = csvList(await fetchJSON(`csv:${cat}/${group}/products`, `${TCGCSV}${cat}/${group}/products`, 12 * 3600, ctx)) || [];
  const prices = csvList(await fetchJSON(`csv:${cat}/${group}/prices`, `${TCGCSV}${cat}/${group}/prices`, 6 * 3600, ctx)) || [];
  const best = {};
  for (const p of prices) {
    const mp = p.marketPrice || p.midPrice;
    if (mp && (!(p.productId in best) || p.subTypeName === "Normal")) best[p.productId] = mp;
  }
  const out = [];
  for (const p of products) {
    const names = (p.extendedData || []).map(e => e.name);
    if (names.includes("Number") || names.includes("Rarity")) continue;            // une carte, pas du scellé
    out.push({ id: p.productId, name: p.name || "", img: (p.imageUrl || "").replace("_200w", "_400w"), url: p.url || "", usd: best[p.productId] ?? null });
  }
  out.sort((a, b) => (b.usd || 0) - (a.usd || 0));
  return json(out);
}

/* ---------- taux $ → € ---------- */
async function fxRate(ctx){
  const hit = await cacheGet("fx");
  if (hit) return +hit;
  for (const url of ["https://api.frankfurter.dev/v1/latest?base=USD&symbols=EUR", "https://api.frankfurter.app/latest?from=USD&to=EUR"]) {
    try {
      const r = await fetch(url, { headers: UA });
      const rate = +(await r.json()).rates.EUR;
      if (rate > 0.3 && rate < 3) { ctx.waitUntil(cachePut("fx", String(rate), 12 * 3600)); return rate; }
    } catch (e) {}
  }
  const old = await staleGet("fx");
  return old ? +old : null;
}

/* ---------- PSA : fiche du certificat (API officielle, jeton gratuit, 100 recherches/jour) ---------- */
const PSA_API = "https://api.psacard.com/publicapi/cert/";
const toNum = v => { const n = parseInt(String(v ?? "").replace(/\D/g, ""), 10); return isNaN(n) ? null : n; };
function psaImages(d){
  const list = Array.isArray(d) ? d : d && typeof d === "object" ? (d.Images || d.images || d.ImageList || Object.values(d).find(Array.isArray) || []) : [];
  let front = "", back = "";
  for (const o of list) {
    const u = typeof o === "string" ? o : o && (o.ImageURL || o.ImageUrl || o.imageUrl || o.url || Object.values(o).find(v => typeof v === "string" && /^https:\/\//.test(v)));
    if (!u || !/^https:\/\//.test(u)) continue;
    const isFront = o && typeof o === "object" && "IsFrontImage" in o ? !!o.IsFrontImage : !front;
    if (isFront && !front) front = u; else if (!back) back = u;
  }
  return { front, back };
}
function psaNorm(d, imgs, cert){
  const c = d && (d.PSACert || d.psaCert);
  if (!c || !(c.CertNumber || c.CardGrade || c.Subject)) return null;
  return { cert: String(c.CertNumber || cert), grade: c.CardGrade || "", gradeDesc: c.GradeDescription || "",
           year: c.Year || "", brand: c.Brand || "", subject: c.Subject || "", number: c.CardNumber || "", variety: c.Variety || "",
           category: c.Category || "", label: c.LabelType || "", specId: c.SpecID || null,
           pop: toNum(c.TotalPopulation), popHigher: toNum(c.PopulationHigher), popQual: toNum(c.TotalPopulationWithQualifier),
           ...psaImages(imgs), at: Date.now() };
}
async function psaCert(cert, env, ctx){
  if (!env.PSA_TOKEN) return json({ error: "Jeton PSA non configuré", noToken: true }, 400);
  const key = "psa:" + cert, hit = await cacheGet(key);
  if (hit != null) return new Response(hit, { headers: { "Content-Type": MIME.json } });
  const h = { ...UA, Authorization: "bearer " + env.PSA_TOKEN.trim() };
  let err;
  try {
    const r = await fetch(PSA_API + "GetByCertNumber/" + cert, { headers: h });
    if (r.status === 401 || r.status === 403) return json({ error: "Jeton PSA refusé : recrée-le sur psacard.com/publicapi et remets-le dans Cloudflare (PSA_TOKEN)." }, 502);
    if (r.status === 429) return json({ error: "Limite PSA atteinte (100 recherches par jour) : réessaie demain.", quota: true }, 429);
    if (r.status === 404) return json({ error: "Certificat introuvable chez PSA : vérifie le numéro." }, 404);
    if (!r.ok) throw new Error("HTTP " + r.status);
    const d = validJSON(await r.text());
    if (!d) throw new Error("réponse illisible (format changé ?)");
    if (d.IsValidRequest === false || !(d.PSACert || d.psaCert))
      return json({ error: /no data|not found|invalid/i.test(d.ServerMessage || "") || !d.ServerMessage ? "Certificat introuvable chez PSA : vérifie le numéro." : "PSA : " + d.ServerMessage }, 404);
    let imgs = null;
    try { const ri = await fetch(PSA_API + "GetImagesByCertNumber/" + cert, { headers: h }); if (ri.ok) imgs = validJSON(await ri.text()); } catch (e) {}
    const out = psaNorm(d, imgs, cert);
    if (!out) throw new Error("format changé : plus de fiche de certificat");
    const text = JSON.stringify(out);
    ctx.waitUntil(cachePut(key, text, 24 * 3600));
    return new Response(text, { headers: { "Content-Type": MIME.json } });
  } catch (e) { err = e.message; }
  const old = await staleGet(key);
  return old != null ? new Response(old, { headers: { "Content-Type": MIME.json, "X-CardScan-Stale": "1" } })
                     : json({ error: "PSA injoignable : " + err }, 502);
}

/* ---------- IA Claude ---------- */
async function modelCandidates(env, ctx){
  const out = (env.CARDSCAN_MODELS || "").split(",").filter(Boolean);
  const list = out.length ? out : [...MODELS_DEFAULT];
  try {
    let ids = await cacheGet("models");
    if (!ids) {
      const r = await fetch("https://api.anthropic.com/v1/models?limit=100", { headers: { "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" } });
      ids = JSON.stringify(((await r.json()).data || []).map(m => m.id));
      ctx.waitUntil(cachePut("models", ids, 86400));
    }
    const arr = JSON.parse(ids);
    for (const fam of ["haiku", "sonnet"]) { const m = arr.find(i => i.includes(fam) && !list.includes(i)); if (m) list.push(m); }
  } catch (e) {}
  return list;
}
/** Extrait l'objet JSON de la réponse IA, même entouré de texte, de ```json, de guillemets typographiques ou d'une virgule en trop. */
function parseAIJSON(text){
  const t = String(text || "").replace(/```(?:json)?/gi, "");
  for (let i = t.indexOf("{"); i !== -1; i = t.indexOf("{", i + 1)) {
    let depth = 0, inStr = false, esc = false, end = -1;
    for (let k = i; k < t.length; k++) {
      const ch = t[k];
      if (inStr) { if (esc) esc = false; else if (ch === "\\") esc = true; else if (ch === '"') inStr = false; continue; }
      if (ch === '"') inStr = true; else if (ch === "{") depth++; else if (ch === "}" && --depth === 0) { end = k; break; }
    }
    const chunk = end === -1 ? t.slice(i) + "}" : t.slice(i, end + 1);
    for (const c of [chunk, chunk.replace(/[\u201c\u201d]/g, '"').replace(/,\s*([}\]])/g, "$1")]) {
      try { const o = JSON.parse(c); if (o && typeof o === "object" && !Array.isArray(o)) return o; } catch (e) {}
    }
  }
  return null;
}
/** Appelle Claude ; si un modèle est indisponible ou répond mal, essaie le suivant. Renvoie { out } ou { fail: Response }. */
async function claude(content, maxTokens, parse, extra, env, ctx){
  let last = null;
  for (const model of await modelCandidates(env, ctx)) {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model, max_tokens: maxTokens, messages: [{ role: "user", content }], ...extra }),
    });
    if (r.ok) {
      const resp = await r.json();
      const o = parse(resp);
      if (o) return { out: { ...o, model } };
      last = [502, "Réponse IA illisible (" + model + ", arrêt : " + resp.stop_reason + ") : " + aiText(resp).slice(0, 300)];
      continue;                                    // on tente le modèle suivant
    }
    const detail = await r.text();
    last = [r.status, detail];
    if (r.status === 404 || (r.status === 400 && /model/i.test(detail))) continue;
    break;
  }
  const [code, detail] = last || [502, ""];
  const low = detail.toLowerCase();
  if (/^Réponse IA illisible/.test(detail)) return { fail: json({ error: detail }, 502) };
  const msg = code === 401 ? "Clé API refusée : vérifie-la dans Cloudflare."
    : /credit|billing/.test(low) ? "Crédit API épuisé : ajoute du crédit sur console.anthropic.com."
    : code === 400 && /web search/.test(low) ? "La recherche web est désactivée sur ton compte API : active-la sur console.anthropic.com."
    : code === 429 ? "Limite de ton compte API Claude atteinte (trop de demandes ou de texte en une minute) : réessaie dans une minute."
    : code === 529 ? "Service saturé, réessaie dans quelques secondes." : "Erreur API " + code;
  return { fail: json({ error: msg, detail: detail.slice(0, 200) }, code) };
}
const aiText = resp => (resp.content || []).filter(b => b.type === "text").map(b => b.text).join("");
async function identify(req, env, ctx){
  if (!env.ANTHROPIC_API_KEY) return json({ error: "Aucune clé API Claude configurée dans Cloudflare." }, 400);
  const body = await req.json().catch(() => ({}));
  const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/s.exec(body.image || "");
  if (!m) return json({ error: "Image manquante" }, 400);
  const mode = ["slab", "sealed"].includes(body.mode) ? body.mode : "card";
  const prompt = mode === "slab" ? PROMPTS.SLAB_PROMPT : mode === "sealed" ? PROMPTS.SEALED_PROMPT : PROMPTS.AI_PROMPT;
  const { out, fail } = await claude([{ type: "image", source: { type: "base64", media_type: m[1], data: m[2] } }, { type: "text", text: prompt }],
    mode === "sealed" ? 2000 : 1024, resp => parseAIJSON(aiText(resp)), {}, env, ctx);
  return fail || json(out);
}

/* ---------- PSA : population par nom de carte ----------
   Claude cherche sur le web la fiche PSA de la carte (son identifiant), puis l'API officielle PSA donne la population. */
/** Identifiant de la carte dans une adresse PSA (les pages /pop/ portent un identifiant de série, pas de carte). */
function psaSpecId(u){
  const m = /^https:\/\/(?:www\.)?psacard\.com\/(?:auctionprices\/[^?#]*|spec\/psa)\/(\d{5,9})(?:[/?#]|$)/i.exec(String(u || ""));
  return m ? m[1] : null;
}
function psaPopNorm(d, spec){
  const p = d && d.PSAPop;
  if (!p || typeof p !== "object" || !("Total" in p || "Grade10" in p)) return null;
  const grades = {};
  for (const g of ["10", "9", "8_5", "8", "7_5", "7", "6_5", "6", "5_5", "5", "4_5", "4", "3_5", "3", "2_5", "2", "1_5", "1"]) {
    const n = toNum(p["Grade" + g]);
    if (n != null) grades[g.replace("_", ".")] = n + (toNum(p["Grade" + g + "Q"]) || 0);
  }
  return { specId: String(spec), desc: d.Description || "", total: toNum(p.Total), grades, at: Date.now() };
}
async function psaPop(spec, env, ctx){
  if (!env.PSA_TOKEN) return { error: "Jeton PSA non configuré" };
  const key = "psapop:" + spec, hit = await cacheGet(key);
  if (hit != null) return { pop: JSON.parse(hit) };
  try {
    const r = await fetch("https://api.psacard.com/publicapi/pop/GetPSASpecPopulation/" + spec, { headers: { ...UA, Authorization: "bearer " + env.PSA_TOKEN.trim() } });
    if (!r.ok) return { error: r.status === 401 || r.status === 403 ? "Jeton PSA refusé" : r.status === 429 ? "Limite PSA atteinte (100 par jour)" : "PSA : erreur " + r.status };
    const pop = psaPopNorm(validJSON(await r.text()), spec);
    if (!pop) return { error: "PSA n'a pas renvoyé de population pour cette carte" };
    ctx.waitUntil(cachePut(key, JSON.stringify(pop), 24 * 3600));
    return { pop };
  } catch (e) { return { error: "PSA injoignable : " + e.message }; }
}
/** Réponse IA + adresses réellement vues dans la recherche web → fiche prête à afficher (null si illisible). */
function popResult(resp){
  const urls = (resp.content || []).filter(b => b.type === "web_search_tool_result" && Array.isArray(b.content)).flatMap(b => b.content.map(r => r.url));
  const a = parseAIJSON(aiText(resp));
  if (!a) return null;
  const spec = psaSpecId(a.psaUrl);
  const src = /^https:\/\//.test(a.source || "") && urls.includes(a.source) ? a.source : null;
  let web = { psa10: toNum(a.psa10), psa9: toNum(a.psa9), total: toNum(a.total), source: src, date: String(a.date || "").slice(0, 40) };
  if (!src || [web.psa10, web.psa9, web.total].every(v => v == null)) web = null;    // un chiffre sans page source vérifiable n'est pas affiché
  return { name: String(a.name || "").slice(0, 160), specId: spec, confirmed: !!spec && urls.some(u => psaSpecId(u) === spec), web, remark: String(a.remark || "").slice(0, 240) };
}
async function psaFind(req, env, ctx){
  const body = await req.json().catch(() => ({}));
  const q = String(body.q || "").replace(/[«»"{}\\]/g, " ").replace(/\s+/g, " ").trim().slice(0, 90);
  if (q.length < 3) return json({ error: "Écris le nom et le numéro de la carte." }, 400);
  const key = "psafind:" + q.toLowerCase(), hit = await cacheGet(key);
  let out = hit != null ? JSON.parse(hit) : null;
  if (!out) {
    if (!env.ANTHROPIC_API_KEY) return json({ error: "Aucune clé API Claude configurée dans Cloudflare.", noKey: true }, 400);
    const r = await claude([{ type: "text", text: PROMPTS.POP_PROMPT.replace("{{Q}}", () => q) }], 1500, popResult,
      { tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 1 }] }, env, ctx);
    if (r.fail) return r.fail;
    out = r.out;
    if (out.confirmed) ctx.waitUntil(cachePut(key, JSON.stringify(out), 30 * 86400));   // la même carte ne coûte pas deux recherches
  }
  const p = out.specId ? await psaPop(out.specId, env, ctx) : {};
  return json({ ...out, pop: p.pop || null, popError: p.error || null });
}

/* ---------- état des sources ---------- */
async function health(env, ctx){
  const timed = async (fn) => { const t0 = Date.now(); try { const [st, msg] = await fn(); return [st, msg, Date.now() - t0]; }
                                 catch (e) { return ["err", "injoignable : " + String(e.message || e).slice(0, 80), Date.now() - t0]; } };
  const get = async (url, h) => { const r = await fetch(url, { headers: { ...UA, ...(h || {}) } }); if (!r.ok) throw new Error("erreur " + r.status); return r.json(); };
  const checks = {
    "TCGdex (Pokémon)": async () => { const d = await get("https://api.tcgdex.net/v2/fr/cards/sv03.5-199");
      return !d.name ? ["err", "format changé : plus de nom de carte"] : !("pricing" in d) ? ["warn", "fonctionne, mais les prix ne sont plus fournis"] : ["ok", "cartes et prix OK"]; },
    "optcgapi (One Piece)": async () => { let d = await get("https://optcgapi.com/api/sets/card/OP01-001/"); d = Array.isArray(d) ? d : [d];
      return d[0] && (d[0].card_name || d[0].name) ? ["ok", "cartes One Piece OK"] : ["err", "format changé : plus de nom de carte"]; },
    "tcgcsv (scellé)": async () => { const l = csvList(await get(TCGCSV + "categories")) || [];
      return l.some(c => c.categoryId === 3) ? ["ok", "catalogue du scellé OK"] : ["err", "format changé : catégories introuvables"]; },
    "PSA (certificats)": async () => env.PSA_TOKEN ? ["ok", "jeton configuré (non testé ici pour ne pas user le quota de 100/jour)"] : ["off", "jeton non configuré"],
    "Taux $→€": async () => { const r = await fxRate(ctx); return r ? ["ok", `1 $ = ${r.toFixed(3)} €`] : ["err", "taux indisponible"]; },
    "IA Claude": async () => {
      if (!env.ANTHROPIC_API_KEY) return ["off", "clé non configurée"];
      const r = await fetch("https://api.anthropic.com/v1/models?limit=100", { headers: { "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" } });
      if (r.status === 401) return ["err", "clé refusée"];
      const ids = ((await r.json()).data || []).map(m => m.id);
      const mine = MODELS_DEFAULT.find(m => ids.includes(m));
      if (mine) return ["ok", "modèle " + mine];
      const alt = (await modelCandidates(env, ctx)).slice(MODELS_DEFAULT.length);
      return alt.length ? ["warn", "modèle retiré, remplacé par " + alt[0]] : ["err", "aucun modèle compatible"];
    },
  };
  const names = Object.keys(checks);
  const res = await Promise.all(names.map(n => timed(checks[n])));
  return json({ checks: names.map((n, i) => ({ name: n, status: res[i][0], msg: res[i][1], ms: res[i][2] })), stale: {}, at: Date.now() });
}

/* ---------- routeur ---------- */
const TCG_PATH = /^\/api\/tcgdex\/((?:fr|en|ja)\/(?:cards|sets|series)(?:\/[\w.\-]+)?)$/;
const OP_PATH = /^\/api\/optcg\/((?:sets|decks|promos)\/card\/[A-Z0-9\-]+\/|(?:sets|decks)\/[A-Za-z0-9\-]+\/|allSetCards\/|allSTCards\/|allSets\/|allDecks\/)$/;

export { parseAIJSON, psaNorm };
export default {
  async fetch(req, env, ctx){
    const url = new URL(req.url), path = url.pathname;

    if (!path.startsWith("/api/")) {                        // fichiers de l'app
      const name = path === "/" ? "index.html" : path.slice(1);
      const a = ASSETS[name];
      if (!a) return new Response("Introuvable", { status: 404 });
      const ext = name.split(".").pop();
      const body = a.b64 ? Uint8Array.from(atob(a.data), c => c.charCodeAt(0)) : a.data;
      return new Response(body, { headers: { "Content-Type": MIME[ext] || "application/octet-stream", "Cache-Control": "no-cache",
        "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" } });
    }

    if (!env.ACCESS_CODE) return json({ error: "ACCESS_CODE n'est pas configuré dans Cloudflare (Settings → Variables and Secrets)." }, 500);
    const token = await sha256("cardscan:" + env.ACCESS_CODE);

    if (path === "/api/login" && req.method === "POST") {
      const { code } = await req.json().catch(() => ({}));
      await new Promise(r => setTimeout(r, 400));          // freine les essais en rafale
      // espaces en trop (clavier du téléphone, secret copié-collé) ignorés des deux côtés
      const norm = s => String(s || "").normalize("NFC").trim();
      if (!norm(code) || norm(code) !== norm(env.ACCESS_CODE)) return json({ error: "Code incorrect" }, 401, { "X-CardScan-Auth": "1" });
      return json({ ok: true }, 200, { "Set-Cookie": `cs_auth=${token}; Path=/; Max-Age=31536000; HttpOnly; Secure; SameSite=Strict` });
    }
    if (getCookie(req, "cs_auth") !== token) return json({ error: "Code d'accès requis", auth: true }, 401, { "X-CardScan-Auth": "1" });

    try {
      if (path === "/api/config") return json({ ai: !!env.ANTHROPIC_API_KEY, psa: !!env.PSA_TOKEN, hosted: true });
      if (path === "/api/key") return json({ error: "En ligne, la clé se règle dans Cloudflare (secret ANTHROPIC_API_KEY)." }, 400);
      if (path === "/api/identify" && req.method === "POST") return await identify(req, env, ctx);
      if (path === "/api/psa/find" && req.method === "POST") return await psaFind(req, env, ctx);
      if (path === "/api/fx") { const r = await fxRate(ctx); return json({ USD_EUR: r }, r ? 200 : 502); }
      if (path === "/api/health") return await health(env, ctx);
      let m;
      if ((m = TCG_PATH.exec(path))) { const k = m[1] + url.search; return await relay("tcgdex:" + k, "https://api.tcgdex.net/v2/" + k, ttlFor(k), ctx); }
      if ((m = OP_PATH.exec(path))) return await relay("optcg:" + m[1], "https://optcgapi.com/api/" + m[1], ttlFor(m[1]), ctx);
      if ((m = /^\/api\/psa\/cert\/(\d{5,10})$/.exec(path))) return await psaCert(m[1], env, ctx);
      if ((m = /^\/api\/sealed\/groups\/([a-z\-]+)$/.exec(path))) return await sealedGroups(m[1], ctx);
      if ((m = /^\/api\/sealed\/(\d+)\/(\d+)$/.exec(path))) return await sealedProducts(m[1], m[2], ctx);
    } catch (e) {
      return json({ error: "Erreur : " + (e.message || e) }, 502);
    }
    return json({ error: "Introuvable" }, 404);
  },
};
