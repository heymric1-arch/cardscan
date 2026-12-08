/* =====================================================================
   Ventes : retrouver une carte (scan ou recherche dans le Vault),
   la marquer vendue avec son prix, suivre CA et bénéfice.
   ===================================================================== */
let salePeriod = "mois", sellMode = false, saleItem = null, saleExternal = null;
const PLATFORMS = ["eBay", "Cardmarket", "Vinted", "Leboncoin", "Main propre", "Autre"];

/* ---------- retrouver la carte scannée dans le Vault ---------- */
function refKey(r){ return !r ? "" : r.src === "tcgdex" ? "pk:" + r.id : r.src === "optcg" ? "op:" + r.code + "|" + (r.imgId || "") : r.src === "tcgcsv" ? "cs:" + r.pid : ""; }
async function findVaultMatch(c){
  if (!c) return null;
  const v = await all("vault");
  if (c.cert) { const m = v.find(x => x.cert && x.cert === c.cert && x.grader === c.grader); if (m) return m; }
  if (c.ref) { const k = refKey(c.ref), m = v.find(x => x.ref && refKey(x.ref) === k); if (m) return m; }
  if (c.name) { const n = normTxt(c.name), m = v.find(x => normTxt(x.name) === n && x.grader === c.grader); if (m) return m; }
  return null;
}
let matchTimer;
function checkSellMatch(){
  clearTimeout(matchTimer);
  matchTimer = setTimeout(async () => {
    const btn = $("sellBtn"); if (!btn) return;
    if (!cur) { btn.classList.add("hide"); return; }
    const m = await findVaultMatch(cur);
    btn.classList.remove("hide");
    btn.textContent = m ? "💰 Vendre (carte de ton Vault)" : "💰 Vendre (hors Vault)";
    btn.dataset.id = m ? m.id : "";
    if (sellMode && m) { sellMode = false; banner(false); openSale(m.id); }
  }, 350);
}
function sellFromScan(){
  const id = $("sellBtn").dataset.id;
  if (id) return openSale(id);
  // carte qui n'est pas dans le Vault : vente directe à partir du scan
  openSale(null, { grader: cur.grader, cert: cur.cert, name: cur.name, grade: cur.grade, lang: cur.lang, game: cur.game,
                   set: cur.set || "", photo: cur.photo, ref: cur.ref || null, price: null, qty: 1 });
}
function startSellScan(){
  sellMode = true; tab("Scan"); banner(true);
  toast("Scanne ou photographie la carte à vendre");
}
function banner(on){ const b = $("sellBanner"); if (b) b.classList.toggle("hide", !on); }
function cancelSellMode(){ sellMode = false; banner(false); }

/* ---------- recherche dans la collection ---------- */
async function renderSaleSearch(){
  const q = normTxt($("saleQ").value || "");
  const box = $("saleResults");
  if (!q) { box.innerHTML = ""; return; }
  const v = (await all("vault")).filter(x => normTxt([x.name, x.cert, x.set, gLabel(x.grader), x.grade].join(" ")).includes(q)).slice(0, 20);
  box.innerHTML = v.length ? v.map(x => `
    <div class="item" onclick="openSale('${esc(x.id)}')">
      ${thumb(x)}
      <div class="info"><div class="t">${esc(x.name || "(sans nom)")}</div>
        <div class="m">${badge(x)} ${x.cert ? "#" + esc(x.cert) : ""} ${x.price != null ? "· payé " + fmtEUR(x.price) : ""}${(x.qty || 1) > 1 ? " · ×" + x.qty : ""}</div></div>
      <span class="chev">›</span>
    </div>`).join("") : '<div class="mut" style="padding:8px 2px">Rien trouvé dans ton Vault.</div>';
}

