/* Card Scan · scan.js — Écran de scan : carte en cours, photos et caméra, code-barres, historique */

/* ---------- Carte en cours ---------- */
let cur = null;   // { id, grader, cert, name, grade, lang, game, photo, ts }

function newCurrent(cert){
  const G = GRADERS[grader];
  cur = { id: cert ? "c" + grader + cert : "h" + Date.now(), grader, cert: cert || "", name: "",
          grade: G.loose ? "NM" : "10", lang: "", game: $("game").value, photo: "", ts: Date.now() };
}

async function setCert(cert, photo){
  cert = String(cert || "").replace(/\D/g, "");
  const prev = (await all("history")).find(h => h.cert && h.cert === cert && h.grader === grader);
  if (prev) { cur = prev; cur.ts = Date.now(); if (photo) cur.photo = photo; }
  else { newCurrent(cert); if (photo) cur.photo = photo; }
  cur.saved = true;
  fillForm(); await saveHist();
  const psa = grader === "PSA" && cert;
  $("msg").innerHTML = cert && !psa ? `<div class="card mut">${esc(gLabel(grader))} #${esc(cert)} ${prev ? "(déjà scanné)" : ""} : ouvre la fiche officielle, puis tape le nom.</div>` : "";
  $("slab").scrollIntoView({ behavior: "smooth", block: "start" });
  if (psa) loadPSA();
}
function manualCert(){ const c = $("cert").value.replace(/\D/g, ""); if (c) setCert(c); }

function newLoose(){
  newCurrent(""); cur.saved = false; fillForm();
  $("cands").innerHTML = ""; $("numIn").value = ""; $("nameIn").value = "";
  recoStatus("Prends une photo de la carte : l'app lit son numéro et la retrouve.");
  $("msg").innerHTML = '<div class="card mut">Prends la carte en photo, puis tape son nom et son état.</div>';
  openCam();
}

function fillForm(){
  const c = cur || { grader, cert:"", name:"", grade: GRADERS[grader].loose ? "NM" : "10", lang:"", game: $("game").value };
  if (cur && cur.grader !== grader) { grader = cur.grader; applyGraderUI(); }
  fillGrades(c.grader, c.grade);
  $("cert").value = c.cert || "";
  $("name").value = c.name || "";
  $("lang").value = c.lang || "";
  $("game").value = c.game ?? "Pokemon";
  $("price").value = "";
  const G = GRADERS[c.grader];
  if (!G.loose && c.cert && c.cert.length >= 5) {
    enable($("certLink"), G.lookup(c.cert));
    $("certLink").textContent = "🔎 Fiche " + gLabel(c.grader) + " #" + c.cert + (c.grader === "PSA" ? " · estimation & ventes" : "");
    $("certHint").textContent = G.direct ? "" : G.hint || "Pas de lien direct pour " + gLabel(c.grader) + " : le numéro est copié, colle-le sur leur site si besoin.";
  } else { disable($("certLink")); $("certLink").textContent = "🔎 Ouvrir la fiche officielle"; $("certHint").textContent = ""; }
  renderPhoto(); updateLinks(); renderValue(); renderPSA();
  $("addZone").classList.toggle("hide", !cur);
  $("result").classList.toggle("hide", !cur);
  renderIntro();
}

