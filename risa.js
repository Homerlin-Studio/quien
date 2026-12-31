// «No te rías» en el móvil del gracioso: cámara + detector de sonrisa.
// El detector (MediaPipe Face Landmarker, en vendor/mediapipe) funciona dentro del navegador del
// móvil: la imagen no sale hacia ningún servidor. Solo viajan a la tele de la partida el nivel de
// sonrisa y fotos pequeñas (240x180) para que todos vean la cara de la víctima.
// Si el detector no arranca en ese móvil, la cámara se abre igual y el gracioso marca la risa con un botón.
// La cámara vive en una capa propia fuera de #app, para que los repintados no la corten.
window.QLSRisa = (function () {
  const BASE = new URL('vendor/mediapipe/', location.href).href;
  let lm = null, loading = null, stream = null, facing = 'environment', raf = 0, lastDet = 0;
  let take = null, send = null, phase = '', paused = false, deadline = 0;
  let face = false, smile = 0, faceSince = 0, base = [], thr = 0.5, over = 0, laughed = null;
  let lastLvl = 0, lastPic = 0, lastReady = 0, lastLaugh = 0;
  let caller = null, call = null; // vídeo en directo hacia la tele (si la red lo permite)
  const diag = (kind, detail) => { if (send) send({ t: 'diag', kind, detail }); };
  let VV = null, FS = null, OPTS = null, detErr = 0, cpuTried = false;
  let manual = false, manualReady = false, why = '', slow = 0; // manual: sin detector, decide el gracioso con un botón

  // ---------- Capa de la cámara ----------
  const box = document.createElement('div');
  box.className = 'risa-cam'; box.hidden = true;
  box.innerHTML = '<div class="rc-top"><b id="rcTitle"></b><span id="rcTime"></span></div>' +
    '<div class="rc-view"><video playsinline muted autoplay></video><div class="rc-face" id="rcFace">Buscando la cara…</div></div>' +
    '<div class="rc-meter"><i id="rcLvl"></i><span></span></div><p class="rc-msg" id="rcMsg"></p>' +
    '<button type="button" class="big go" id="rcHand" hidden></button>' +
    '<div class="rc-btns"><button type="button" id="rcFlip">🔄 Cambiar cámara</button></div>';
  document.body.appendChild(box);
  const video = box.querySelector('video'), $ = (id) => document.getElementById(id);
  const cv = document.createElement('canvas'); cv.width = 240; cv.height = 180;
  $('rcFlip').addEventListener('click', () => { facing = facing === 'user' ? 'environment' : 'user'; camOn().catch(() => {}); });
  // Botón del modo manual: primero «empezar», después «¡Se ha reído!».
  $('rcHand').addEventListener('click', () => {
    if (!manual || paused) return;
    if (phase === 'risaPrep') manualReady = true;
    else if (phase === 'risaPlay' && laughed == null) laughed = snap() || '';
    tick();
  });

  // ---------- Detector ----------
  // Los iPhone con iOS anterior al 16.4 no admiten WebAssembly SIMD, que la versión nueva de MediaPipe exige.
  // Para ellos está vendor/mediapipe/legacy (0.10.21, la última 0.10 estable, con su versión sin SIMD).
  const SIMD = (() => { try { return WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11])); } catch (e) { return false; } })();
  function load() {
    if (loading) return loading;
    loading = (async () => {
      const LIB = SIMD ? BASE : BASE + 'legacy/';
      const V = await import(LIB + 'vision_bundle.mjs');
      const files = await V.FilesetResolver.forVisionTasks(LIB.replace(/\/$/, ''));
      const opts = (delegate) => ({ baseOptions: { modelAssetPath: BASE + 'face_landmarker.task', delegate }, runningMode: 'VIDEO', numFaces: 1, outputFaceBlendshapes: true });
      // En iPhone/iPad el modo GPU a veces «carga» pero luego no detecta nada: allí se usa la CPU.
      const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      VV = V; FS = files; OPTS = opts;
      if (ios) lm = await V.FaceLandmarker.createFromOptions(files, opts('CPU'));
      else {
        try { lm = await V.FaceLandmarker.createFromOptions(files, opts('GPU')); }
        catch (e) { lm = await V.FaceLandmarker.createFromOptions(files, opts('CPU')); }
      }
      return lm;
    })();
    loading.catch(() => { loading = null; });
    return loading;
  }
  async function camOn() {
    camOff();
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: facing }, width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
    video.srcObject = stream;
    video.classList.toggle('mirror', facing === 'user');
    try { await video.play(); } catch (e) {}
    if (take != null) dial();
  }
  function camOff() { hang(); if (stream) stream.getTracks().forEach((t) => t.stop()); stream = null; video.srcObject = null; }
  // Vídeo fluido en la tele: la cámara va por WebRTC como una videollamada sin sonido. Las fotos
  // pequeñas siguen llegando como respaldo (y para la foto del momento de la risa).
  // Lo que se envía a la tele es un lienzo con la imagen ya derecha: algunas teles (LG, Samsung)
  // ignoran la marca de giro del vídeo del iPhone y mostraban la cara tumbada.
  const out = document.createElement('canvas');
  let outStream = null, outT = 0;
  function outDraw(now) {
    if (!outStream || !stream || video.readyState < 2 || now - outT < 60) return;
    outT = now;
    const w = video.videoWidth, h = video.videoHeight; if (!w || !h) return;
    const k = Math.min(1, 480 / Math.max(w, h)), W = Math.round(w * k), H = Math.round(h * k);
    if (out.width !== W || out.height !== H) { out.width = W; out.height = H; }
    out.getContext('2d').drawImage(video, 0, 0, W, H);
  }
  function sendStream() {
    if (!out.captureStream) return stream;
    if (!outStream) { outDraw(1e12); outStream = out.captureStream(15); }
    return outStream;
  }
  function dial() {
    hang();
    if (!caller || !stream) return;
    call = caller(sendStream());
    diag('videoLlamada', { ok: !!call });
    if (call) call.on('close', () => { call = null; });
  }
  function hang() { if (call) { try { call.close(); } catch (e) {} } call = null; }

  // Arranca cámara + detector (tras el toque en «Activar cámara»). Devuelve true si todo va.
  async function begin(t, sender, selfie, videoCall) {
    take = t; send = sender; caller = videoCall || null; facing = selfie ? 'user' : 'environment';
    base = []; laughed = null; over = 0; faceSince = 0; params();
    manual = false; manualReady = false; why = ''; face = false; smile = 0;
    // La cámara no espera al detector: se ve al momento y, si el detector falla o tarda, se sigue a mano.
    const goManual = (reason) => { if (take !== t || manual || lm) return; manual = true; diag('manual', { why: reason, simd: SIMD }); };
    load().catch((e) => goManual(errText(e)));
    setTimeout(() => goManual('lento'), 12000);
    try { await camOn(); }
    catch (e) { diag('camara', { ok: false, err: errText(e) }); why = camWhy(e); if (take === t) stop(); return false; }
    if (take !== t) { if (take == null) camOff(); return false; } // el turno terminó mientras se pedía el permiso
    diag('camara', { ok: true, simd: SIMD, w: video.videoWidth, h: video.videoHeight, call: !!call, cpu: cpuTried || /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) });
    box.hidden = false;
    if (!raf) raf = requestAnimationFrame(loop);
    return true;
  }
  const errText = (e) => e ? (e.name || 'Error') + ': ' + String(e.message || '').slice(0, 160) : 'Error';
  function camWhy(e) {
    const n = e && e.name;
    if (n === 'NotAllowedError' || n === 'SecurityError') return 'El navegador ha bloqueado la cámara. Toca el icono que hay junto a la dirección, permite la cámara para esta página y prueba otra vez.';
    if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'Este móvil no encuentra ninguna cámara.';
    if (n === 'NotReadableError' || n === 'AbortError') return 'Otra aplicación está usando la cámara. Ciérrala y prueba otra vez.';
    return 'No he podido abrir la cámara. Recarga la página y prueba otra vez.';
  }
  function stop() {
    take = null; camOff(); box.hidden = true;
    if (raf) cancelAnimationFrame(raf); raf = 0;
  }
  const active = () => take != null && !box.hidden;

  // Sensibilidad. Una sonrisa leve con la boca cerrada ya da 0,3-0,5 en mouthSmile; una carcajada, 0,8-1.
  // risometro.html (página de pruebas) puede guardar otros valores en este móvil (localStorage qls-risa).
  const DEF = {
    rise: 0.14,   // cuánto debe subir sobre su «cara seria» para contar como risa
    min: 0.24, max: 0.5, // límites del umbral
    hold: 100,    // ms seguidos por encima del umbral
    cheek: 0.3, eyes: 0.1, jaw: 0.2, // cuánto suman mejillas, ojos y boca abierta
  };
  let P = DEF;
  function params() {
    try { P = Object.assign({}, DEF, JSON.parse(localStorage.getItem('qls-risa') || '{}')); } catch (e) { P = DEF; }
    return P;
  }
  function score(cats) {
    const g = (n) => { const c = cats.find((x) => x.categoryName === n); return c ? c.score : 0; };
    const l = g('mouthSmileLeft'), r = g('mouthSmileRight');
    // Media de las dos comisuras, pero una sonrisa torcida (solo un lado) también vale.
    const s = Math.max((l + r) / 2, Math.max(l, r) * 0.8);
    // Mejillas y ojos que se achinan (risa de verdad) y boca que se abre al reír suman un poco,
    // en proporción a la sonrisa que ya haya: así hablar, bostezar o entornar los ojos solos no cuentan.
    const cheek = (g('cheekSquintLeft') + g('cheekSquintRight')) / 2;
    const eyes = (g('eyeSquintLeft') + g('eyeSquintRight')) / 2;
    const extra = Math.min(1, s / 0.2) * (cheek * P.cheek + eyes * P.eyes + g('jawOpen') * P.jaw);
    return Math.min(1, s + extra);
  }
  function loop(now) {
    raf = requestAnimationFrame(loop);
    outDraw(now);
    if (!stream || video.readyState < 2 || now - lastDet < 70 + slow) return;
    lastDet = now;
    // Aunque el detector falle, las fotos siguen llegando a la tele (tick), para que se vea la imagen.
    if (!lm || manual) { tick(); return; }
    let r = null;
    const t0 = performance.now();
    try {
      r = lm.detectForVideo(video, now); detErr = 0;
      // En móviles lentos se deja un respiro entre análisis para que la imagen no se congele.
      const ms = performance.now() - t0; slow = ms > 70 ? Math.min(400, ms * 1.4) : 0;
    }
    catch (e) {
      // Si el detector falla una y otra vez (GPU que no funciona), se rehace con la CPU una vez.
      if (detErr === 0) diag('detector', { err: e ? (e.name || 'Error') + ': ' + String(e.message || '').slice(0, 160) : null });
      if (++detErr === 15 && !cpuTried && VV) { cpuTried = true; const old = lm; lm = null; VV.FaceLandmarker.createFromOptions(FS, OPTS('CPU')).then((x) => { lm = x; try { old.close(); } catch (z) {} }).catch(() => { lm = old; }); }
      if (detErr >= 60 && !manual && lm) { manual = true; diag('manual', { why: 'detector' }); }
      tick(); return;
    }
    const cats = r && r.faceBlendshapes && r.faceBlendshapes[0] && r.faceBlendshapes[0].categories;
    face = !!cats;
    const raw = cats ? score(cats) : 0;
    // Suavizado ligero: quita el temblor de un fotograma sin retrasar la detección.
    smile = face ? smile * 0.4 + raw * 0.6 : 0;
    if (face && !faceSince) faceSince = Date.now(); if (!face) faceSince = 0;
    tick();
  }

  function snap() {
    const w = video.videoWidth, h = video.videoHeight;
    if (!w || !h) return null;
    // La foto sigue la orientación de la cámara (vertical con el móvil de pie) para que la cara no quede recortada.
    if ((h > w) !== (cv.height > cv.width)) { const t = cv.width; cv.width = cv.height; cv.height = t; }
    const k = Math.max(cv.width / w, cv.height / h), sw = cv.width / k, sh = cv.height / k;
    const x = cv.getContext('2d');
    x.drawImage(video, (w - sw) / 2, (h - sh) / 2, sw, sh, 0, 0, cv.width, cv.height);
    try { return cv.toDataURL('image/jpeg', 0.6); } catch (e) { return null; }
  }

  function tick() {
    const now = Date.now();
    const faceEl = $('rcFace');
    faceEl.textContent = manual ? 'Tú decides si se ríe' : face ? '✓ Cara detectada' : lm ? 'No veo la cara: apunta de frente' : 'Preparando el detector…';
    faceEl.classList.toggle('ok', face || manual);
    const hand = $('rcHand');
    hand.hidden = !manual || phase === 'risaCount';
    hand.disabled = paused || (phase === 'risaPrep' ? manualReady : laughed != null);
    const ht = phase === 'risaPlay' ? '😂 ¡Se ha reído!' : '▶️ Ya le veo la cara: ¡empezar!';
    if (hand.textContent !== ht) hand.textContent = ht;
    if (paused || !send) return;
    if (phase === 'risaPrep' && (manual ? manualReady : faceSince && now - faceSince > 800) && now - lastReady > 1000) { lastReady = now; send({ t: 'risaReady', take }); }
    if (phase === 'risaCount' && face) base.push(smile);
    if (phase === 'risaPlay') {
      if (!thr || base.length) {
        const b = base.length ? base.slice().sort((a, c) => a - c)[Math.floor(base.length / 2)] : 0.08;
        thr = Math.max(P.min, Math.min(P.max, b + P.rise)); base = [];
      }
      if (laughed == null) {
        // Histéresis: el contador no se reinicia por un fotograma que baje un pelo del umbral.
        if (face && smile >= thr) over = over || now;
        else if (!face || smile < thr * 0.85) over = 0;
        if (over && now - over >= P.hold) laughed = snap() || '';
      }
      if (laughed != null && now - lastLaugh > 500) { lastLaugh = now; send({ t: 'risaLaugh', take, pic: laughed || undefined }); }
    }
    if ((phase === 'risaPlay' || phase === 'risaCount') && now - lastLvl > 200) {
      lastLvl = now;
      const m = { t: 'risaLvl', take, v: Math.min(1, smile / (thr || 0.5) * 0.6), face: face || manual };
      if (now - lastPic > (call && call.open ? 1000 : 400)) { lastPic = now; const p = snap(); if (p && p.length < 58000) m.pic = p; }
      send(m);
    }
    $('rcLvl').style.width = Math.round(Math.min(1, smile / (thr || 0.5) * 0.6) * 100) + '%';
    const left = Math.max(0, deadline - now);
    $('rcTime').textContent = phase === 'risaPlay' ? Math.ceil(left / 1000) + ' s' : '';
  }

  // Llamado por phone.js con cada estado de la tele.
  function update(S, sender) {
    const R = S && S.round === 14 && S.risa;
    if (!R || R.role !== 'joker' || !['risaPrep', 'risaCount', 'risaPlay'].includes(S.phase) || (take != null && take !== R.take)) { if (take != null) stop(); return; }
    send = sender; phase = S.phase; paused = !!S.paused;
    if (S.phase === 'risaPlay') deadline = Date.now() + (R.remain || 0);
    if (S.phase === 'risaCount') { thr = 0; }
    const v = R.victim ? R.victim.name : '';
    $('rcTitle').textContent = S.phase === 'risaPlay' ? '¡Haz reír a ' + v + '!' : S.phase === 'risaCount' ? '¡Prepárate!' : 'Apunta a la cara de ' + v;
    $('rcMsg').textContent = S.phase === 'risaPrep' ? (face ? 'Perfecto, mantén la cara en el centro…' : 'Que se vea toda su cara, de frente y con luz.')
      : S.phase === 'risaCount' ? v + ': ¡cara seria!' : manual ? 'Si se ríe, pulsa el botón. ¡Todos lo ven en la tele!' : 'Que no salga de la imagen. Si sonríe, ¡ganas!';
  }

  return { DEF, score, params, load, begin, stop, update, active, get why() { return why; }, get take() { return take; } };
})();
