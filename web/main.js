/* Card Scan · main.js — Navigation entre onglets et démarrage de l'app (chargé en dernier) */

/* ---------- Onglets ---------- */
function tab(t){
  for (const n of ["Scan", "Lib", "Vault", "Sales", "Settings"]) {
    $("tab" + n).classList.toggle("hide", n !== t);
    $("nav" + n).classList.toggle("on", n === t);
  }
  if (t === "Vault") { renderVault().then(() => refreshPrices(false)); autoHealth(); }
  if (t === "Settings") { $("apkCard").classList.toggle("hide", !!(typeof nativeScanner === "function" && nativeScanner())); autoHealth(); renderCondSettings(); renderBackupInfo(); renderErrLog(); syncNative(); }
  if (t === "Scan") fillInvSelects();
  if (t === "Sales") renderSales();
  checkBackup();
  if (t !== "Scan" && typeof sellMode !== "undefined" && sellMode) cancelSellMode();
  if (t === "Lib") { if (!lib.stack.length) libOpen(); else libRender(); }
  window.scrollTo(0, 0);
  if (scanning && t !== "Scan") stopScan();
  if (camStream && t !== "Scan") closeCam();
}

$("cert").addEventListener("keydown", e => { if (e.key === "Enter") manualCert(); });

(async () => {
  fillGrades(grader); applyGraderUI();
  try { db = await openDB(); }
  catch (e) { $("msg").innerHTML = '<div class="card err">Stockage indisponible : ' + esc(e.message) + '</div>'; return; }
  try {
    const old = JSON.parse(localStorage.getItem("psaHist2") || "[]");
    for (const [i, x] of old.entries()) await put("history", { id: x.cert ? "c" + x.cert : "h" + i, grader:"PSA", cert: x.cert || "", name: x.name || "", grade: x.grade || "10", lang: x.lang || "", game:"Pokemon", photo: "", ts: Date.now() - i });
    if (old.length) localStorage.removeItem("psaHist2");
  } catch (e) {}
  fillForm(); renderHist();
  updatePill((await all("vault")).length);
  loadConfig(); fillInvSelects(); snapshot(); checkBackup(); renderBackupInfo(); checkPendingCam(); syncNative();
})();

/* ---------- App installable (écran d'accueil) + fonctionnement hors ligne ---------- */
if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
  window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(e => logError("service worker", e)));
}
