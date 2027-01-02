/* Card Scan · core.js — Outils communs, gradations, base de données locale (IndexedDB) */

const APP_VERSION = "39";
const $ = id => document.getElementById(id);

/* ---------- Journal des erreurs (bloc 🐞 du Vault) ---------- */
function getErrLog(){ try { return JSON.parse(localStorage.getItem("errLog") || "[]"); } catch (e) { return []; } }
function logError(where, e){
  const msg = (e && (e.message || e.reason || e)) + "";
  const stack = e && e.stack ? String(e.stack).split("\n").slice(0, 3).join(" | ") : "";
  const l = getErrLog();
  const last = l[0];
  if (last && last.where === where && last.msg === msg && Date.now() - last.t < 5000) return;   // pas de doublon en rafale
  l.unshift({ t: Date.now(), where, msg: msg.slice(0, 300), stack: stack.slice(0, 400), v: APP_VERSION });
  try { localStorage.setItem("errLog", JSON.stringify(l.slice(0, 50))); } catch (err) {}
  if (typeof renderErrLog === "function") renderErrLog();
}
window.addEventListener("error", ev => logError("js " + ((ev.filename || "").split("/").pop() || "") + ":" + (ev.lineno || ""), ev.error || ev.message));
window.addEventListener("unhandledrejection", ev => logError("promesse", ev.reason));
// toute réponse en erreur (5xx) ou coupure réseau d'un appel /api/ est notée
const _fetch = window.fetch.bind(window);
window.fetch = async (url, opts) => {
  const path = String(url).replace(location.origin, "");
  try {
    const r = await _fetch(url, opts);
    if (r.status === 401 && r.headers.get("X-CardScan-Auth") && path !== "/api/login") showLogin();
    if (r.status >= 500 && path.startsWith("/api/")) {
      let detail = ""; try { detail = (await r.clone().json()).error || ""; } catch (e) {}
      logError("api " + path.split("?")[0].slice(0, 60), "HTTP " + r.status + (detail ? " · " + detail : ""));
    }
    return r;
  } catch (e) {
    if (path.startsWith("/api/")) logError("api " + path.split("?")[0].slice(0, 60), "serveur injoignable (" + e.message + ")");
    throw e;
  }
};
function renderErrLog(){
  const box = $("errLog"); if (!box) return;
  const l = getErrLog();
  box.innerHTML = l.length ? l.slice(0, 12).map(x => `<div class="elog"><span class="mut">${new Date(x.t).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</span> <b>${esc(x.where)}</b><br>${esc(x.msg)}</div>`).join("")
    + (l.length > 12 ? `<div class="mut" style="font-size:12px">… et ${l.length - 12} plus ancienne(s) (incluses dans la copie)</div>` : "")
    : '<div class="mut">Aucune erreur ✅</div>';
}
async function copyErrLog(){
  const l = getErrLog();
  const txt = `Card Scan v${APP_VERSION} · ${navigator.userAgent}\n` + l.map(x => `[${new Date(x.t).toISOString()}] v${x.v} ${x.where} : ${x.msg}${x.stack ? "\n   " + x.stack : ""}`).join("\n");
  try { await navigator.clipboard.writeText(txt); toast("Journal copié : colle-le dans la conversation"); }
  catch (e) { prompt("Copie ce texte :", txt); }
}
function clearErrLog(){ if (confirm("Vider le journal des erreurs ?")) { try { localStorage.removeItem("errLog"); } catch (e) {} renderErrLog(); } }
function esc(s){ return String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[c])); }
function toast(t){ const el = $("toast"); el.textContent = t; el.style.display = "block"; clearTimeout(el._t); el._t = setTimeout(() => el.style.display = "none", 2400); }
function enable(a, url){ a.href = url; a.classList.remove("off"); }
function disable(a){ a.removeAttribute("href"); a.classList.add("off"); }