/* ---------- Écran d'accueil du scan : mode d'emploi tant qu'aucune carte n'est ouverte ---------- */
function renderIntro(){
  const box = $("intro"); if (!box) return;
  box.classList.toggle("hide", !!cur);
  if (cur) return;
  const loose = isLoose(grader);
  const steps = loose
    ? ["📷 Prends la carte en photo", "🔎 L'app la reconnaît et affiche son prix", "＋ Ajoute-la à ton Vault"]
    : ["📷 Vise le code-barres de l'étiquette (ou tape le n°)", grader === "PSA" ? "📊 Note, population et photos PSA s'affichent" : "🔎 La fiche officielle s'ouvre en un clic",
       "💶 Prix eBay / Cardmarket, puis ＋ Ajouter au Vault"];
  box.innerHTML = '<div class="title" style="font-size:15px">Comment ça marche</div>' +
    steps.map((t, i) => `<div class="step"><span class="n">${i + 1}</span>${t}</div>`).join("");
}
function startScan(){
  if (isLoose(grader)) { newLoose(); return; }
  if (nativeScanner()) { nativeBarcode(); return; }
  camMode = "slab"; openCam(true);
}
/* Appli Android (APK) : scanner de code-barres natif Google ML Kit — caméra pleine qualité, autofocus, zoom optique */
const nativeScanner = () => { const C = window.Capacitor; return C && C.isNativePlatform && C.isNativePlatform() && C.Plugins && C.Plugins.BarcodeScanner; };
async function nativeBarcode(){
  const BS = nativeScanner();
  try {
    const m = await BS.isGoogleBarcodeScannerModuleAvailable();
    if (!m.available) {
      toast("Installation du scanner Google… (une seule fois)");
      await BS.installGoogleBarcodeScannerModule();
      $("msg").innerHTML = '<div class="card mut">Le scanner Google s\'installe (quelques secondes, une seule fois). Réappuie sur <b>Scanner</b> dans un instant.</div>';
      return;
    }
    const r = await BS.scan();
    const d = (r.barcodes || []).map(b => certFromRaw(b.rawValue || b.displayValue)).find(Boolean);
    if (!d) { if ((r.barcodes || []).length) toast("Code lu, mais pas de n° de certificat dedans"); return; }
    if (navigator.vibrate) navigator.vibrate(80);
    await setCert(d); toast("Code-barres lu ✅");
  } catch (e) {
    if (/cancel/i.test(e.message || "")) return;                  // l'utilisateur a fermé le scanner
    logError("scanner natif", e);
    toast("Scanner natif indisponible : caméra de l'appli à la place");
    camMode = "slab"; openCam(true);
  }
}
function pickFromGallery(){
  if (isLoose(grader)) { newCurrent(""); cur.saved = false; fillForm(); camMode = "card"; $("photoInput").click(); }
  else pickSlabFromGallery();
}
function searchLoose(){
  newCurrent(""); cur.saved = false; fillForm();
  $("cands").innerHTML = ""; recoStatus("Tape le numéro ou le nom de la carte.");
  updateRecoUI(); $("recoCard").scrollIntoView({ behavior: "smooth", block: "center" }); setTimeout(() => $("numIn").focus(), 300);
}
function resetScan(){
  cur = null; $("msg").innerHTML = ""; $("cert").value = ""; fillForm(); updateRecoUI(); window.scrollTo({ top: 0, behavior: "smooth" });
}

function renderPhoto(){
  const cam = `<button class="camBtn" onclick="openCam()">📸 ${cur && cur.photo ? "Changer" : "Photo"}</button>`;
  $("photoWrap").innerHTML = (cur && cur.photo
    ? `<img src="${cur.photo}" onclick="viewPhoto(cur.photo)">`
    : '<div class="empty"><div>🃏</div>Pas encore de photo</div>') + cam;
}
function gradeClass(x){
  if (isSealed(x.grader)) return "sealedB";
  if (isLoose(x.grader)) return "loose";
  const n = parseFloat(x.grade); return n >= 10 ? "g10" : n >= 9 ? "g9" : n >= 8 ? "g8" : "";
}
function badge(x){ return `<span class="badge ${gradeClass(x)}">${esc(gradeText(x))}</span>`; }
function renderSlab(){
  const g = cur ? cur.grader : grader, loose = isLoose(g);
  $("slabName").textContent = (cur && cur.name) || (cur ? "Carte à identifier" : "Aucune carte");
  $("slabMeta").textContent = cur
    ? (loose ? condName(cur.grade) + (cur.set ? " · " + cur.set : "") : "Cert #" + (cur.cert || "—")) + (cur.lang ? " · " + cur.lang : "")
    : (loose ? "Appuie sur « Nouvelle carte loose »" : "Scanne une étiquette pour commencer");
  $("slabGrader").textContent = loose ? "LOOSE" : gLabel(g).toUpperCase();
  $("slabGrade").textContent = cur ? cur.grade : "–";
}

