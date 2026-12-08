/* =====================================================================
   Portfolio : graphique d'évolution, top des cartes, inventaires, scellé
   ===================================================================== */

/* ---------- Inventaires ---------- */
function getInvs(){
  let l = [];
  try { l = JSON.parse(localStorage.getItem("cardInvs") || "[]"); } catch (e) {}
  if (!l.includes("Principal")) l.unshift("Principal");
  return l;
}
function saveInvs(l){ try { localStorage.setItem("cardInvs", JSON.stringify(l)); } catch (e) {} }
let vInv = "Tous";
try { vInv = localStorage.getItem("cardInvSel") || "Tous"; } catch (e) {}
const invOf = x => x.inv || "Principal";
function invOptions(sel){ return getInvs().map(n => `<option ${n === sel ? "selected" : ""}>${esc(n)}</option>`).join(""); }
function fillInvSelects(){
  const def = vInv !== "Tous" ? vInv : "Principal";
  for (const id of ["invSel", "sheetInv", "sealInv"]) { const el = $(id); if (el) el.innerHTML = invOptions(def); }
}
function setInv(n){ vInv = n; try { localStorage.setItem("cardInvSel", n); } catch (e) {} renderVault(); }
function newInv(){
  const n = (prompt("Nom du nouvel inventaire (ex : À vendre, Binder, Mastersets…)") || "").trim();
  if (!n) return;
  const l = getInvs(); if (!l.includes(n)) { l.push(n); saveInvs(l); }
  setInv(n); fillInvSelects();
}
async function manageInv(){
  if (vInv === "Tous" || vInv === "Principal") { toast("Sélectionne d'abord un inventaire (autre que Principal)"); return; }
  const n = prompt(`Renommer « ${vInv} » (laisse vide pour le supprimer ; ses cartes iront dans Principal)`, vInv);
  if (n === null) return;
  const name = n.trim(), l = getInvs().filter(x => x !== vInv);
  if (name) l.push(name);
  saveInvs(l);
  for (const x of await all("vault")) if (invOf(x) === vInv) { x.inv = name || "Principal"; await put("vault", x); }
  setInv(name || "Principal"); fillInvSelects();
}
async function moveInv(id, n){
  const x = (await all("vault")).find(v => v.id === id); if (!x) return;
  x.inv = n; await put("vault", x); toast("Déplacée vers " + n); renderVault();
}
function invChips(v){
  const counts = {}; for (const x of v) counts[invOf(x)] = (counts[invOf(x)] || 0) + (x.qty || 1);
  return ["Tous", ...getInvs()].map(n => `<button class="chip ${n === vInv ? "on" : ""}" style="--gc:#f59e0b" onclick="setInv(${esc(JSON.stringify(n))})">📁 ${esc(n)} <span style="opacity:.6">${n === "Tous" ? v.reduce((s, x) => s + (x.qty || 1), 0) : (counts[n] || 0)}</span></button>`).join("")
    + `<button class="chip" onclick="newInv()">＋</button>` + (vInv !== "Tous" && vInv !== "Principal" ? `<button class="chip" onclick="manageInv()">✎</button>` : "");
}

/* ---------- Graphique ---------- */
let chartRange = "1M", chartMode = "value";
try { chartRange = localStorage.getItem("cardRange") || "1M"; } catch (e) {}
const RANGES = { "7J": 7, "1M": 30, "3M": 91, "6M": 182, "1A": 365, "MAX": 1e5 };
function setRange(r){ chartRange = r; try { localStorage.setItem("cardRange", r); } catch (e) {} renderChart(); }
function setMode(m){ chartMode = m; renderChart(); }
function dayStr(d){ return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }

async function renderChart(){
  const box = $("chartBox"); if (!box) return;
  const snaps = (await all("snapshots")).sort((a, b) => a.day.localeCompare(b.day));
  const items = await all("vault");
  const liveV = items.reduce((s, x) => s + (valueOf(x) || 0) * (x.qty || 1), 0), liveP = items.reduce((s, x) => s + (x.price || 0) * (x.qty || 1), 0);
  const today = dayStr(new Date()), t = snaps.find(s => s.day === today);
  if (t) { t.value = liveV; t.paid = liveP; } else snaps.push({ day: today, value: liveV, paid: liveP });
  const liveY = chartMode === "value" ? liveV : liveV - liveP;
  $("chartValue").innerHTML = chartMode === "value" ? fmtEUR(liveV) : `<span class="${liveY >= 0 ? "pos" : "neg"}">${liveY >= 0 ? "+" : "−"}${fmtEUR(Math.abs(liveY))}</span>`;
  const since = dayStr(new Date(Date.now() - RANGES[chartRange] * 864e5));
  let pts = snaps.filter(s => s.day >= since).map(s => ({ day: s.day, y: chartMode === "value" ? s.value : s.value - s.paid }));
  $("rangeChips").innerHTML = Object.keys(RANGES).map(r => `<button class="${r === chartRange ? "on" : ""}" onclick="setRange('${r}')">${r}</button>`).join("");
  $("modeChips").innerHTML = [["value", "Valeur"], ["perf", "Performance"]].map(([m, l]) => `<button class="${m === chartMode ? "on" : ""}" onclick="setMode('${m}')">${l}</button>`).join("");
  if (pts.length < 2) {
    box.innerHTML = `<div class="chartEmpty">📈 La courbe se remplit jour après jour.<br><span class="mut">${snaps.length} jour${snaps.length > 1 ? "s" : ""} enregistré${snaps.length > 1 ? "s" : ""} pour l'instant : reviens demain !</span></div>`;
    $("chartDelta").innerHTML = ""; return;
  }
  const W = 340, H = 150, P = 6;
  const ys = pts.map(p => p.y), min = Math.min(...ys), max = Math.max(...ys), span = max - min || Math.max(1, Math.abs(max) * 0.1);
  const lo = min - span * 0.15, hi = max + span * 0.15;
  const X = i => P + i * (W - 2 * P) / (pts.length - 1), Y = v => H - P - (v - lo) / (hi - lo) * (H - 2 * P);
  const line = pts.map((p, i) => `${X(i).toFixed(1)},${Y(p.y).toFixed(1)}`).join(" ");
  const first = pts[0].y, last = pts[pts.length - 1].y, d = last - first, up = d >= 0;
  const col = up ? "var(--ok)" : "#ff6b6b";
  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" class="chart">
      <defs><linearGradient id="cg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${up ? "#20c08a" : "#ff6b6b"}" stop-opacity=".35"/><stop offset="1" stop-color="${up ? "#20c08a" : "#ff6b6b"}" stop-opacity="0"/></linearGradient></defs>
      <polygon points="${X(0)},${H} ${line} ${X(pts.length - 1)},${H}" fill="url(#cg)"/>
      <polyline points="${line}" fill="none" stroke="${col}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
      <circle cx="${X(pts.length - 1)}" cy="${Y(last)}" r="4" fill="${col}"/>
    </svg>
    <div class="chartAxis"><span>${fmtDay(pts[0].day)}</span><span>${fmtDay(pts[pts.length - 1].day)}</span></div>`;
  const pct = first ? d / Math.abs(first) * 100 : 0;
  $("chartDelta").innerHTML = `<span class="${up ? "pos" : "neg"}">${up ? "▲ +" : "▼ −"}${fmtEUR(Math.abs(d))}${first ? ` (${up ? "+" : "−"}${Math.abs(pct).toFixed(1)} %)` : ""}</span> <span class="mut">sur ${chartRange === "MAX" ? "toute la période" : chartRange}</span>`;
}
function fmtDay(s){ const [y, m, d] = s.split("-"); return new Date(+y, m - 1, +d).toLocaleDateString("fr-FR", { day: "numeric", month: "short" }); }

/* ---------- Top des cartes ---------- */
function renderTop(v){
  const top = v.filter(x => valueOf(x) != null).sort((a, b) => valueOf(b) * (b.qty || 1) - valueOf(a) * (a.qty || 1)).slice(0, 6);
  $("topCards").innerHTML = top.length ? top.map(x => `
    <div class="topItem" onclick="openVault('${esc(x.id)}')">
      ${x.photo ? `<img src="${x.photo}">` : '<div class="ph">🃏</div>'}
      <div class="tn">${esc(x.name || "")}</div><div class="tv">${fmtEUR(valueOf(x))}${(x.qty || 1) > 1 ? " ×" + x.qty : ""}</div>
    </div>`).join("") : '<div class="mut" style="padding:6px 2px">Tes cartes les plus chères apparaîtront ici.</div>';
}

/* ---------- Scellé ---------- */
const SEALED_TYPES = ["Booster", "Blister", "Tripack", "ETB", "Display", "Demi-display", "Coffret", "Bundle", "Tin", "Autre"];
let sealPhoto = "";
function openSealed(){
  sealPhoto = "";
  $("sheetBody").innerHTML = `
    <div class="title">📦 Ajouter du scellé</div>
    <div class="mut">Booster, display, ETB, coffret… (valeur saisie à la main)</div>
    <label>Nom</label><input id="sealName" placeholder="ex : Display Règne Delta">
    <div class="row">
      <div><label>Type</label><select id="sealType">${SEALED_TYPES.map(t => `<option>${t}</option>`).join("")}</select></div>
      <div><label>Jeu</label><select id="sealGame"><option value="Pokemon">Pokémon</option><option value="OnePiece">One Piece</option><option value="Riftbound">Riftbound</option><option value="">Autre</option></select></div>
    </div>
    <div class="row">
      <div><label>Langue</label><select id="sealLang"><option>FR</option><option>EN</option><option>JP</option><option value="">—</option></select></div>
      <div><label>Quantité</label><input id="sealQty" inputmode="numeric" value="1"></div>
    </div>
    <div class="row">
      <div><label>Prix payé (unité)</label><input id="sealPaid" inputmode="decimal" placeholder="€"></div>
      <div><label>Valeur (unité)</label><input id="sealVal" inputmode="decimal" placeholder="€"></div>
    </div>
    <label>Inventaire</label><select id="sealInv"></select>
    <div class="row" style="margin-top:12px;align-items:center">
      <div id="sealPh" class="thumb" style="width:64px;height:64px">📦</div>
      <button onclick="$('sealFile').click()">📸 Photo (optionnel)</button>
      <input id="sealFile" type="file" accept="image/*" class="hide" onchange="sealFromFile(this)">
    </div>
    <div class="links two">
      <a class="btn primary" id="sealEbay" target="_blank" onclick="this.href=sealEbayUrl()">eBay vendues</a>
      <a class="btn cm" target="_blank" onclick="this.href='https://www.cardmarket.com/fr/'+($('sealGame').value||'Pokemon')+'/Products/Search?searchString='+encodeURIComponent($('sealName').value)">Cardmarket</a>
    </div>
    <button class="ok full" style="margin-top:12px;padding:15px" onclick="addSealed()">＋ Ajouter au Vault</button>`;
  fillInvSelects();
  $("sheet").classList.remove("hide");
}
function sealEbayUrl(){
  const g = { Pokemon: "Pokemon", OnePiece: "One Piece", Riftbound: "Riftbound" }[$("sealGame").value] || "";
  return "https://www.ebay.fr/sch/i.html?_nkw=" + encodeURIComponent([g, $("sealName").value, $("sealLang").value, "scellé"].filter(Boolean).join(" ")) + "&LH_Sold=1&LH_Complete=1&_sop=13";
}
function sealFromFile(input){
  const f = input.files && input.files[0]; if (!f) return;
  const img = new Image();
  img.onload = () => { sealPhoto = shrink(img, img.naturalWidth, img.naturalHeight); $("sealPh").outerHTML = `<img id="sealPh" class="thumb" style="width:64px;height:64px" src="${sealPhoto}">`; URL.revokeObjectURL(img.src); };
  img.src = URL.createObjectURL(f); input.value = "";
}
async function addSealed(){
  const name = $("sealName").value.trim(); if (!name) { toast("Donne un nom au produit"); return; }
  const num = id => { const p = parseFloat(($(id).value || "").replace(",", ".")); return isNaN(p) ? null : p; };
  await put("vault", {
    id: "v" + Date.now(), grader: "Sealed", cert: "", name, grade: $("sealType").value, lang: $("sealLang").value, game: $("sealGame").value,
    set: "", photo: sealPhoto, price: num("sealPaid"), added: Date.now(), ref: null, value: null, valueSrc: "", valueAt: Date.now(),
    manualValue: num("sealVal"), qty: Math.max(1, parseInt($("sealQty").value, 10) || 1), inv: $("sealInv").value
  });
  closeSheet(); snapshot(); renderVault(); toast("Scellé ajouté ✅");
}
async function setQty(id, val){
  const x = (await all("vault")).find(v => v.id === id); if (!x) return;
  x.qty = Math.max(1, parseInt(val, 10) || 1); await put("vault", x); snapshot(); renderVault();
}