/* ---------- Gradations ---------- */
const NUM = ["10","9.5","9","8.5","8","7.5","7","6.5","6","5.5","5","4.5","4","3.5","3","2.5","2","1.5","1"];
const CONDITIONS = [["MT","Mint"],["NM","Near Mint"],["EX","Excellent"],["GD","Good"],["LP","Light Played"],["PL","Played"],["PO","Poor"]];
const google = (g, c) => "https://www.google.com/search?q=" + encodeURIComponent(g + " vérification certificat " + c);
const GRADERS = {
  PSA:   { color:"#e2232e", grades:NUM, lookup:c => "https://www.psacard.com/cert/" + c + "/psa", direct:true },
  CGC:   { color:"#2f6fe4", grades:["10 Perfect","10 Pristine", ...NUM], lookup:c => "https://www.cgccards.com/certlookup/" + c + "/", direct:true },
  BGS:   { label:"Beckett", color:"#a8a9ad", grades:["10 Black Label","10 Pristine", ...NUM], lookup:c => "https://www.beckett.com/grading/card-lookup",
           hint:"Beckett n'a pas d'accès automatique : le n° est copié, colle-le dans « Serial number » (choisis BGS) sur la page Beckett." },
  PCA:   { color:"#1d4ed8", grades:["10+", ...NUM], lookup:c => google("PCA grading", c) },
  Aura:  { label:"Collect Aura", color:"#8b5cf6", grades:NUM, lookup:c => google("Collect Aura", c) },
  CCC:   { color:"#0ea5a4", grades:NUM, lookup:c => google("CCC grading", c) },
  SGC:   { color:"#111827", grades:NUM, lookup:c => google("SGC", c) },
  TAG:   { color:"#f59e0b", grades:NUM, lookup:c => google("TAG grading", c) },
  Autre: { color:"#64748b", grades:NUM, lookup:c => google("carte gradée", c) },
  Loose: { color:"#3b82f6", grades:CONDITIONS.map(c => c[0]), loose:true },
  Sealed: { label:"Scellé", color:"#f59e0b", grades:["Booster","Blister","Tripack","ETB","Display","Demi-display","Coffret","Bundle","Tin","Autre"], sealed:true, hidden:true }
};
const gLabel = g => (GRADERS[g] && GRADERS[g].label) || g;
const isLoose = g => !!(GRADERS[g] && GRADERS[g].loose);
function condName(code){ const c = CONDITIONS.find(x => x[0] === code); return c ? c[1] : code; }
const isSealed = g => !!(GRADERS[g] && GRADERS[g].sealed);
function gradeText(x){ return isLoose(x.grader) || isSealed(x.grader) ? x.grade : gLabel(x.grader) + " " + x.grade; }

let grader = "PSA";
try { grader = localStorage.getItem("cardGrader") || "PSA"; } catch (e) {}
if (!GRADERS[grader]) grader = "PSA";

function renderChips(){
  $("graderChips").innerHTML = Object.keys(GRADERS).filter(g => !GRADERS[g].hidden && !GRADERS[g].loose).map(g =>
    `<button class="chip ${g === grader ? "on" : ""}" style="--gc:${GRADERS[g].color}" onclick="pickGrader('${g}')">${esc(gLabel(g))}</button>`).join("");
}
function fillGrades(g, keep){
  const G = GRADERS[g];
  $("grade").innerHTML = G.grades.map(v => `<option value="${esc(v)}">${esc(G.loose ? v + " · " + condName(v) : v)}</option>`).join("");
  $("gradeLbl").textContent = G.loose ? "État" : "Note " + gLabel(g);
  if (keep && G.grades.includes(keep)) $("grade").value = keep;
  else $("grade").value = G.loose ? "NM" : "10";
}
function applyGraderUI(){
  const G = GRADERS[grader];
  document.documentElement.style.setProperty("--gc", G.color);
  $("slabInput").classList.toggle("hide", !!G.loose);
  $("slabManual").classList.toggle("hide", !!G.loose);
  $("looseInput").classList.toggle("hide", !G.loose);
  $("certCard").classList.toggle("hide", !!G.loose);
  $("popFind").classList.toggle("hide", grader !== "PSA" && !G.loose);
  $("modeSlab").classList.toggle("on", !G.loose);
  $("modeLoose").classList.toggle("on", !!G.loose);
  $("bigScanSub").textContent = G.loose ? "prends la carte en photo : l'app la reconnaît"
    : typeof nativeScanner === "function" && nativeScanner() ? "scanner Android : vise le code-barres " + gLabel(grader)
    : "BarcodeDetector" in window ? "vise le code-barres de l'étiquette " + gLabel(grader) : "prends la dalle en photo";
  updateRecoUI();
  $("slab").classList.toggle("loose", !!G.loose);
  $("slabLabel").classList.toggle("loose", !!G.loose);
  renderChips();
}
/* Carte gradée / carte brute : on retient la dernière société de gradation choisie */
function setScanMode(m){
  if (m === "loose") { if (!isLoose(grader)) pickGrader("Loose"); return; }
  if (!isLoose(grader)) return;
  let g = "PSA"; try { g = localStorage.getItem("slabGrader") || "PSA"; } catch (e) {}
  pickGrader(GRADERS[g] && !GRADERS[g].loose ? g : "PSA");
}
function pickGrader(g){
  if (!isLoose(g)) { try { localStorage.setItem("slabGrader", g); } catch (e) {} }
  if (scanning) stopScan();
  grader = g;
  try { localStorage.setItem("cardGrader", g); } catch (e) {}
  if (cur && !cur.saved) {             // carte en cours pas encore liée à une autre gradation
    cur.grader = g; fillGrades(g, cur.grade); cur.grade = $("grade").value;
    if (isLoose(g)) cur.cert = "";
  } else { cur = null; fillGrades(g); }
  applyGraderUI(); fillForm(); $("msg").innerHTML = "";
}