let editTimer;
function onEdit(){
  if (!cur) newCurrent(isLoose(grader) ? "" : $("cert").value.replace(/\D/g, ""));
  cur.name = $("name").value.trim(); cur.grade = $("grade").value; cur.lang = $("lang").value; cur.game = $("game").value;
  updateLinks(); updateRecoUI(); renderValue();
  $("addZone").classList.remove("hide");
  clearTimeout(editTimer); editTimer = setTimeout(saveHist, 600);
}

const GAME_WORD = { Pokemon:"Pokemon", OnePiece:"One Piece", Riftbound:"Riftbound", "":"" };
function salesQuery(c){
  const parts = [GAME_WORD[c.game] ?? "", String(c.name || "").replace(/([A-Za-zÀ-ÿ])-([A-Za-zÀ-ÿ])/g, "$1 $2"), c.lang];
  if (isLoose(c.grader)) parts.push("-PSA -CGC -PCA -BGS -gradée -graded");
  else parts.push(gLabel(c.grader) === "Collect Aura" ? "Collect Aura " + c.grade : c.grader + " " + c.grade);
  return parts.filter(Boolean).join(" ");
}
function ebayUrl(c, dom){
  return "https://www.ebay." + dom + "/sch/i.html?_nkw=" + encodeURIComponent(salesQuery(c)) + "&LH_Sold=1&LH_Complete=1&_sop=13";
}
function cmUrl(c){
  if (c.game !== "Pokemon" && c.game !== "OnePiece") return "";
  return "https://www.cardmarket.com/fr/" + c.game + "/Products/Search?searchString=" + encodeURIComponent(c.name);
}
function updateLinks(){
  renderSlab(); if (typeof checkSellMatch === "function") checkSellMatch();
  if (!cur || !cur.name) { disable($("ebayFr")); disable($("ebayCom")); disable($("cmLink")); $("q").textContent = ""; return; }
  enable($("ebayFr"), ebayUrl(cur, "fr")); enable($("ebayCom"), ebayUrl(cur, "com"));
  const cm = cmUrl(cur); cm ? enable($("cmLink"), cm) : disable($("cmLink"));
  $("q").textContent = "Recherche eBay : « " + salesQuery(cur) + " »";
}
$("certLink").addEventListener("click", () => {
  if (cur && cur.cert && !GRADERS[cur.grader].direct && navigator.clipboard) navigator.clipboard.writeText(cur.cert).catch(() => {});
});

