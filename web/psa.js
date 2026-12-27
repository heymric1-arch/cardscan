/* Card Scan · psa.js — Fiche officielle PSA dans l'app : note, population, photos de la dalle.
   Utilise l'API publique PSA (jeton gratuit, 100 recherches par jour) via /api/psa/cert/<n°>.
   Les résultats sont gardés avec la carte (cur.psa) : rouvrir une carte ne consomme pas de recherche. */

const PSA_MAX_AGE = 7 * 86400e3;          // au-delà, on redemande la fiche (la pop évolue)
let psaBusy = "";

const titleCase = s => String(s || "").toLowerCase().replace(/(^|[\s\-\/(])([a-zà-ÿ])/g, (m, a, b) => a + b.toUpperCase());
const fmtInt = n => n == null ? "—" : Number(n).toLocaleString("fr-FR");

function psaLang(brand){
  const b = String(brand || "").toUpperCase();
  if (/JAPAN/.test(b)) return "JP";
  if (/FRENCH|FRANCAIS|FRANÇAIS/.test(b)) return "FR";
  if (/GERMAN|ITALIAN|SPANISH|KOREAN|CHINESE|PORTUGUESE|DUTCH/.test(b)) return "";
  return /POKEMON|ONE PIECE|RIFTBOUND/.test(b) ? "EN" : "";
}
function psaGame(brand){
  const b = String(brand || "").toUpperCase();
  return /ONE PIECE/.test(b) ? "OnePiece" : /RIFTBOUND/.test(b) ? "Riftbound" : /POKEMON/.test(b) ? "Pokemon" : null;
}
function psaName(p){
  const v = p.variety && !/^(none|normal)$/i.test(p.variety) ? " " + titleCase(p.variety) : "";
  return (titleCase(p.subject) + (p.number ? " " + p.number : "") + v).trim();
}

/** Applique la fiche PSA à la carte en cours : la note officielle fait foi, le reste ne remplace que les champs vides. */
function applyPSA(p){
  cur.psa = p;
  if (/\d/.test(p.grade)) cur.grade = matchGrade("PSA", p.grade, p.gradeDesc);
  if (!cur.name && p.subject) cur.name = psaName(p);
  if (!cur.lang) cur.lang = psaLang(p.brand);
  const g = psaGame(p.brand); if (g) cur.game = g;
  if (!cur.set) cur.set = [titleCase(p.brand), p.year].filter(Boolean).join(" ");
  if (!cur.photo && p.front) cur.photo = p.front;
}

async function loadPSA(force){
  if (!cur || cur.grader !== "PSA" || !cur.cert) { renderPSA(); return; }
  const cert = cur.cert;
  if (!force && cur.psa && cur.psa.cert === cert && Date.now() - (cur.psa.at || 0) < PSA_MAX_AGE) { renderPSA(); return; }
  if (psaBusy === cert) return;
  psaBusy = cert; renderPSA("loading");
  try {
    const r = await fetch("/api/psa/cert/" + cert);
    const d = await r.json().catch(() => ({}));
    if (!cur || cur.cert !== cert) return;                       // l'utilisateur est passé à une autre carte
    if (!r.ok) { renderPSA(d.noToken ? "noToken" : { error: d.error || "Erreur " + r.status }); return; }
    applyPSA(d);
    const price = $("price").value;                               // ne pas effacer un prix en cours de saisie
    fillForm(); $("price").value = price; await saveHist();
    toast("Fiche PSA chargée ✅");
  } catch (e) {
    renderPSA({ error: "Serveur injoignable" });
  } finally { if (psaBusy === cert) psaBusy = ""; }
}

function renderPSA(state){
  const box = $("psaBox"); if (!box) return;
  if (!cur || cur.grader !== "PSA" || !cur.cert) { box.innerHTML = ""; return; }
  if (state === "loading") { box.innerHTML = '<div class="mut" style="margin-top:10px"><span class="spin"></span>Fiche PSA…</div>'; return; }
  if (state === "noToken") {
    box.innerHTML = `<div class="psaHint">Pour voir ici la note, la population et les photos de la dalle, ajoute ton jeton PSA gratuit :
      crée-le sur <b>psacard.com/publicapi</b>, puis mets-le dans Cloudflare en secret <b>PSA_TOKEN</b>.</div>`; return;
  }
  if (state && state.error) {
    box.innerHTML = `<div class="err" style="margin-top:10px;font-size:14px">${esc(state.error)}</div>
      <button class="ghost tiny" style="margin-top:6px" onclick="loadPSA(true)">🔄 Réessayer</button>`; return;
  }
  const p = cur.psa;
  if (!p || p.cert !== cur.cert) { box.innerHTML = ""; return; }
  const desc = [p.year, titleCase(p.brand), p.number ? "#" + p.number : "", titleCase(p.subject), p.variety ? titleCase(p.variety) : ""].filter(Boolean).join(" ");
  const pics = [p.front, p.back].filter(Boolean).map(u => `<img src="${esc(u)}" loading="lazy" onclick="viewPhoto('${esc(u)}')" alt="">`).join("");
  box.innerHTML = `
    ${pics ? `<div class="psaPics">${pics}</div>` : ""}
    <div class="psaGrid">
      <div><span>Note</span><b>${esc(p.grade || "—")}</b></div>
      <div><span>Population</span><b>${fmtInt(p.pop)}</b></div>
      <div><span>Pop plus haute</span><b>${fmtInt(p.popHigher)}</b></div>
    </div>
    <div class="psaDesc">${esc(desc)}</div>
    <div class="mut" style="font-size:12px;margin-top:6px">Fiche officielle du ${new Date(p.at).toLocaleDateString("fr-FR")}
      · <a href="#" onclick="loadPSA(true);return false">actualiser</a></div>`;
}