/* ---------- fiche de vente ---------- */
async function openSale(id, external){
  saleItem = id ? (await all("vault")).find(x => x.id === id) : null;
  saleExternal = external || null;
  const x = saleItem || saleExternal; if (!x) return;
  const qty = x.qty || 1, today = dateVal(Date.now());
  $("sheetBody").innerHTML = `
    <div class="title">💰 Vendre</div>
    <div class="item" style="margin:8px 0">${thumb(x)}<div class="info"><div class="t">${esc(x.name || "(sans nom)")}</div>
      <div class="m">${badge(x)} ${x.cert ? "#" + esc(x.cert) : ""}${saleItem ? "" : ' · <span class="mut">pas dans ton Vault</span>'}</div></div></div>
    <label>Prix de vente${qty > 1 ? " (total)" : ""}</label>
    <input id="salePrice" inputmode="decimal" placeholder="€" oninput="salePreview()" style="font-size:22px;font-weight:700">
    ${qty > 1 ? `<label>Quantité vendue (sur ${qty})</label><input id="saleQty" inputmode="numeric" value="1" oninput="salePreview()">` : ""}
    ${saleItem ? "" : `<label>Prix d'achat (optionnel)</label><input id="saleCost" inputmode="decimal" placeholder="€" oninput="salePreview()">`}
    <div class="row">
      <div><label>Date</label><input id="saleDate" type="date" value="${today}"></div>
      <div><label>Où ?</label><select id="salePlat"><option value="">—</option>${PLATFORMS.map(p => `<option>${p}</option>`).join("")}</select></div>
    </div>
    <div id="salePrev" class="valueBox"></div>
    <button class="ok full" style="margin-top:12px;padding:16px;font-size:17px" onclick="confirmSale()">✅ Vendu !</button>`;
  $("sheet").classList.remove("hide");
  salePreview();
  setTimeout(() => $("salePrice") && $("salePrice").focus(), 150);
}
function num(v){ const p = parseFloat(String(v || "").replace(",", ".")); return isNaN(p) ? null : p; }
function saleCost(qtySold){
  if (saleItem) return saleItem.price != null ? saleItem.price * qtySold : null;
  return $("saleCost") ? num($("saleCost").value) : null;
}
function salePreview(){
  const price = num($("salePrice").value), qs = $("saleQty") ? Math.max(1, parseInt($("saleQty").value, 10) || 1) : 1;
  const cost = saleCost(qs), x = saleItem || saleExternal;
  const val = valueOf(x);
  let h = "";
  if (price == null) h = `<span class="mut">Entre le prix de vente${val != null ? ` · valeur marché : ${fmtEUR(val * qs)}` : ""}</span>`;
  else if (cost == null) h = `Vente : <b>${fmtEUR(price)}</b> <span class="mut">· pas de prix d'achat connu</span>`;
  else { const p = price - cost; h = `Bénéfice : <b class="${p >= 0 ? "pos" : "neg"}">${p >= 0 ? "+" : "−"}${fmtEUR(Math.abs(p))}</b> <span class="mut">(acheté ${fmtEUR(cost)})</span>`; }
  $("salePrev").innerHTML = h;
}
async function confirmSale(){
  const price = num($("salePrice").value);
  if (price == null) { toast("Indique le prix de vente"); return; }
  const x = saleItem || saleExternal, have = x.qty || 1;
  const qs = Math.min(have, $("saleQty") ? Math.max(1, parseInt($("saleQty").value, 10) || 1) : 1);
  const [y, m, d] = $("saleDate").value.split("-").map(Number);
  const cost = saleCost(qs);
  await put("sales", {
    id: "s" + Date.now(), date: new Date(y, m - 1, d, 12).getTime(), price, cost, qty: qs, platform: $("salePlat").value,
    item: { ...x, qty: qs }, fromVault: !!saleItem
  });
  if (saleItem) {
    if (have > qs) { saleItem.qty = have - qs; await put("vault", saleItem); }
    else await del("vault", saleItem.id);
  }
  closeSheet(); snapshot(); toast("Vendu ✅ " + fmtEUR(price));
  saleItem = saleExternal = null;
  if ($("saleQ")) { $("saleQ").value = ""; renderSaleSearch(); }
  checkSellMatch(); renderSales(); updatePill((await all("vault")).length);
}

