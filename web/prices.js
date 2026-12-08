/* Card Scan · prices.js — Prix : Cardmarket (TCGdex), TCGplayer (optcgapi, tcgcsv), taux $→€ */

/* ---------- Prix (Cardmarket via TCGdex, TCGplayer via optcgapi) ---------- */
let fxUSD = null, fxApprox = false;
function fmtEUR(v){ return v == null ? "—" : Number(v).toLocaleString("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: v < 10 ? 2 : 0 }); }
async function getFx(){
  if (fxUSD) return fxUSD;
  try { const d = await (await fetch("/api/fx")).json(); if (d.USD_EUR) { fxUSD = d.USD_EUR; return fxUSD; } } catch (e) {}
  fxApprox = true; return 0.9;
}
function cmValue(cm, kind){
  if (!cm) return null;
  const sfx = kind === "holo" ? "-holo" : "";
  for (const k of ["trend", "avg30", "avg7", "avg"]) { const v = cm[k + sfx]; if (typeof v === "number" && v > 0) return v; }
  return null;
}
async function fetchPrice(ref, kind = "normal"){
  if (!ref) return null;
  if (ref.src === "tcgdex") {
    const d = await tcg(ref.lang + "/cards/" + encodeURIComponent(ref.id));
    const cm = d.pricing && d.pricing.cardmarket, hasHolo = cmValue(cm, "holo") != null;
    let v = cmValue(cm, kind);
    if (v == null && kind === "normal" && hasHolo) v = cmValue(cm, "holo");
    if (v != null) return { eur: v, src: "Cardmarket", hasHolo };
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
function renderValue(){
  const box = $("valueBox"); if (!box) return;
  if (!cur) { box.classList.add("hide"); return; }
  box.classList.remove("hide");
  if (cur.value != null) box.innerHTML = `💶 Valeur marché : <b>${fmtEUR(cur.value)}</b> <span class="mut">· ${esc(cur.valueSrc || "")}${fxApprox && cur.valueSrc === "TCGplayer" ? " (≈ taux $)" : ""}</span>`;
  else if (cur.ref) box.innerHTML = '<span class="mut">💶 Pas de prix marché pour cette carte : tu pourras saisir une valeur dans le Vault.</span>';
  else if (!isLoose(cur.grader)) box.innerHTML = '<span class="mut">💶 Carte gradée : saisis sa valeur estimée dans le Vault.</span>';
  else box.innerHTML = '<span class="mut">💶 Choisis la version de la carte (reconnaissance) pour obtenir son prix.</span>';
}