/* ---------- Photos ---------- */
function shrink(source, w, h, max = 1100, q = 0.86){
  const r = Math.min(1, max / Math.max(w, h));
  const c = document.createElement("canvas");
  c.width = Math.round(w * r); c.height = Math.round(h * r);
  const x = c.getContext("2d");
  x.imageSmoothingEnabled = true; x.imageSmoothingQuality = "high";
  x.drawImage(source, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", q);
}
/* caméra intégrée (évite qu'Android recharge la page en ouvrant l'appareil photo) */
let camStream = null;
let camMode = "card";
function openSlabCam(){ camMode = "slab"; openCam(true); }
/* appareil photo natif du téléphone : pleine résolution, autofocus et HDR du téléphone */
function useNative(){ try { return localStorage.getItem("nativeCam") === "1"; } catch (e) { return false; } }
function setNative(on){ try { localStorage.setItem("nativeCam", on ? "1" : "0"); } catch (e) {} syncNative(); if (on) toast("L'appareil photo du téléphone s'ouvrira directement"); }
function syncNative(){ for (const id of ["nativeChk", "nativeChk2"]) { const c = $(id); if (c) c.checked = useNative(); } }
function nativeCam(){
  closeCam();
  try { sessionStorage.setItem("pendingCam", JSON.stringify({ mode: camMode, t: Date.now() })); } catch (e) {}
  $("nativeInput").click();
}
function checkPendingCam(){      // Android a pu recharger la page pendant la prise de vue
  try {
    const p = JSON.parse(sessionStorage.getItem("pendingCam") || "null");
    sessionStorage.removeItem("pendingCam");
    if (p && Date.now() - p.t < 10 * 60e3) toast("Le téléphone a rechargé la page pendant la photo : reprends-la (ou utilise 📸 Capturer)");
  } catch (e) {}
}
async function openCam(keepMode){
  if (keepMode !== true) camMode = "card";
  if (useNative()) { nativeCam(); return; }
  $("camBox").classList.toggle("slab", camMode === "slab");
  $("camBox").classList.toggle("sealed", camMode === "sealed");
  $("camHint").textContent = camMode === "sealed" ? "Cadre tous les produits scellés · bien éclairés, de face"
                         : camMode === "slab" ? ("BarcodeDetector" in window ? "Mets l'étiquette dans le cadre : le code-barres est lu tout seul" : "Mets l'étiquette de la dalle dans le cadre · évite les reflets")
                                               : "Cadre la carte entière, sans reflet · touche l'écran pour la mise au point";
  if (scanning) stopScan();
  try {
    camStream = await navigator.mediaDevices.getUserMedia({ video: {
      facingMode: "environment", width: { ideal: 3840 }, height: { ideal: 2160 } } });
  } catch (e) {
    toast("Caméra indisponible : choisis une photo");
    $("photoInput").click(); return;
  }
  const v = $("camVideo"); v.srcObject = camStream;
  $("camBox").classList.remove("hide"); await v.play();
  $("camBox").scrollIntoView({ behavior: "smooth", block: "center" });
  const track = camStream.getVideoTracks()[0];
  const caps = track.getCapabilities ? track.getCapabilities() : {};
  try { if ((caps.focusMode || []).includes("continuous")) await track.applyConstraints({ advanced: [{ focusMode: "continuous" }] }); } catch (e) {}
  $("torchBtn").classList.toggle("hide", !caps.torch); $("torchBtn").classList.remove("on");
  syncNative();
  setupZoom(track, caps);
  if (camMode === "slab") liveBarcode();
}
/* Zoom optique/numérique du capteur : pour l'étiquette, on zoome ×2 pour pouvoir tenir le téléphone
   assez loin (trop près, l'autofocus n'arrive plus à faire la mise au point → image floue). */
let zoomSteps = [], zoomIdx = 0;
async function setupZoom(track, caps){
  const z = caps.zoom, btn = $("zoomBtn");
  zoomSteps = [];
  if (z && z.max > 1) zoomSteps = [Math.max(1, z.min || 1), ...[2, 3].filter(v => v <= z.max)];
  btn.classList.toggle("hide", zoomSteps.length < 2);
  if (zoomSteps.length < 2) return;
  zoomIdx = camMode === "slab" ? Math.min(1, zoomSteps.length - 1) : 0;
  await applyZoom(track);
}
async function applyZoom(track){
  const v = zoomSteps[zoomIdx];
  try { await track.applyConstraints({ advanced: [{ zoom: v }] }); } catch (e) {}
  $("zoomBtn").textContent = (Math.round(v * 10) / 10) + "×";
}
function cycleZoom(){
  const track = camStream && camStream.getVideoTracks()[0]; if (!track || zoomSteps.length < 2) return;
  zoomIdx = (zoomIdx + 1) % zoomSteps.length; applyZoom(track);
}
/* Dalle : lecture du code-barres en direct dans la caméra (sans appuyer sur Capturer) */
let liveRun = 0;
function certFromRaw(raw){ const m = String(raw || "").match(/(\d{6,})\D*$/); const d = m ? m[1] : String(raw || "").replace(/\D/g, ""); return d.length >= 6 ? d : ""; }
const CODE_FORMATS = ["code_128", "code_39", "code_93", "codabar", "itf", "ean_13", "qr_code", "data_matrix"];
let barcodeDet = null;
async function getDetector(){
  if (barcodeDet) return barcodeDet;
  let fm = CODE_FORMATS;
  try { const ok = await BarcodeDetector.getSupportedFormats(); fm = CODE_FORMATS.filter(f => ok.includes(f)); } catch (e) {}
  try { barcodeDet = new BarcodeDetector(fm.length ? { formats: fm } : undefined); } catch (e) { barcodeDet = new BarcodeDetector(); }
  return barcodeDet;
}
/* zone du cadre en pixels réels du capteur, agrandie pour que les barres fines restent nettes pour le détecteur */
function frameCanvas(v){
  const r = frameRect(), vw = v.videoWidth, vh = v.videoHeight;
  const sw = (r.x1 - r.x0) * vw, sh = (r.y1 - r.y0) * vh, sc = Math.min(2.5, Math.max(1, 1400 / sw));
  const c = document.createElement("canvas"); c.width = Math.round(sw * sc); c.height = Math.round(sh * sc);
  const x = c.getContext("2d"); x.imageSmoothingEnabled = false;
  x.drawImage(v, r.x0 * vw, r.y0 * vh, sw, sh, 0, 0, c.width, c.height);
  return c;
}
async function liveBarcode(){
  if (!("BarcodeDetector" in window)) return;
  const run = ++liveRun, det = await getDetector(), v = $("camVideo"), t0 = Date.now();
  let n = 0, hinted = false;
  const loop = async () => {
    if (run !== liveRun || !camStream || capturing) return;
    try {
      const src = v.videoWidth ? (n++ % 3 === 2 ? v : frameCanvas(v)) : null;   // surtout le cadre, parfois l'image entière
      for (const c of src ? await det.detect(src) : []) {
        const d = certFromRaw(c.rawValue);
        if (d) {
          const snap = v.videoWidth ? shrink(v, v.videoWidth, v.videoHeight) : "";
          closeCam(); if (navigator.vibrate) navigator.vibrate(80);
          await setCert(d, snap); toast("Code-barres lu ✅"); return;
        }
      }
    } catch (e) {}
    if (!hinted && Date.now() - t0 > 6000) {
      hinted = true;
      $("camHint").textContent = "Pas lu ? Éloigne un peu le téléphone, touche l'écran pour la mise au point, ou appuie sur 📸 Capturer";
    }
    setTimeout(loop, 150);
  };
  loop();
}
let torchOn = false;
async function toggleTorch(){
  const track = camStream && camStream.getVideoTracks()[0]; if (!track) return;
  torchOn = !torchOn;
  try { await track.applyConstraints({ advanced: [{ torch: torchOn }] }); $("torchBtn").classList.toggle("on", torchOn); }
  catch (e) { torchOn = false; toast("Flash indisponible"); }
}
$("camVideo").addEventListener("click", async () => {      // touche = mise au point
  const track = camStream && camStream.getVideoTracks()[0]; if (!track) return;
  const caps = track.getCapabilities ? track.getCapabilities() : {};
  try {
    if ((caps.focusMode || []).includes("single-shot")) {
      await track.applyConstraints({ advanced: [{ focusMode: "single-shot" }] });
      $("camHint").textContent = "Mise au point…";
      setTimeout(async () => {
        try { if ((caps.focusMode || []).includes("continuous")) await track.applyConstraints({ advanced: [{ focusMode: "continuous" }] }); } catch (e) {}
        $("camHint").textContent = "Cadre la carte entière, sans reflet · touche l'écran pour la mise au point";
      }, 1200);
    }
  } catch (e) {}
});
function closeCam(){
  liveRun++;
  if (camStream) camStream.getTracks().forEach(t => t.stop());
  camStream = null; torchOn = false; $("camBox").classList.add("hide");
}
function frameRect(){
  // zone du cadre, en fraction de l'image vidéo (prend en compte le recadrage "cover" de l'aperçu) + marge
  const v = $("camVideo"), vr = v.getBoundingClientRect(), fr = document.querySelector("#camBox .frame").getBoundingClientRect();
  const vw = v.videoWidth, vh = v.videoHeight, sc = Math.max(vr.width / vw, vr.height / vh);
  const ox = (vr.width - vw * sc) / 2, oy = (vr.height - vh * sc) / 2, m = 0.07;
  let x0 = (fr.left - vr.left - ox) / sc / vw, y0 = (fr.top - vr.top - oy) / sc / vh;
  let x1 = (fr.right - vr.left - ox) / sc / vw, y1 = (fr.bottom - vr.top - oy) / sc / vh;
  const dx = (x1 - x0) * m, dy = (y1 - y0) * m;
  return { x0: Math.max(0, x0 - dx), y0: Math.max(0, y0 - dy), x1: Math.min(1, x1 + dx), y1: Math.min(1, y1 + dy) };
}
function cropFrac(src, w, h, r){
  const sx = r.x0 * w, sy = r.y0 * h, sw = (r.x1 - r.x0) * w, sh = (r.y1 - r.y0) * h;
  const c = document.createElement("canvas"); c.width = Math.round(sw); c.height = Math.round(sh);
  const x = c.getContext("2d"); x.imageSmoothingQuality = "high";
  x.drawImage(src, sx, sy, sw, sh, 0, 0, c.width, c.height);
  return c;
}
function rotate90(bmp){
  const c = document.createElement("canvas"); c.width = bmp.height; c.height = bmp.width;
  const x = c.getContext("2d"); x.translate(c.width, 0); x.rotate(Math.PI / 2); x.drawImage(bmp, 0, 0);
  return c;
}
let capturing = false;
async function captureCam(){
  const v = $("camVideo"); if (!v.videoWidth || capturing) return;
  capturing = true; $("camHint").textContent = "📸 Capture en haute qualité… ne bouge pas";
  const vw = v.videoWidth, vh = v.videoHeight, r = camMode === "sealed" ? { x0: 0, y0: 0, x1: 1, y1: 1 } : frameRect();
  const preview = cropFrac(v, vw, vh, r);          // secours immédiat
  let canvas = null;
  try {
    if ("ImageCapture" in window) {
      const ic = new ImageCapture(camStream.getVideoTracks()[0]);
      let opts = {};
      try { const pc = await ic.getPhotoCapabilities(); if (pc.imageWidth) opts.imageWidth = pc.imageWidth.max; if (torchOn) opts.fillLightMode = "flash"; } catch (e) {}
      const blob = await Promise.race([ic.takePhoto(opts), new Promise((_, rj) => setTimeout(() => rj(new Error("timeout")), 7000))]);
      let src = await createImageBitmap(blob, { imageOrientation: "from-image" });
      let w = src.width, h = src.height;
      if ((w > h) !== (vw > vh)) { src = rotate90(src); w = src.width; h = src.height; }   // capteur tourné
      if (Math.abs(w / h - vw / vh) < 0.04 && w > vw) canvas = cropFrac(src, w, h, r);    // même cadrage, plus de pixels
    }
  } catch (e) {}
  if (!canvas) canvas = preview;
  closeCam(); capturing = false;
  if (navigator.vibrate) navigator.vibrate(60);
  const img = new Image();
  img.onload = () => handleImage(img);
  img.src = canvas.toDataURL("image/jpeg", 0.95);
}
function viewPhoto(src){ if (!src) return; $("viewerImg").src = src; $("viewer").classList.remove("hide"); }
function photoFromFile(input){
  try { sessionStorage.removeItem("pendingCam"); } catch (e) {}
  const f = input.files && input.files[0]; if (!f) return;
  const img = new Image();
  img.onload = () => handleImage(img);
  img.onerror = () => toast("Image illisible");
  img.src = URL.createObjectURL(f);
  input.value = "";
}
function handleImage(img){
  if (camMode === "sealed") { camMode = "card"; identifySealed(img); return; }
  (async () => {
    if (!cur) newCurrent(isLoose(grader) ? "" : $("cert").value.replace(/\D/g, ""));
    cur.photo = shrink(img, img.naturalWidth, img.naturalHeight);
    renderPhoto(); await saveHist();
    $("addZone").classList.remove("hide");
    toast("Photo enregistrée");
    lastImg = img;
    if (camMode === "slab") { camMode = "card"; slabFromImage(img); }
    else if (isLoose(cur.grader) && aiOn) identifyAI(img);
    else if (isLoose(cur.grader) && ["Pokemon", "OnePiece", undefined].includes(cur.game)) recognizeCard(img);
  })().catch(e => toast("Erreur photo : " + e.message));
}

/* ---------- Scan ---------- */
let stream = null, scanning = false;
async function toggleScan(){
  if (scanning) return stopScan();
  if (!("BarcodeDetector" in window)) { $("msg").innerHTML = '<div class="card err">Scan non supporté ici : utilise Chrome, ou tape le numéro.</div>'; return; }
  try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1280 } } }); }
  catch (e) { $("msg").innerHTML = '<div class="card err">Accès caméra refusé : ' + esc(e.message) + '</div>'; return; }
  const v = $("video"); v.srcObject = stream; v.style.display = "block"; await v.play();
  scanning = true;
  const det = new BarcodeDetector();
  const loop = async () => {
    if (!scanning) return;
    try {
      for (const c of await det.detect(v)) {
        let raw = c.rawValue || "";
        const m = raw.match(/(\d{6,})\D*$/);               // QR code avec URL : on garde le dernier long nombre
        const d = m ? m[1] : raw.replace(/\D/g, "");
        if (d.length >= 6) {
          const snap = v.videoWidth ? shrink(v, v.videoWidth, v.videoHeight) : "";
          stopScan(); if (navigator.vibrate) navigator.vibrate(80);
          await setCert(d, snap); return;
        }
      }
    } catch (e) {}
    requestAnimationFrame(loop);
  };
  loop();
}
function stopScan(){
  scanning = false;
  if (stream) stream.getTracks().forEach(t => t.stop());
  stream = null; $("video").style.display = "none";
}