/* ---------- Base de données locale (IndexedDB) ---------- */
let db;
function openDB(){
  return new Promise((res, rej) => {
    const r = indexedDB.open("psaScanner", 3);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains("history")) d.createObjectStore("history", { keyPath: "id" });
      if (!d.objectStoreNames.contains("vault")) d.createObjectStore("vault", { keyPath: "id" });
      if (!d.objectStoreNames.contains("snapshots")) d.createObjectStore("snapshots", { keyPath: "day" });
      if (!d.objectStoreNames.contains("sales")) d.createObjectStore("sales", { keyPath: "id" });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
function tx(store, mode, fn){
  return new Promise((res, rej) => {
    const t = db.transaction(store, mode), s = t.objectStore(store);
    const out = fn(s);
    t.oncomplete = () => res(out && out.result !== undefined ? out.result : undefined);
    t.onerror = () => rej(t.error);
  });
}
function markChange(store){
  if (store !== "vault" && store !== "sales") return;
  try { localStorage.setItem("bkChanges", String((+localStorage.getItem("bkChanges") || 0) + 1)); } catch (e) {}
}
const put = (store, obj) => { markChange(store); return tx(store, "readwrite", s => s.put(obj)); };
const putSilent = (store, obj) => tx(store, "readwrite", s => s.put(obj));      // mise à jour de prix : pas une « modification »
const del = (store, id) => { markChange(store); return tx(store, "readwrite", s => s.delete(id)); };
const clearStore = store => tx(store, "readwrite", s => s.clear());
function norm(x){ if (!x.grader) x.grader = "PSA"; if (x.game === undefined) x.game = "Pokemon"; return x; }
const all = async store => { const r = await tx(store, "readonly", s => s.getAll()); return store === "snapshots" || store === "sales" ? r : r.map(norm); };

/* ---------- Code d'accès (version en ligne) ---------- */
function showLogin(){
  const l = $("login"); if (!l || !l.classList.contains("hide")) return;
  l.classList.remove("hide"); setTimeout(() => $("loginCode").focus(), 100);
}
async function doLogin(){
  const code = $("loginCode").value;
  if (!code) return;
  $("loginErr").textContent = "";
  try {
    const r = await _fetch("/api/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) });
    if (!r.ok) { $("loginErr").textContent = (await r.json()).error || "Code incorrect"; return; }
    $("login").classList.add("hide"); $("loginCode").value = "";
    toast("Bienvenue 👋");
    if (typeof loadConfig === "function") loadConfig();
  } catch (e) { $("loginErr").textContent = "Connexion impossible : vérifie ta connexion internet."; }
}
function logout(){
  document.cookie = "cs_auth=; Max-Age=0; Path=/; Secure; SameSite=Strict";
  toast("Déconnecté"); setTimeout(() => location.reload(), 600);
}