/* ---------- tableau de bord des ventes ---------- */
function setSalePeriod(p){ salePeriod = p; renderSales(); }
function periodStart(p){
  const n = new Date();
  if (p === "mois") return new Date(n.getFullYear(), n.getMonth(), 1).getTime();
  if (p === "trim") return new Date(n.getFullYear(), Math.floor(n.getMonth() / 3) * 3, 1).getTime();
  if (p === "an") return new Date(n.getFullYear(), 0, 1).getTime();
  return 0;
}
async function renderSales(){
  if (!$("tabSales")) return;
  const all_ = (await all("sales")).sort((a, b) => b.date - a.date);
  const from = periodStart(salePeriod), list = all_.filter(s => s.date >= from);
  const ca = list.reduce((t, s) => t + s.price, 0);
  const withCost = list.filter(s => s.cost != null), profit = withCost.reduce((t, s) => t + s.price - s.cost, 0);
  $("salePeriods").innerHTML = [["mois", "Ce mois"], ["trim", "Trimestre"], ["an", "Année"], ["tout", "Tout"]].map(([k, l]) =>
    `<button class="${k === salePeriod ? "on" : ""}" onclick="setSalePeriod('${k}')">${l}</button>`).join("");
  $("sCA").textContent = fmtEUR(ca);
  $("sProfit").textContent = withCost.length ? (profit >= 0 ? "+" : "−") + fmtEUR(Math.abs(profit)) : "—";
  $("sProfit").className = withCost.length ? (profit >= 0 ? "pos" : "neg") : "";
  $("sCount").textContent = list.reduce((t, s) => t + (s.qty || 1), 0);
  $("sAvg").textContent = withCost.length ? Math.round(profit / Math.max(1, withCost.reduce((t, s) => t + s.cost, 0)) * 100) + " %" : "—";
  // CA par mois de l'année en cours
  const yr = new Date().getFullYear(), months = Array(12).fill(0);
  for (const s of all_) { const d = new Date(s.date); if (d.getFullYear() === yr) months[d.getMonth()] += s.price; }
  const maxM = Math.max(1, ...months), nowM = new Date().getMonth();
  $("sMonths").innerHTML = months.slice(0, nowM + 1).map((v, i) => `
    <div class="mrow"><span>${new Date(yr, i, 1).toLocaleDateString("fr-FR", { month: "short" })}</span>
      <div class="mbar"><i style="width:${v / maxM * 100}%"></i></div><b>${v ? fmtEUR(v) : "—"}</b></div>`).join("");
  $("sYear").textContent = "Chiffre d'affaires " + yr;
  $("salesList").innerHTML = list.length ? list.map(s => {
    const p = s.cost != null ? s.price - s.cost : null;
    return `<div class="item">
      ${thumb(s.item || {})}
      <div class="info"><div class="t">${esc((s.item && s.item.name) || "(sans nom)")}${(s.qty || 1) > 1 ? " ×" + s.qty : ""}</div>
        <div class="m">${new Date(s.date).toLocaleDateString("fr-FR", { day: "numeric", month: "short" })}${s.platform ? " · " + esc(s.platform) : ""} · <b>${fmtEUR(s.price)}</b>
          ${p != null ? `<span class="${p >= 0 ? "pos" : "neg"}">${p >= 0 ? "+" : "−"}${fmtEUR(Math.abs(p))}</span>` : ""}</div></div>
      <button class="del" onclick="undoSale('${esc(s.id)}')">↩</button>
    </div>`; }).join("") : '<div class="mut" style="padding:10px 2px">Aucune vente sur cette période.</div>';
}
async function undoSale(id){
  const s = (await all("sales")).find(x => x.id === id); if (!s) return;
  const back = s.fromVault && confirm("Annuler cette vente et remettre la carte dans ton Vault ?");
  if (!back && !confirm("Supprimer cette vente de l'historique ?")) return;
  if (back) {
    const v = await all("vault"), same = v.find(x => x.id === s.item.id);
    if (same) { same.qty = (same.qty || 1) + (s.qty || 1); await put("vault", same); }
    else await put("vault", { ...s.item, qty: s.qty || 1 });
  }
  await del("sales", id); snapshot(); renderSales(); toast(back ? "Carte remise dans le Vault" : "Vente supprimée");
}
