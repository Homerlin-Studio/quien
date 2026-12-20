// «No te rías» en el móvil del gracioso: cámara + detector de sonrisa.
// El detector (MediaPipe Face Landmarker, en vendor/mediapipe) funciona dentro del navegador del
// móvil: la imagen no sale hacia ningún servidor. Solo viajan a la tele de la partida el nivel de
// sonrisa y fotos pequeñas (240x180) para que todos vean la cara de la víctima.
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

  // ---------- Capa de la cámara ----------
  const box = document.createElement('div');
  box.className = 'risa-cam'; box.hidden = true;
  box.innerHTML = '<div class="rc-top"><b id="rcTitle"></b><span id="rcTime"></span></div>' +
    '<div class="rc-view"><video playsinline muted autoplay></video><div class="rc-face" id="rcFace">Buscando la cara…</div></div>' +
    '<div class="rc-meter"><i id="rcLvl"></i><span></span></div><p class="rc-msg" id="rcMsg"></p>' +
    '<div class="rc-btns"><button type="button" id="rcFlip">🔄 Cambiar cámara</button></div>';
  document.body.appendChild(box);
  const video = box.querySelector('video'), $ = (id) => document.getElementById(id);
  const cv = document.createElement('canvas'); cv.width = 240; cv.height = 180;
  $('rcFlip').addEventListener('click', () => { facing = facing === 'user' ? 'environment' : 'user'; camOn().catch(() => {}); });

  // ---------- Detector ----------
  function load() {
    if (loading) return loading;
    loading = (async () => {
      const V = await import(BASE + 'vision_bundle.mjs');
      const files = await V.FilesetResolver.forVisionTasks(BASE.replace(/\/$/, ''));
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
    try {
      await Promise.all([camOn(), load()]);
    } catch (e) { diag('camara', { ok: false, err: e ? (e.name || 'Error') + ': ' + String(e.message || '').slice(0, 160) : null }); stop(); return false; }
    diag('camara', { ok: true, w: video.videoWidth, h: video.videoHeight, call: !!call, cpu: cpuTried || /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) });
    box.hidden = false;
    if (!raf) raf = requestAnimationFrame(loop);
    return true;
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
    if (!stream || video.readyState < 2 || now - lastDet < 70) return;
    lastDet = now;
    // Aunque el detector falle, las fotos siguen llegando a la tele (tick), para que se vea la imagen.
    if (!lm) { tick(); return; }
    let r = null;
    try { r = lm.detectForVideo(video, now); detErr = 0; }
    catch (e) {
      // Si el detector falla una y otra vez (GPU que no funciona), se rehace con la CPU una vez.
      if (detErr === 0) diag('detector', { err: e ? (e.name || 'Error') + ': ' + String(e.message || '').slice(0, 160) : null });
      if (++detErr === 15 && !cpuTried && VV) { cpuTried = true; const old = lm; lm = null; VV.FaceLandmarker.createFromOptions(FS, OPTS('CPU')).then((x) => { lm = x; try { old.close(); } catch (z) {} }).catch(() => { lm = old; }); }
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
    faceEl.textContent = face ? '✓ Cara detectada' : 'No veo la cara: apunta de frente';
    faceEl.classList.toggle('ok', face);
    if (paused || !send) return;
    if (phase === 'risaPrep' && faceSince && now - faceSince > 800 && now - lastReady > 1000) { lastReady = now; send({ t: 'risaReady', take }); }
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
      const m = { t: 'risaLvl', take, v: Math.min(1, smile / (thr || 0.5) * 0.6), face };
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
      : S.phase === 'risaCount' ? v + ': ¡cara seria!' : 'Que no salga de la imagen. Si sonríe, ¡ganas!';
  }

  return { DEF, score, params, load, begin, stop, update, active, get take() { return take; } };
})();
