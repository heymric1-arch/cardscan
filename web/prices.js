/* Card Scan · prices.js — Prix : Cardmarket (TCGdex), TCGplayer (optcgapi, tcgcsv), taux $→€ */

/* ---------- Prix (Cardmarket via TCGdex, TCGplayer via optcgapi) ---------- */
let fxUSD = null, fxApprox = false;
function fmtEUR(v){ return v == null ? "—" : Number(v).toLocaleString("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: v < 10 ? 2 : 0 }); }
async function getFx(){
  if (fxUSD) return fxUSD;
  try { const d = await (await fetch("/api/fx")).json(); if (d.USD_EUR) { fxUSD = d.USD_EUR; return fxUSD; } } catch (e) {}
  fxApprox = true; return 0.9;
}
/* Les chiffres Cardmarket relayés par TCGdex sont parfois aberrants (ex. tendance à 0,02 € pour une carte à 60 €).
   On écarte la tendance si elle est très loin des moyennes, et on signale un prix peu fiable si les chiffres divergent trop. */
function median(a){ const b = [...a].sort((x, y) => x - y), m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; }
function cmPick(cm, kind){
  if (!cm) return null;
  const sfx = kind === "holo" ? "-holo" : "", num = k => { const v = cm[k + sfx]; return typeof v === "number" && v > 0 ? v : null; };
  const trend = num("trend"), avgs = ["avg30", "avg7", "avg1", "avg"].map(num).filter(v => v != null);
  const all = trend != null ? [trend, ...avgs] : avgs;
  if (!all.length) return null;
  const med = median(all);
  let eur, doubtful = false;
  if (trend != null && (avgs.length < 2 || (trend >= med / 3 && trend <= med * 3))) eur = trend;
  else { eur = avgs.length ? median(avgs) : trend; doubtful = trend != null; }
  if (all.length >= 2 && Math.max(...all) / Math.min(...all) > 4) doubtful = true;
  return { eur: Math.round(eur * 100) / 100, doubtful };
}
function cmValue(cm, kind){ const r = cmPick(cm, kind); return r ? r.eur : null; }
async function fetchPrice(ref, kind = "normal"){
  if (!ref) return null;
  if (ref.src === "tcgdex") {
    const d = await tcg(ref.lang + "/cards/" + encodeURIComponent(ref.id));
    const cm = d.pricing && d.pricing.cardmarket, hasHolo = cmValue(cm, "holo") != null;
    let r = cmPick(cm, kind);
    if (r == null && kind === "normal" && hasHolo) r = cmPick(cm, "holo");
    if (r != null) return { eur: r.eur, src: r.doubtful ? "Cardmarket ⚠️ prix peu fiable" : "Cardmarket", hasHolo, doubtful: r.doubtful };
    const tp = d.pricing && d.pricing.tcgplayer;
    const o = tp && Object.values(tp).find(x => x && typeof x === "object" && x.marketPrice);
    if (o) return { eur: o.marketPrice * await getFx(), src: "TCGplayer", hasHolo };
    return { eur: null, src: "", hasHolo };
  }
  if (ref.src === "tcgcsv") {
    const r = await fetch(`/api/sealed/${ref.cat}/${ref.group}`); if (!r.ok) return null;
    const it = (await r.json()).find(p => String(p.id) === String(ref.pid));
    return it && it.usd ? { eur: it.usd * await getFx(), src: "TCGplayer" } : { eur: null, src: "" };
  }
  if (ref.src === "optcg") {
    const list = await opFetch(ref.kind + "/card/" + encodeURIComponent(ref.code) + "/");
    const it = list.find(x => String(pick(x, ["card_image_id"])) === ref.imgId) || list[0];
    const usd = parseFloat(pick(it, ["market_price", "inventory_price"]));
    return usd ? { eur: usd * await getFx(), src: "TCGplayer" } : { eur: null, src: "" };
  }
  return null;
}
/* ---------- décote selon l'état (cartes loose) : les prix Cardmarket/TCGplayer sont des prix d'état Near Mint ---------- */
const COND_DEFAULT = { MT: 100, NM: 100, EX: 85, GD: 70, LP: 60, PL: 45, PO: 20 };
/* v27 enregistrait toute la grille : on retire les valeurs égales aux anciens défauts pour que les nouveaux s'appliquent */
const COND_OLD = { MT: 100, NM: 100, EX: 85, GD: 70, LP: 60, PL: 45, PO: 30 };
function condOverrides(){
  let o = {};
  try { o = JSON.parse(localStorage.getItem("condFactors") || "{}") || {}; } catch (e) {}
  try {
    if (!localStorage.getItem("condMigr28")) {
      for (const k of Object.keys(o)) if (o[k] === COND_OLD[k]) delete o[k];
      localStorage.setItem("condFactors", JSON.stringify(o)); localStorage.setItem("condMigr28", "1");
    }
  } catch (e) {}
  return o;
}
function condFactors(){
  return { ...COND_DEFAULT, ...condOverrides() };
}
function condFactor(x){
  if (!x || !isLoose(x.grader)) return 1;
  const f = condFactors()[x.grade];
  return typeof f === "number" && f >= 0 ? f / 100 : 1;
}
function adjValue(x, v){ return v == null ? null : Math.round(v * condFactor(x) * 100) / 100; }
function setCondFactor(code, val){
  const o = condOverrides(), p = parseFloat(String(val).replace(",", "."));
  if (isNaN(p) || p === COND_DEFAULT[code]) delete o[code]; else o[code] = Math.max(0, Math.min(200, p));
  try { localStorage.setItem("condFactors", JSON.stringify(o)); } catch (e) {}
  renderCondSettings(); renderValue();
  if (typeof renderVault === "function" && !$("tabVault").classList.contains("hide")) renderVault();
  if (typeof snapshot === "function") snapshot();
}
function resetCondFactors(){ try { localStorage.removeItem("condFactors"); } catch (e) {} renderCondSettings(); renderValue(); if (typeof snapshot === "function") snapshot(); }
function renderCondSettings(){
  const box = $("condBox"); if (!box) return;
  const f = condFactors();
  box.innerHTML = CONDITIONS.map(([k, n]) => `<label class="condCell"><span>${k}<small> ${esc(n)}</small></span>
      <span class="row" style="gap:4px;align-items:center"><input inputmode="decimal" value="${f[k]}" onchange="setCondFactor('${k}', this.value)" style="width:64px;text-align:right"> %</span></label>`).join("");
}

function renderValue(){
  const box = $("valueBox"); if (!box) return;
  if (!cur) { box.classList.add("hide"); return; }
  box.classList.remove("hide");
  if (cur.value != null) {
    const manual = cur.valueSrc === "ta valeur", f = manual ? 1 : condFactor(cur), v = manual ? cur.value : adjValue(cur, cur.value);
    box.innerHTML = `💶 Valeur ${f !== 1 ? "en état " + esc(cur.grade) : "marché"} : <b>${fmtEUR(v)}</b> <span class="mut">· ${esc(cur.valueSrc || "")}${fxApprox && cur.valueSrc === "TCGplayer" ? " (≈ taux $)" : ""}</span>` +
      (f !== 1 ? `<br><span class="mut" style="font-size:12px">Prix Near Mint ${fmtEUR(cur.value)} × ${Math.round(f * 100)} % (réglable dans ⚙️ Réglages → Prix selon l'état)</span>` : "");
  }
  else if (cur.ref) box.innerHTML = '<span class="mut">💶 Pas de prix marché pour cette carte : tu pourras saisir une valeur dans le Vault.</span>';
  else if (!isLoose(cur.grader)) box.innerHTML = '<span class="mut">💶 Carte gradée : saisis sa valeur estimée dans le Vault.</span>';
  else box.innerHTML = '<span class="mut">💶 Choisis la version de la carte (reconnaissance) pour obtenir son prix.</span>';
}
