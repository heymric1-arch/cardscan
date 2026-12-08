/* Card Scan · vault.js — Vault : ajout, affichage, valeur, mise à jour des prix, instantanés */

/* ---------- Vault ---------- */
let vFilter = "Tous";
async function addToVault(){
  if (!cur) return;
  onEdit();
  if (!cur.name && !cur.cert) { toast("Ajoute au moins le nom de la carte"); return; }
  const vault = await all("vault");
  if (cur.cert && vault.some(v => ownedKey(v) === ownedKey(cur))) { toast("Déjà dans ton Vault ✅"); return; }
  const price = parseFloat(($("price").value || "").replace(",", "."));
  await put("vault", {
    id: "v" + Date.now(), grader: cur.grader, cert: cur.cert, name: cur.name, grade: cur.grade, lang: cur.lang, game: cur.game, set: cur.set || "",
    photo: cur.photo, price: isNaN(price) ? null : price, added: Date.now(),
    ref: cur.ref || null, priceKind: cur.priceKind || "normal", value: cur.value ?? null, valueSrc: cur.valueSrc || "", valueAt: cur.valueAt || Date.now(),
    manualValue: null, qty: 1, inv: ($("invSel") && $("invSel").value) || "Principal"
  });
  snapshot();
  await saveHist();
  $("price").value = "";
  toast("Ajouté au Vault ✅");
  renderVault(); renderHist(); checkSellMatch();
}
function setVFilter(f){ vFilter = f; renderVault(); }
async function renderVault(){
  const q = ($("vSearch").value || "").toLowerCase();
  const vAll = (await all("vault")).sort((a, b) => b.added - a.added);
  if (vInv !== "Tous" && !getInvs().includes(vInv)) vInv = "Tous";
  $("invChips").innerHTML = invChips(vAll);
  const v = vInv === "Tous" ? vAll : vAll.filter(x => invOf(x) === vInv);
  renderTop(v); renderChart(); fillInvSelects();
  $("vCount").textContent = v.reduce((s, x) => s + (x.qty || 1), 0);
  const paid = v.reduce((s, x) => s + (x.price || 0) * (x.qty || 1), 0);
  const worth = v.reduce((s, x) => s + (valueOf(x) || 0) * (x.qty || 1), 0);
  const gainBase = v.filter(x => x.price != null && valueOf(x) != null);
  const gain = gainBase.reduce((s, x) => s + (valueOf(x) - x.price) * (x.qty || 1), 0);
  $("vTotal").textContent = fmtEUR(paid);
  $("vValue").textContent = fmtEUR(worth);
  $("vGain").textContent = gainBase.length ? (gain >= 0 ? "+" : "−") + fmtEUR(Math.abs(gain)) : "—";
  $("vGain").className = gainBase.length ? (gain >= 0 ? "pos" : "neg") : "";
  const oldest = v.filter(x => x.ref).reduce((m, x) => Math.min(m, x.valueAt || 0), Infinity);
  $("vUpdated").textContent = oldest === Infinity ? "" : "Prix du " + new Date(oldest).toLocaleDateString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const present = Object.keys(GRADERS).filter(g => v.some(x => x.grader === g));
  if (vFilter !== "Tous" && !present.includes(vFilter)) vFilter = "Tous";
  $("vaultChips").innerHTML = present.length > 1 ? ["Tous", ...present].map(g =>
    `<button class="chip ${g === vFilter ? "on" : ""}" style="--gc:${g === "Tous" ? "var(--red)" : GRADERS[g].color}" onclick="setVFilter('${g}')">${esc(g === "Tous" ? "Tous" : gLabel(g))} <span style="opacity:.6">${g === "Tous" ? v.length : v.filter(x => x.grader === g).length}</span></button>`).join("") : "";
  const shown = v.filter(x => (vFilter === "Tous" || x.grader === vFilter) &&
    (!q || (x.name + " " + x.cert + " " + x.lang + " " + (x.set || "") + " " + gLabel(x.grader)).toLowerCase().includes(q)));
  $("vault").innerHTML = shown.length ? shown.map(x => `
    <div class="vcard">
      ${x.photo ? `<img class="pic" src="${x.photo}" onclick="viewPhoto(this.src)">` : '<div class="pic">🃏</div>'}
      ${badge(x)}
      <div class="b">
        <div class="t">${esc(x.name || "(sans nom)")}</div>
        <div class="m">${isSealed(x.grader) ? "📦 Scellé" : isLoose(x.grader) ? (x.set ? esc(x.set) : "Loose") + " · " + esc(condName(x.grade)) : (x.cert ? "#" + esc(x.cert) : esc(gLabel(x.grader)))}${x.lang ? " · " + esc(x.lang) : ""}</div>
        ${valueLine(x)}
        <label class="mini">Payé</label>
        <input inputmode="decimal" placeholder="Prix payé €" value="${x.price ?? ""}" onchange="setPrice('${esc(x.id)}', this.value)">
        ${x.ref ? (x.hasHolo ? `<select class="kind" onchange="setKind('${esc(x.id)}', this.value)"><option value="normal" ${x.priceKind !== "holo" ? "selected" : ""}>Version normale</option><option value="holo" ${x.priceKind === "holo" ? "selected" : ""}>Holo / Reverse</option></select>` : "")
                : `<label class="mini">Valeur estimée</label><input inputmode="decimal" placeholder="Valeur €" value="${x.manualValue ?? ""}" onchange="setManual('${esc(x.id)}', this.value)">`}
        ${isSealed(x.grader) ? `<label class="mini">Quantité</label><input inputmode="numeric" value="${x.qty || 1}" onchange="setQty('${esc(x.id)}', this.value)">` : ""}
        <select class="kind" onchange="moveInv('${esc(x.id)}', this.value)">${invOptions(invOf(x))}</select>
        <label class="mini">Acheté le</label>
        <input type="date" class="dateIn" value="${dateVal(x.buyDate || x.added)}" onchange="setBuyDate('${esc(x.id)}', this.value)">
        <div class="added">Ajoutée le ${new Date(x.added || Date.now()).toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" })}</div>
        <div class="acts">
          ${isSealed(x.grader) ? sealedVaultLinks(x) : `<button class="blue" onclick="openVault('${esc(x.id)}')">Voir</button>`}
          <button class="sq sellSq" onclick="openSale('${esc(x.id)}')">💰</button>
          <button class="sq" onclick="delVault('${esc(x.id)}')">🗑</button>
        </div>
      </div>
    </div>`).join("") : (v.length ? '<div class="emptyV">Aucun résultat</div>'
      : '<div class="emptyV"><div>🗃</div>Ton Vault est vide.<br>Scanne une carte puis appuie sur « ＋ Ajouter ».</div>');
  updatePill(vAll.length);
}
function valueOf(x){ return x.manualValue != null ? x.manualValue : (x.value != null ? adjValue(x, x.value) : null); }
function valueLine(x){
  const v = valueOf(x);
  if (v == null) return `<div class="val mut">${x.ref ? "Pas de prix marché" : "Valeur : —"}</div>`;
  let g = "";
  if (x.price != null) { const d = v - x.price; g = ` <span class="${d >= 0 ? "pos" : "neg"}">${d >= 0 ? "+" : "−"}${fmtEUR(Math.abs(d))}</span>`; }
  const sus = x.priceSuspect ? `<div class="mut" style="font-size:11px">⚠️ nouveau prix suspect (${fmtEUR(x.priceSuspect)}) ignoré</div>` : "";
  const f = x.manualValue == null ? condFactor(x) : 1;
  const nm = f !== 1 ? `<div class="mut" style="font-size:11px">${esc(x.grade)} · NM ${fmtEUR(x.value)} × ${Math.round(f * 100)} %</div>` : "";
  return `<div class="val">${fmtEUR(v)}${g}</div>${nm}${sus}`;
}
async function setManual(id, val){
  const x = (await all("vault")).find(v => v.id === id); if (!x) return;
  const p = parseFloat(String(val).replace(",", "."));
  x.manualValue = isNaN(p) ? null : p; await put("vault", x); snapshot(); renderVault();
}
async function setKind(id, kind){
  const x = (await all("vault")).find(v => v.id === id); if (!x) return;
  x.priceKind = kind; await put("vault", x);
  await refreshOne(x); renderVault();
}
async function refreshOne(x){
  // Protection : un prix connu n'est JAMAIS effacé par une source en panne ou qui a changé de format.
  // Si aucun nouveau prix valide n'arrive, on garde l'ancien (sa date montre qu'il n'est plus frais).
  try {
    const p = await fetchPrice(x.ref, x.priceKind || "normal");
    const ok = p && typeof p.eur === "number" && isFinite(p.eur) && p.eur > 0 && p.eur < 1e6;
    if (ok) {
      // garde-fou : une variation x20 d'un coup est suspecte (bug de source), on ne l'applique pas
      if (x.value && (p.eur > x.value * 20 || p.eur < x.value / 20)) { x.priceSuspect = p.eur; await putSilent("vault", x); return; }
      x.value = p.eur; x.valueSrc = p.src; x.hasHolo = !!p.hasHolo; x.valueAt = Date.now(); delete x.priceSuspect;
      await putSilent("vault", x);
    } else if (x.value == null && p) {
      x.hasHolo = !!p.hasHolo; await putSilent("vault", x);
    }
  } catch (e) {}
}
let refreshing = false;
async function refreshPrices(force){
  if (refreshing) return; refreshing = true;
  const items = (await all("vault")).filter(x => x.ref && (force || !x.valueAt || Date.now() - x.valueAt > 12 * 3600e3 || x.hasHolo === undefined));
  if (!items.length) { refreshing = false; if (force) toast("Prix déjà à jour"); snapshot(); return; }
  $("refreshBtn").innerHTML = '<span class="spin"></span>' + items.length;
  let i = 0;
  const worker = async () => { while (i < items.length) { const x = items[i++]; await refreshOne(x); } };
  await Promise.all([worker(), worker(), worker()]);
  refreshing = false; $("refreshBtn").textContent = "🔄 Prix";
  toast(items.length + " prix mis à jour"); await snapshot(); renderVault();
}
async function snapshot(){
  try {
    const v = await all("vault");
    const n = new Date(), day = n.getFullYear() + "-" + String(n.getMonth() + 1).padStart(2, "0") + "-" + String(n.getDate()).padStart(2, "0");
    await put("snapshots", { day, value: v.reduce((s, x) => s + (valueOf(x) || 0) * (x.qty || 1), 0),
      paid: v.reduce((s, x) => s + (x.price || 0) * (x.qty || 1), 0), count: v.length, ts: Date.now() });
  } catch (e) {}
}
function dateVal(t){ const d = new Date(t || Date.now()); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }
async function setBuyDate(id, val){
  const x = (await all("vault")).find(v => v.id === id); if (!x || !val) return;
  const [y, m, d] = val.split("-").map(Number); x.buyDate = new Date(y, m - 1, d, 12).getTime();
  await put("vault", x); toast("Date d'achat enregistrée");
}
function updatePill(n){ $("vaultPill").textContent = "🗃 " + n + (n > 1 ? " cartes" : " carte"); }
async function setPrice(id, val){
  const x = (await all("vault")).find(v => v.id === id); if (!x) return;
  const p = parseFloat(String(val).replace(",", "."));
  x.price = isNaN(p) ? null : p; await put("vault", x); snapshot(); renderVault();
}
async function openVault(id){
  const x = (await all("vault")).find(v => v.id === id); if (!x) return;
  cur = { id: x.cert ? "c" + x.grader + x.cert : "h" + Date.now(), grader: x.grader, cert: x.cert, name: x.name, grade: x.grade,
          lang: x.lang, game: x.game, set: x.set || "", photo: x.photo, ts: Date.now(), saved: true,
          ref: x.ref || null, priceKind: x.priceKind || "normal", value: x.manualValue != null ? x.manualValue : (x.value ?? null), valueSrc: x.manualValue != null ? "ta valeur" : (x.valueSrc || ""), valueAt: x.valueAt };
  tab("Scan"); fillForm(); $("msg").innerHTML = ""; window.scrollTo(0, 0);
}
async function delVault(id){
  if (!confirm("Retirer cette carte du Vault ?")) return;
  await del("vault", id); snapshot(); renderVault(); renderHist();
}
