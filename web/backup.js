/* Card Scan · backup.js — Sauvegarde : export, envoi, restauration, rappel */

/* ---------- Sauvegarde ---------- */
async function backupFile(){
  const data = { app: "cardScan", version: 6, date: new Date().toISOString(), vault: await all("vault"), history: await all("history"), snapshots: await all("snapshots"), sales: await all("sales") };
  const n = new Date(), stamp = dateVal(n) + "_" + String(n.getHours()).padStart(2, "0") + "h" + String(n.getMinutes()).padStart(2, "0");
  return new File([JSON.stringify(data)], "cardscan_sauvegarde_" + stamp + ".json", { type: "application/json" });
}
function backupDone(){
  try { localStorage.setItem("bkLast", String(Date.now())); localStorage.setItem("bkChanges", "0"); localStorage.removeItem("bkSnooze"); } catch (e) {}
  checkBackup(); renderBackupInfo();
}
async function exportData(){
  const f = await backupFile();
  const a = document.createElement("a");
  a.href = URL.createObjectURL(f); a.download = f.name;
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  backupDone(); toast("💾 Sauvegarde enregistrée dans Téléchargements");
}
async function shareBackup(){
  const f = await backupFile();
  if (navigator.canShare && navigator.canShare({ files: [f] })) {
    try { await navigator.share({ files: [f], title: "Sauvegarde Card Scan" }); backupDone(); toast("💾 Sauvegarde envoyée"); }
    catch (e) { if (e.name !== "AbortError") toast("Partage impossible : utilise Exporter"); }
  } else { toast("Partage non disponible ici : fichier enregistré à la place"); exportData(); }
}
/* --- rappel de sauvegarde --- */
function bkState(){
  const g = k => { try { return +localStorage.getItem(k) || 0; } catch (e) { return 0; } };
  return { last: g("bkLast"), changes: g("bkChanges"), snooze: g("bkSnooze"), every: g("bkEvery") || 7 };
}
function checkBackup(){
  const b = $("backupBanner"); if (!b) return;
  const s = bkState(), now = Date.now(), days = s.last ? Math.floor((now - s.last) / 864e5) : null;
  const due = s.changes > 0 && (!s.last || now - s.last > s.every * 864e5 || s.changes >= 25) && now > s.snooze;
  b.classList.toggle("hide", !due);
  if (due) $("backupMsg").innerHTML = s.last
    ? `💾 <b>Sauvegarde conseillée</b><br><span>Dernière il y a ${days} jour${days > 1 ? "s" : ""} · ${s.changes} modification${s.changes > 1 ? "s" : ""} depuis</span>`
    : `💾 <b>Tu n'as jamais sauvegardé</b><br><span>${s.changes} modification${s.changes > 1 ? "s" : ""} uniquement dans Chrome</span>`;
}
function snoozeBackup(){ try { localStorage.setItem("bkSnooze", String(Date.now() + 864e5)); } catch (e) {} checkBackup(); }
function setBackupEvery(v){ try { localStorage.setItem("bkEvery", v); } catch (e) {} checkBackup(); renderBackupInfo(); }
function renderBackupInfo(){
  const el = $("backupInfo"); if (!el) return;
  const s = bkState();
  el.innerHTML = s.last ? `Dernière sauvegarde : <b>${new Date(s.last).toLocaleDateString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</b>${s.changes ? ` · ${s.changes} modif. depuis` : " · à jour ✅"}`
                        : '<span class="err">Aucune sauvegarde pour l\'instant</span>';
  const sel = $("bkEvery"); if (sel) sel.value = String(s.every);
}
function importData(input){
  const f = input.files && input.files[0]; if (!f) return;
  const r = new FileReader();
  r.onload = async () => {
    try {
      const d = JSON.parse(r.result);
      for (const x of d.vault || []) await put("vault", norm(x));
      for (const x of d.history || []) await put("history", norm(x));
      for (const x of d.snapshots || []) await put("snapshots", x);
      for (const x of d.sales || []) await put("sales", x);
      toast("Sauvegarde importée ✅"); renderVault(); renderHist();
    } catch (e) { toast("Fichier invalide"); }
  };
  r.readAsText(f); input.value = "";
}
