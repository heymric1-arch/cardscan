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

/* ---------- Population par nom de carte ---------- */
const PSA_PROMO = { "SM-P": "Japanese SM Promo", "SV-P": "Japanese SV Promo", "XY-P": "Japanese XY Promo", "BW-P": "Japanese Black & White Promo", "S-P": "Japanese S Promo" };
/** Mots de PSA : « Pikachu (BW-P 229) » → « Pikachu Japanese Black & White Promo 229 » ; « Mewtwo ex 101/109 » → « Mewtwo ex 101 ». */
function popWords(q){
  let s = " " + q.replace(/(\d)\s*\/\s*\d+/g, "$1").replace(/[()/#]/g, " ") + " ";
  for (const [k, v] of Object.entries(PSA_PROMO)) s = s.replace(new RegExp("\\s" + k + "\\s", "i"), " " + v + " ");
  return s.replace(/\s+/g, " ").trim().replace(/ (\d{1,2})$/, (m, n) => " " + n.padStart(3, "0"));      // PSA écrit #001
}
/** Recherche de PSA : la liste des cartes avec leur numéro (gratuit, sans IA). */
const popDirect = q => "https://www.psacard.com/auctionprices/search?q=" + encodeURIComponent(popWords(q));
let popRun = 0;
function showPopLink(){
  const q = $("popQ").value.trim(), box = $("popBox");
  if (q.length < 3) { $("popQ").focus(); return; }
  popRun++; $("popQ").blur();
  box.classList.remove("hide");
  box.innerHTML = `<div class="sectionT">📊 Population PSA</div><div class="psaDesc">${esc(q)}</div>${popLinks(q)}
    <div class="mut" style="font-size:13px;margin-top:8px">Dans la liste PSA, touche la carte qui a le bon numéro (souvent la première), puis « Population ».</div>
    <button id="popAI" class="ghost tiny" style="margin-top:10px" onclick="findPop()">✨ Afficher les chiffres ici (IA, payant)</button>`;
}
function popLinks(q, specId){
  const direct = specId ? "https://www.psacard.com/spec/psa/" + encodeURIComponent(specId) : popDirect(q);
  return `<div class="links" style="margin-top:12px">
    <a class="btn primary" target="_blank" rel="noopener" href="${esc(direct)}">${specId ? "🔎 Ouvrir la fiche PSA" : "🔎 Chercher sur PSA"}</a>
    <a class="btn" target="_blank" rel="noopener" href="https://www.google.com/search?q=${encodeURIComponent("site:psacard.com " + popWords(q))}">Autres résultats (Google)</a></div>`;
}
async function findPop(){
  const q = $("popQ").value.trim(), box = $("popBox");
  if (q.length < 3) { $("popQ").focus(); return; }
  const run = ++popRun;
  $("popQ").blur();
  box.classList.remove("hide");
  box.innerHTML = '<div class="mut"><span class="spin"></span>Recherche de la fiche PSA… (jusqu\'à une minute)</div>';
  let d;
  try {
    const r = await fetch("/api/psa/find", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ q }) });
    d = await r.json().catch(() => ({}));
    if (!r.ok) d = { error: d.error || "Erreur " + r.status };
  } catch (e) { d = { error: "Serveur injoignable" }; }
  if (run !== popRun) return;
  box.innerHTML = popHTML(q, d);
}
function popHTML(q, d){
  const links = popLinks(q, d.specId);
  if (d.error) return `<div class="err" style="font-size:14px">${esc(d.error)}</div>${links}`;
  const p = d.pop, n10 = p ? p.grades["10"] : d.web && d.web.psa10, n9 = p ? p.grades["9"] : d.web && d.web.psa9, tot = p ? p.total : d.web && d.web.total;
  const has = [n10, n9, tot].some(v => v != null);
  const low = p ? Object.entries(p.grades).filter(([g, n]) => +g < 9 && n > 0).sort((a, b) => b[0] - a[0]).map(([g, n]) => `PSA ${g} : ${fmtInt(n)}`).join(" · ") : "";
  const src = p ? `Population officielle PSA du ${new Date(p.at).toLocaleDateString("fr-FR")}`
    : has ? `Chiffres trouvés sur <a href="${esc(d.web.source)}" target="_blank" rel="noopener">${esc(d.web.source.split("/")[2].replace("www.", ""))}</a>${d.web.date ? ", " + esc(d.web.date) : ""} : la fiche PSA fait foi` : "";
  return `<div class="sectionT">📊 Population PSA</div>
    <div class="psaDesc">${esc((p && p.desc) || d.name || q)}</div>
    ${has ? `<div class="psaGrid"><div><span>PSA 10</span><b>${fmtInt(n10)}</b></div><div><span>PSA 9</span><b>${fmtInt(n9)}</b></div><div><span>Total gradé</span><b>${fmtInt(tot)}</b></div></div>` : ""}
    ${n10 != null && tot > 0 && n10 <= tot ? `<div style="margin-top:10px;font-size:14px">${Math.round(n10 / tot * 100)} % des exemplaires gradés ont eu 10.</div>` : ""}
    ${low ? `<div class="mut" style="font-size:13px;margin-top:6px">${low}</div>` : ""}
    ${src ? `<div class="mut" style="font-size:12px;margin-top:6px">${src}</div>` : ""}
    ${!has ? '<div class="mut" style="margin-top:8px">Pas de chiffres trouvés pour cette carte.</div>' : ""}
    ${!p && d.popError && d.specId ? `<div class="mut" style="font-size:12px;margin-top:4px">${esc(d.popError)}</div>` : ""}
    ${d.remark ? `<div class="mut" style="font-size:13px;margin-top:8px">⚠️ ${esc(d.remark)}</div>` : ""}
    <div class="mut" style="font-size:13px;margin-top:8px">${d.specId ? (d.confirmed ? "Vérifie que le nom et le numéro sont bien ceux de ta carte." : "⚠️ Fiche non confirmée : compare bien le nom et le numéro avec ta carte.") : "Fiche exacte non trouvée par l'IA : essaie le lien ci-dessous, ou le nom anglais avec le numéro."}</div>
    ${links}`;
}