/* ---------- Historique ---------- */
async function saveHist(){
  if (!cur || (!cur.cert && !cur.name && !cur.photo)) return;
  cur.saved = true;
  const { saved, ...rec } = cur;
  await put("history", rec);
  const h = (await all("history")).sort((a, b) => b.ts - a.ts);
  for (const old of h.slice(60)) await del("history", old.id);
  renderHist();
}
function thumb(x){ return x.photo ? `<img class="thumb" src="${x.photo}">` : '<div class="thumb">🃏</div>'; }
function ownedKey(x){ return x.cert ? x.grader + ":" + x.cert : ""; }
async function renderHist(){
  const h = (await all("history")).sort((a, b) => b.ts - a.ts);
  const owned = new Set((await all("vault")).map(ownedKey).filter(Boolean));
  $("hist").innerHTML = h.length ? h.map(x => `
    <div class="item">
      ${thumb(x)}
      <div class="info" onclick="openHist('${esc(x.id)}')">
        <div class="t">${esc(x.name || "(sans nom)")}</div>
        <div class="m">${badge(x)} ${x.lang ? esc(x.lang) + " ·" : ""} ${x.cert ? "#" + esc(x.cert) : ""} ${owned.has(ownedKey(x)) ? '<span class="own">● Vault</span>' : ""}</div>
      </div>
      <button class="del" onclick="delHist('${esc(x.id)}')">✕</button>
    </div>`).join("") : '<div class="mut" style="padding:10px 0">Tes scans apparaîtront ici</div>';
}
async function openHist(id){
  const x = (await all("history")).find(h => h.id === id); if (!x) return;
  cur = x; cur.saved = true; fillForm(); $("msg").innerHTML = ""; $("result").scrollIntoView({ behavior: "smooth", block: "start" });
  loadPSA();
}
async function delHist(id){ await del("history", id); renderHist(); }
async function clearHist(){ if (confirm("Vider tout l'historique ? (le Vault n'est pas touché)")) { await clearStore("history"); renderHist(); } }
