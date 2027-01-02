// Móvil del concursante: pulsador A/B/C/D, votos, apuestas y elecciones.
// Para el anfitrión, además, los controles de la partida.
(function () {
  const { LEVELS, LEVEL_ORDER, LETTERS, COLORS, OPT_COLORS, esc } = QLS;
  const app = document.getElementById('app');
  const params = new URLSearchParams(location.search);
  let code = (params.get('s') || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);

  let profile = {};
  const store = QLSNet.LOCAL ? sessionStorage : localStorage; // en pruebas locales cada pestaña es un móvil
  try { profile = JSON.parse(store.getItem('qls-profile') || '{}'); } catch (e) {}
  if (!profile.id) profile.id = 'p' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  if (!profile.color) profile.color = COLORS[Math.floor(Math.random() * COLORS.length)];
  if (!profile.level) profile.level = 'm';
  const save = () => { try { store.setItem('qls-profile', JSON.stringify(profile)); } catch (e) {} };

  let editName = false; // el jugador está corrigiendo su nombre en la sala
  let lastHtml = '', net = null, S = null, status = 'idle', joined = false, deadline = 0, total = 1;
  let touchAt = 0, repaintLater = false, repaintT = null; // toque en curso sobre un botón (ver render)
  let finalAt = 0;
  let pickRival = null, betOn = null, betAmt = 50; // elecciones locales antes de enviar

  function send(m) { net && net.send(m); }
  // ---------- Diagnóstico ----------
  // Datos técnicos (modelo, navegador, permisos, errores) para la tele. Solo se guardan si la cuenta
  // de la tele es de pruebas; si no, la tele los descarta. Nunca viaja audio, imagen ni nombre real.
  const UA = navigator.userAgent;
  const DEV = (() => {
    const ipad = /iPad/.test(UA) || (/Macintosh/.test(UA) && navigator.maxTouchPoints > 1);
    const os = /iPhone/.test(UA) ? 'iPhone' : ipad ? 'iPad' : /Android/.test(UA) ? 'Android' : /Windows/.test(UA) ? 'Windows' : /Mac/.test(UA) ? 'Mac' : 'Otro';
    const v = (UA.match(/OS (\d+[_.]\d+)/) || UA.match(/Version\/(\d+\.\d+)/) || UA.match(/Android (\d+)/) || [])[1];
    const br = /CriOS|Chrome/.test(UA) ? 'Chrome' : /FxiOS|Firefox/.test(UA) ? 'Firefox' : /EdgiOS|Edg\//.test(UA) ? 'Edge' : /SamsungBrowser/.test(UA) ? 'Samsung' : /Safari/.test(UA) ? 'Safari' : 'WebView';
    return os + (v ? ' ' + v.replace('_', '.') : '') + ' · ' + br;
  })();
  const dgQ = [];
  function dg(kind, detail) {
    const m = { t: 'diag', dev: DEV, kind, detail: detail || null };
    if (net && status === 'open') net.send(m); else { dgQ.push(m); if (dgQ.length > 30) dgQ.shift(); }
  }
  const errName = (e) => (e ? (e.name || 'Error') + ': ' + String(e.message || '').slice(0, 160) : null);
  addEventListener('error', (e) => dg('error', { msg: String(e.message).slice(0, 300), at: (e.filename || '').split('/').pop() + ':' + e.lineno }));
  addEventListener('unhandledrejection', (e) => dg('error', { msg: errName(e.reason) }));
  document.addEventListener('visibilitychange', () => dg(document.hidden ? 'oculta' : 'visible', { phase: S && S.phase }));
  // Pulsaciones y decisiones: se reenvían hasta que la tele confirma que las ha recibido.
  function sure(m, done, ttl) { if (net) net.sendSure(m, done, ttl); }
  // Pulsación de juego (respuesta, voto, pulsador…): se enciende al tocar y queda como «Enviando…» hasta que la tele
  // la da por buena. Lleva la pantalla en la que se hizo (pk) para que, si llega tarde, no cuente en la siguiente.
  let tap = null; // { pk, c, acked }
  const tapped = () => (tap && S && tap.pk === S.pk ? tap.c : null);
  function press(m, c) {
    if (!S || S.pk == null) { sure(m); return; }
    const mine = tap = { pk: S.pk, c, acked: false };
    sure(Object.assign({ pk: S.pk }, m), (ok) => { if (ok) mine.acked = true; else if (tap === mine) untap(); }, 25000);
  }
  function untap() { tap = null; lastHtml = ''; render(); }
  const timeUp = () => S.phase === 'question' && !!S.q && !S.paused && Date.now() >= deadline;

  // ---------- Selfie ----------
  // Abre la cámara frontal (o la galería), recorta al centro y lo reduce a 160x160 en JPEG (~8 KB).
  // La foto solo viaja del móvil a la tele de la partida; no se sube a ningún servidor.
  // Un único <input> fuera de #app: así sobrevive a los repintados mientras la cámara está abierta.
  
  const picker = document.createElement('input');
  picker.type = 'file'; picker.accept = 'image/*'; picker.setAttribute('capture', 'user'); picker.id = 'selfie'; picker.hidden = true;
  document.body.appendChild(picker);
  let onPic = null;
  picker.onchange = () => {
    const f = picker.files && picker.files[0]; picker.value = '';
    if (f) shrinkPic(f).then((pic) => { profile.pic = pic; save(); if (onPic) onPic(pic); }).catch(() => {});
  };
  function shrinkPic(file) {
    return new Promise((ok, ko) => {
      const url = URL.createObjectURL(file), img = new Image();
      img.onload = () => {
        const S = 160, c = document.createElement('canvas'); c.width = c.height = S;
        const m = Math.min(img.naturalWidth, img.naturalHeight);
        const x = c.getContext('2d');
        x.drawImage(img, (img.naturalWidth - m) / 2, (img.naturalHeight - m) / 2.6, m, m, 0, 0, S, S);
        URL.revokeObjectURL(url); ok(c.toDataURL('image/jpeg', 0.75));
      };
      img.onerror = () => { URL.revokeObjectURL(url); ko(); };
      img.src = url;
    });
  }
  function bindSelfie(after) {
    app.querySelectorAll('[data-selfie]').forEach((b) => b.onclick = (e) => {
      e.preventDefault();
      if (b.dataset.selfie === 'off') { profile.pic = null; save(); after(); return; }
      onPic = after; picker.click();
    });
  }
  const picBadge = (color, name, cls) => '<div class="badge-big' + (cls ? ' ' + cls : '') + '" style="--pc:' + color + '">' +
    (profile.pic ? '<img src="' + profile.pic + '" alt="">' : esc((name || '?').slice(0, 1).toUpperCase())) + '</div>';
  const selfieBtns = () => '<div class="selfie-btns"><button type="button" class="ghost-btn" data-selfie="on">📸 ' + (profile.pic ? 'Repetir selfie' : 'Hazte un selfie') + '</button>' +
    (profile.pic ? '<button type="button" class="ghost-btn" data-selfie="off">Quitar</button>' : '') + '</div>';

  // ---------- Micrófono del karaoke ----------
  // El tono se calcula aquí mismo; a la tele solo viajan la nota detectada y la puntuación.
  const P = window.QLSPitch;
  let mic = null, micErr = false, sing = null, readySent = null, micBusy = null;
  // Explica por qué no se ha podido abrir el micrófono (en tablets suele ser el permiso o que otra app lo usa).
  function micWhy(e) {
    const n = e && e.name;
    if (!window.isSecureContext) return 'Abre el juego con https:// para poder usar el micrófono.';
    if (n === 'NotAllowedError' || n === 'SecurityError') return 'El navegador ha bloqueado el micrófono. Toca el candado o el icono junto a la dirección, permite el micrófono para esta página y vuelve a pulsar el botón.';
    if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'No encuentro ningún micrófono en este dispositivo.';
    if (n === 'NotReadableError' || n === 'AbortError') return 'Otra app está usando el micrófono (una llamada, una grabadora…). Ciérrala y vuelve a pulsar el botón.';
    return 'No he podido usar el micrófono. Revisa el permiso del navegador y prueba otra vez.';
  }
  const micAsk = (c) => navigator.mediaDevices.getUserMedia({ audio: c });
  function micOn() {
    if (mic) { try { if (mic.ctx.state !== 'running') mic.ctx.resume(); } catch (e) {} return Promise.resolve(true); }
    if (micBusy) return micBusy; // un segundo toque mientras el navegador pregunta el permiso no abre otra petición
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { micErr = micWhy(null); return Promise.resolve(false); }
    let ctx = null;
    try { ctx = new AC(); ctx.resume(); } catch (e) {} // se crea dentro del toque para que iOS lo permita
    micBusy = micAsk({ echoCancellation: false, noiseSuppression: false, autoGainControl: false })
      // Algunas tablets rechazan esas opciones: se reintenta con el micrófono tal cual.
      .catch((e) => (e && (e.name === 'OverconstrainedError' || e.name === 'TypeError') ? micAsk(true) : Promise.reject(e)))
      .then((stream) => {
        if (!ctx || ctx.state === 'closed') ctx = new AC();
        const src = ctx.createMediaStreamSource(stream), an = ctx.createAnalyser(), mute = ctx.createGain();
        an.fftSize = 2048; mute.gain.value = 0;
        src.connect(an); an.connect(mute).connect(ctx.destination);
        mic = { stream, ctx, an, buf: new Float32Array(2048), k: 0, gate: null, lvls: [] };
        // Si el sistema corta el micrófono (bloqueo de pantalla, llamada…), se vuelve a ofrecer el botón.
        stream.getAudioTracks().forEach((t) => t.addEventListener('ended', () => { if (mic && mic.stream === stream) { micOff(); lastHtml = ''; render(); } }));
        try { ctx.resume(); } catch (e) {} // iOS/iPadOS a veces deja el audio en pausa tras conceder el permiso
        micErr = false;
        const tr = stream.getAudioTracks()[0], st = tr && tr.getSettings ? tr.getSettings() : {};
        dg('micro', { ok: true, ctx: ctx.state, sr: ctx.sampleRate, label: tr ? tr.label.slice(0, 40) : '', agc: st.autoGainControl, ns: st.noiseSuppression, ec: st.echoCancellation });
        return true;
      })
      .catch((e) => { dg('micro', { ok: false, err: errName(e), secure: window.isSecureContext }); micErr = micWhy(e); try { ctx && ctx.close(); } catch (x) {} return false; })
      .finally(() => { micBusy = null; });
    return micBusy;
  }
  // Con el audio en pausa el nivel sale a cero y parece que no oye: cualquier toque lo reanuda.
  document.addEventListener('pointerup', () => { if (mic && mic.ctx.state !== 'running') { try { mic.ctx.resume(); } catch (e) {} } }, true);
  function micOff() {
    if (!mic) return;
    try { mic.stream.getTracks().forEach((t) => t.stop()); mic.ctx.close(); } catch (e) {}
    mic = null; sing = null;
  }
  function micTick() {
    if (!mic) return;
    mic.an.getFloatTimeDomainData(mic.buf);
    const lv = P.rms(mic.buf);
    // Ruido de fondo de los últimos 10 s (percentil 10): el umbral de voz se adapta a cada micrófono,
    // porque sin control de ganancia hay móviles que captan la voz muy flojita. Mientras se canta no se
    // recalcula (la propia voz no cuenta como ruido) y nunca es más exigente que el umbral fijo de antes.
    const singing = S && ['ecoSing', 'notaSing', 'ascPlay', 'ascCal', 'karaSing'].includes(S.phase);
    if (!singing) { mic.lvls.push(lv); if (mic.lvls.length > 200) mic.lvls.shift(); }
    if (mic.lvls.length && (!(++mic.k % 10) || mic.gate == null) && !singing) { const so = mic.lvls.slice().sort((a, b) => a - b); mic.gate = Math.max(0.003, Math.min(0.012, so[Math.floor(so.length / 10)] * 3)); }
    const meter = document.getElementById('lvl');
    if (meter) meter.style.width = Math.min(100, Math.round(lv / ((mic.gate || 0.012) * 5) * 100)) + '%';
    voiceTick(lv);
    if (!sing) return;
    const song = sing.song, s = (Date.now() - sing.t0) / 1000 - song.countIn * song.spb;
    const f = s >= -0.3 && lv > 0.006 ? P.yin(mic.buf, mic.ctx.sampleRate) : null;
    const m = sing.scorer.push(s, f, lv);
    if (s >= 0 && s <= song.dur + 0.3 && ++sing.n % 2 === 0) send({ t: 'pitch', take: sing.take, s: Math.round(s * 100) / 100, m: m != null ? Math.round(m * 100) / 100 : -1 });
    const live = document.getElementById('live');
    if (live && sing.scorer.live.length) live.textContent = Math.round(100 * sing.scorer.live.reduce((a, b) => a + b, 0) / sing.scorer.live.length) + ' %';
    const cd = document.getElementById('cd');
    if (cd) cd.textContent = s < 0 ? Math.ceil(-s / song.spb) : s > song.dur ? '¡Hecho!' : '¡Canta!';
    if (s > song.dur + 0.4 && !sing.sent) {
      sing.sent = true;
      sure({ t: 'karaScore', take: sing.take, score: sing.scorer.score(), pct: Math.round(sing.scorer.pct() * 1000) / 1000 });
    }
  }
  setInterval(micTick, 50);
  function karaState(prev) {
    const K = S.kara;
    if (S.round !== 6 || !K) { if (![11, 12, 13].includes(S.round)) micOff(); readySent = null; return; }
    if (S.phase === 'karaPrep') deadlineFor(K.remain, 25000);
    if (!K.isSinger) { if (sing) sing = null; return; }
    if (S.phase === 'karaPrep' && mic && readySent !== K.singer.id + K.song) { readySent = K.singer.id + K.song; sure({ t: 'karaReady', ok: true }); }
    if (S.phase === 'karaSing' && K.startIn != null && (!sing || sing.take !== K.take)) {
      const song = QLS_SONGS.get(K.song);
      sing = { take: K.take, t0: Date.now() + K.startIn, song, scorer: new P.Scorer(song), sent: false, n: 0 };
    }
    if (S.phase !== 'karaSing' && sing && sing.sent) sing = null;
  }

  // ---------- Retos de voz: eco, nota aguantada y ascensor ----------
  let micSentFor = null, eco = null, nota = null, asc = null, cal = null, lateAt = 0;
  // Vista del reto de voz en curso y si a este jugador aún le queda turno por jugar.
  const VOICE_END = { 11: 'ecoWinner', 12: 'notaResult', 13: 'ascResult' }, VOICE_PRE = { 11: 'eco', 12: 'nota', 13: 'asc' };
  function voiceView() {
    if (!S || !VOICE_PRE[S.round] || !S.phase.startsWith(VOICE_PRE[S.round]) || S.phase === VOICE_END[S.round]) return null;
    const V = S.round === 11 ? S.eco : S.round === 12 ? S.nota : S.asc;
    if (!V) return null;
    const played = S.round === 11 ? !!V.played : S.round === 12 ? V.mySecs != null : !!V.mine;
    const playing = S.round === 11 ? !!V.mine : !!V.playing;
    return { V, played, playing, pending: !played && !playing };
  }
  // Toca la melodía o la nota en el propio móvil cuando la tele no se oye.
  let cueKey = null;
  function playCue(c, key) {
    if (!c || !c.on || !c.notes || !mic || key === cueKey) return;
    cueKey = key;
    const x = mic.ctx, t0 = x.currentTime + Math.max(0.05, c.startIn / 1000);
    c.notes.forEach((m, i) => {
      const t = t0 + i * c.spb, end = t + c.spb * 0.9;
      // Una octava por encima de la voz: los altavoces de los móviles casi no dan graves.
      [[m + 12, 0.4], [m + 24, 0.12]].forEach(([n, vol]) => {
        const o = x.createOscillator(), g = x.createGain();
        o.type = 'triangle'; o.frequency.value = 440 * Math.pow(2, (n - 69) / 12);
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.02);
        g.gain.setValueAtTime(vol, end - 0.12); g.gain.exponentialRampToValueAtTime(0.0001, end);
        o.connect(g).connect(x.destination); o.start(t); o.stop(end + 0.05);
      });
    });
  }
  const cueBtn = (c) => !c ? '' : c.on ? '<p class="muted">🔊 También suena en tu móvil: sube el volumen.</p>' : '<button class="ghost-btn" data-cue="1">🔇 No la oigo: tocarla en mi móvil</button>';
  function voiceState() {
    if (S.phase === 'ecoListen' && S.eco) playCue(S.eco.cue, 'e' + S.eco.take);
    if (S.phase === 'notaListen' && S.nota) playCue(S.nota.cue, 'n' + S.nota.take);
    const VV = voiceView();
    // Micrófono activado tarde (o tras reconectar): la tele lo pone al final de la cola.
    if (VV && mic && VV.pending && Date.now() - lateAt > 4000) { lateAt = Date.now(); send({ t: 'micReady', ok: true }); }
    if (S.phase === 'micPrep' && S.mic) {
      deadlineFor(S.mic.remain, 25000);
      // Se reenvía cada pocos segundos hasta que la tele lo confirma, por si se pierde un mensaje.
      if (mic && S.mic.ready !== 'ok' && Date.now() - lateAt > 3000) { lateAt = Date.now(); micSentFor = S.round + ':' + S.mic.kind; sure({ t: 'micReady', ok: true }); }
    }
    const E = S.eco;
    if (S.phase === 'ecoSing' && E && E.melody && E.startIn != null && (!eco || eco.take !== E.take)) {
      eco = { take: E.take, t0: Date.now() + E.startIn, notes: E.melody, n: E.melody.length, marks: [], seg: null, gap: 0, sent: !!E.sent, end: Date.now() + E.startIn + E.melody.length * E.noteMs + 1500 };
    }
    if (S.phase !== 'ecoSing' && eco && eco.sent) eco = null;
    const N = S.nota;
    if (S.phase === 'notaSing' && N && N.playing && N.startIn != null && (!nota || nota.take !== N.take)) {
      nota = { take: N.take, target: N.target, t0: Date.now() + N.startIn, max: N.max / 1000, started: false, secs: 0, off: 0, last: 0, sent: 0, done: !!N.done, on: false };
    }
    if (S.phase !== 'notaSing') nota = null;
    const Q = S.asc;
    if (S.phase === 'ascCal' && Q && Q.playing && !cal) cal = { start: Date.now(), end: Date.now() + Q.calEnd, lo: [], hi: [] };
    if (S.phase === 'ascPlay' && Q && Q.playing && Q.walls && (!asc || asc.take !== Q.take)) {
      const r = calRange();
      asc = { take: Q.take, walls: Q.walls, hole: Q.hole, wt: Q.wt || 0.08, v: Q.v || 0.6, hist: [], L: Q.L, t0: Date.now() + Q.startIn, max: Q.max / 1000, x: 0, y: 0.3, target: null, b: false, done: !!Q.done, last: performance.now(), sent: 0, lo: r.lo, hi: r.hi, time: null };
    }
    if (S.round !== 13 || S.phase === 'ascResult') { asc = null; cal = null; }
  }
  const pct = (a, q) => { const b = a.slice().sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(q * b.length))]; };
  function calRange() {
    let lo = cal && cal.lo.length >= 5 ? pct(cal.lo, 0.5) : null, hi = cal && cal.hi.length >= 5 ? pct(cal.hi, 0.5) : null;
    if (lo == null) lo = profile.level === 'i' ? 57 : 50;
    if (hi == null || hi < lo + 5) hi = lo + 8; // si el registro es muy corto, se amplía para que se pueda jugar
    return { lo: lo + 0.5, hi: hi - 0.5 };
  }
  function calStep() { if (!cal) return 0; const f = (Date.now() - cal.start) / Math.max(1, cal.end - cal.start); return f < 0.08 ? 0 : f < 0.46 ? 1 : f < 0.54 ? 0 : f < 0.95 ? 2 : 3; }
  // Se llama 20 veces por segundo desde el bucle del micrófono.
  // Resumen de cada intento de canto para el diagnóstico: cuánto se oyó y cuánto tono se detectó.
  let vs = { n: 0, loud: 0, pitch: 0, max: 0, heard: [] };
  function vsSend(kind, extra) {
    dg(kind, Object.assign({ frames: vs.n, loud: vs.loud, pitch: vs.pitch, maxLv: Math.round(vs.max * 1e4) / 1e4, gate: mic ? Math.round((mic.gate || 0) * 1e4) / 1e4 : null, ctx: mic ? mic.ctx.state : null, heard: vs.heard.slice(0, 40) }, extra));
    vs = { n: 0, loud: 0, pitch: 0, max: 0, heard: [] };
  }
  const NOTE_ES = ['Do', 'Do#', 'Re', 'Re#', 'Mi', 'Fa', 'Fa#', 'Sol', 'Sol#', 'La', 'La#', 'Si'];
  const noteName = (m) => NOTE_ES[((Math.round(m) % 12) + 12) % 12];
  function voiceTick(lv) {
    if (!mic || !S) return;
    const now = Date.now();
    const G = mic.gate || 0.012, loud = lv > G;
    const sungNow = (eco && !eco.sent && S.phase === 'ecoSing' && now >= eco.t0) || (nota && !nota.done && S.phase === 'notaSing' && now >= nota.t0);
    if (sungNow) { vs.n++; if (loud) vs.loud++; if (lv > vs.max) vs.max = lv; }
    const pitchNow = () => (lv > G * 0.6 ? P.yin(mic.buf, mic.ctx.sampleRate, 75, 1000, 0.2) : null);
    // Lo que está oyendo el móvil, para que el jugador sepa si le capta (o si tiene que acercarse).
    const hd = document.getElementById('heard');
    if (hd) { const f0 = loud ? pitchNow() : null; hd.textContent = f0 ? 'Te oigo: ' + noteName(P.toMidi(f0)) : lv > G * 0.6 ? 'Te oigo… canta una nota limpia' : 'No te oigo: acerca el móvil a la boca'; hd.className = 'heard' + (f0 ? ' on' : ''); }
    if (eco && !eco.sent && S.phase === 'ecoSing' && now >= eco.t0) {
      // Detección nota a nota: un tramo de voz estable de 0,25 s es una nota; se compara con la de la melodía
      // (da igual la octava, margen de un semitono). Para la siguiente hay que cortar la voz o cambiar de nota.
      const f = loud ? pitchNow() : null, m = f ? P.toMidi(f) : null;
      if (f) vs.pitch++;
      const med = (a) => a.slice().sort((x, y) => x - y)[a.length >> 1];
      const sg = eco.seg;
      if (m != null && sg && Math.abs(m - med(sg.ms)) < 1) { sg.ms.push(m); eco.gap = 0; }
      else if (m != null) { eco.seg = { ms: [m], done: false }; eco.gap = 0; }
      else if (sg && ++eco.gap >= 2) eco.seg = null;
      const cur = eco.seg;
      if (cur && !cur.done && cur.ms.length >= 5 && eco.marks.length < eco.n) {
        cur.done = true;
        const k = eco.marks.length, ok = P.fold(med(cur.ms), eco.notes[k]) <= 1;
        vs.heard.push(Math.round(med(cur.ms) * 10) / 10);
        eco.marks.push(ok); buzz(ok ? 40 : 160);
        sure({ t: 'ecoNote', take: eco.take, k, ok });
      }
      const dots = document.querySelectorAll('#edots i');
      dots.forEach((d, i) => { d.className = i < eco.marks.length ? (eco.marks[i] ? 'good' : 'bad') : i === eco.marks.length ? 'cur' : ''; });
      const cd = document.getElementById('ecd');
      if (cd) cd.textContent = eco.marks.length < eco.n ? 'Nota ' + (eco.marks.length + 1) : '¡Hecho!';
      if (eco.marks.length >= eco.n || now > eco.end) { eco.sent = true; sure({ t: 'ecoScore', take: eco.take, marks: eco.marks }); vsSend('eco', { notes: eco.notes, marks: eco.marks }); render(); }
    }
    if (nota && !nota.done && S.phase === 'notaSing' && now >= nota.t0) {
      const f = pitchNow(); if (f) vs.pitch++;
      const dt = nota.last ? Math.min(0.2, (now - nota.last) / 1000) : 0.05; nota.last = now;
      const on = !!f && loud && P.fold(P.toMidi(f), nota.target) <= 1.0;
      nota.on = on;
      const t = (now - nota.t0) / 1000;
      if (!nota.started) { if (on) nota.started = true; else if (t > 5) nota.done = true; }
      else if (on) { nota.secs += dt; nota.off = 0; } else { nota.off += dt; if (nota.off > 0.5) nota.done = true; }
      if (nota.secs >= nota.max) nota.done = true;
      if (now - nota.sent > 250 || nota.done) { nota.sent = now; send({ t: 'notaLive', take: nota.take, secs: Math.round(nota.secs * 10) / 10, on }); }
      if (nota.done) { sure({ t: 'notaDone', take: nota.take, secs: Math.round(nota.secs * 10) / 10 }); vsSend('nota', { target: nota.target, secs: Math.round(nota.secs * 10) / 10 }); buzz(200); render(); }
      const el = document.getElementById('nsecs'); if (el) el.textContent = nota.secs.toFixed(1).replace('.', ',') + ' s';
      const st = document.getElementById('nst'); if (st) { st.textContent = !nota.started ? '¡Canta la nota!' : on ? '¡Aguanta!' : '¡Que se escapa!'; st.className = 'nst ' + (on ? 'on' : ''); }
    }
    if (cal && S.phase === 'ascCal') {
      const k = calStep(), f = k === 1 || k === 2 ? pitchNow() : null;
      if (f) (k === 1 ? cal.lo : cal.hi).push(P.toMidi(f));
      const el = document.getElementById('calt');
      if (el) el.innerHTML = k === 1 ? 'Canta tu nota más <b>GRAVE</b>: «ooo…»' : k === 2 ? 'Ahora tu nota más <b>AGUDA</b>: «iii…»' : k === 3 ? '¡Listo!' : 'Prepárate…';
    }
    if (asc && S.phase === 'ascPlay') {
      const f = pitchNow();
      // Mediana de las 3 últimas lecturas: quita saltos sueltos del detector de tono.
      const raw = f && loud ? Math.max(0, Math.min(1, (P.toMidi(f) - asc.lo) / (asc.hi - asc.lo))) : null;
      if (raw == null) { asc.hist = []; asc.target = null; }
      else { asc.hist = asc.hist.concat([raw]).slice(-3); asc.target = asc.hist.slice().sort((a, b) => a - b)[asc.hist.length >> 1]; }
    }
  }
  // El ascensor: la bola avanza sola; los muros la frenan si no está a la altura del agujero.
  function ascLoop() {
    requestAnimationFrame(ascLoop);
    if (!asc) return;
    const nowP = performance.now(), dt = Math.min(0.05, (nowP - asc.last) / 1000); asc.last = nowP;
    const now = Date.now();
    if (S && S.phase === 'ascPlay' && !S.paused && now >= asc.t0 && !asc.done) {
      const RX = 0.12, RY = 0.05, WT = asc.wt, V = asc.v;
      if (asc.target != null) asc.y += (asc.target - asc.y) * Math.min(1, dt * 5); // en silencio la bola se queda a la misma altura
      asc.y = Math.max(0, Math.min(1, asc.y));
      const w = asc.walls.find((q) => q.x + WT > asc.x - RX);
      let nx = asc.x + V * dt; asc.b = false;
      if (w) {
        const lo = w.c - asc.hole / 2 + RY, hi = w.c + asc.hole / 2 - RY, inHole = asc.y >= lo && asc.y <= hi;
        const front = w.x - WT - RX;
        if (asc.x <= front && nx > front && !inHole) { nx = front; asc.b = true; }
        if (asc.x > front && asc.x < w.x + WT + RX) asc.y = Math.max(lo, Math.min(hi, asc.y)); // dentro del agujero no se puede salir
      }
      asc.x = Math.min(asc.L, nx);
      const t = (now - asc.t0) / 1000;
      if (asc.x >= asc.L) { asc.done = true; asc.time = t; sure({ t: 'ascDone', take: asc.take, time: Math.round(t * 100) / 100, x: asc.L }); buzz([80, 60, 80]); render(); }
      else if (t >= asc.max) { asc.done = true; sure({ t: 'ascDone', take: asc.take, time: null, x: Math.round(asc.x * 100) / 100 }); render(); }
      if (nowP - asc.sent > 60) { asc.sent = nowP; send({ t: 'asc', take: asc.take, x: Math.round(asc.x * 100) / 100, y: Math.round(asc.y * 100) / 100, b: asc.b, v: asc.target != null }); }
    }
    const cv = document.getElementById('acv');
    if (cv && S) {
      const x = cv.getContext('2d'), W = cv.width, H = cv.height, ppu = W / 3.2, ox = asc.x - 0.8;
      const X = (u) => (u - ox) * ppu, Y = (v) => H - 20 - v * (H - 40);
      const D = window.QLSAsc;
      x.clearRect(0, 0, W, H);
      D.bg(x, 0, 0, W, H, asc.x, ppu);
      asc.walls.forEach((w) => {
        const wx = X(w.x); if (wx < -asc.wt * ppu - 40 || wx > W + asc.wt * ppu + 40) return;
        D.wall(x, wx, 2 * asc.wt * ppu, 0, Y(Math.min(1, w.c + asc.hole / 2)), Y(Math.max(0, w.c - asc.hole / 2)), H, asc.x > w.x + asc.wt);
      });
      const fx = X(asc.L); if (fx < W + 30) D.finish(x, fx, 0, H, 16);
      if (asc.target != null) { x.setLineDash([8, 8]); x.strokeStyle = 'rgba(255,255,255,.45)'; x.lineWidth = 3; x.beginPath(); x.moveTo(X(asc.x) + 0.15 * ppu, Y(asc.target)); x.lineTo(X(asc.x) + 0.55 * ppu, Y(asc.target)); x.stroke(); x.setLineDash([]); }
      asc.trail = (asc.trail || []).concat([[asc.x, asc.y]]).slice(-12);
      D.ball(x, X(asc.x), Y(asc.y), 0.11 * ppu, S.me.color, asc.b, asc.trail.slice(0, -1).map((q) => [X(q[0]), Y(q[1])]));
      const t = Math.max(0, (now - asc.t0) / 1000);
      x.font = '48px "Lilita One", sans-serif'; x.textAlign = 'center'; x.fillStyle = '#fff'; x.shadowColor = 'rgba(0,0,0,.6)'; x.shadowBlur = 10;
      x.fillText(now < asc.t0 ? Math.ceil((asc.t0 - now) / 1000) : asc.done ? (asc.time != null ? '¡Meta! ' + asc.time.toFixed(1) + ' s' : 'Tiempo') : t.toFixed(1) + ' s', W / 2, 58); x.shadowBlur = 0;
    }
  }
  requestAnimationFrame(ascLoop);
  // ---------- Sensores de movimiento (estatuas y pulso de cirujano) ----------
  let sensOn = false, motMax = 0, lastAcc = null, ori = { b: 0, g: 0 }, gotEvent = false;
  function onMotion(e) {
    gotEvent = true;
    let v = 0;
    const a = e.acceleration;
    if (a && a.x != null) v = Math.hypot(a.x || 0, a.y || 0, a.z || 0);
    else if (e.accelerationIncludingGravity) {
      // Sin aceleración «limpia»: se quita la gravedad con un filtro paso alto.
      const g = e.accelerationIncludingGravity;
      if (lastAcc) { lastAcc.x = 0.9 * lastAcc.x + 0.1 * g.x; lastAcc.y = 0.9 * lastAcc.y + 0.1 * g.y; lastAcc.z = 0.9 * lastAcc.z + 0.1 * g.z; }
      else lastAcc = { x: g.x, y: g.y, z: g.z };
      v = Math.hypot(g.x - lastAcc.x, g.y - lastAcc.y, g.z - lastAcc.z);
    }
    if (v > motMax) motMax = v;
  }
  function onOrient(e) { gotEvent = true; if (e.beta != null) ori = { b: e.beta, g: e.gamma || 0 }; }
  let senseErr = '', senseAt = 0;
  function sensorsOn() {
    const ask = (E) => { try { return E && E.requestPermission ? E.requestPermission() : Promise.resolve('granted'); } catch (e) { return Promise.reject(e); } };
    // En iPad/iPhone un único permiso cubre movimiento y orientación. Se pide el de movimiento dentro del toque;
    // si la segunda petición la rechaza el navegador (por no venir del toque), no tumba la primera.
    const pm = ask(window.DeviceMotionEvent), po = ask(window.DeviceOrientationEvent).catch(() => 'granted');
    // Chrome para Android también tiene requestPermission y puede contestar «prompt» aunque los datos lleguen bien:
    // lo que decide es si llegan datos de movimiento, no la respuesta.
    return Promise.all([pm.catch((e) => { dg('sensor', { err: errName(e) }); return 'error'; }), po]).then(([r]) => {
      if (!sensOn) { addEventListener('devicemotion', onMotion); addEventListener('deviceorientation', onOrient); sensOn = true; }
      const t0 = Date.now();
      return new Promise((res) => { (function chk() {
        if (gotEvent) { senseErr = ''; dg('sensor', { ok: true, perm: r }); res(true); }
        else if (Date.now() - t0 > 2000) {
          senseErr = r === 'denied' ? 'El navegador ha bloqueado el sensor de movimiento. Ve a los ajustes del navegador, permite «Movimiento» para esta página (en iPad: cierra la pestaña, vuelve a abrir el juego y pulsa «Permitir») y prueba otra vez.'
            : r === 'error' ? 'El navegador no ha dejado pedir el permiso del sensor. Vuelve a pulsar el botón.'
            : 'Este dispositivo no envía datos de movimiento: puede que no tenga el sensor o que el navegador lo tenga desactivado en sus ajustes.';
          dg('sensor', { ok: false, perm: r, secure: window.isSecureContext }); res(false);
        } else setTimeout(chk, 100);
      })(); });
    });
  }
  // Movimiento: cada 0,1 s se manda a la tele el pico de aceleración.
  setInterval(() => {
    if (!S || !sensOn || !S.stat || !S.stat.alive || (S.phase !== 'statDance' && S.phase !== 'statFreeze')) { motMax = 0; return; }
    send({ t: 'mot', v: Math.round(motMax * 100) / 100 }); motMax = 0;
  }, 100);

  // Pulso: la bola rueda según la inclinación del móvil.
  let pul = null;
  function pulsoLoop() {
    requestAnimationFrame(pulsoLoop);
    if (!pul) return;
    const now = performance.now(), dt = Math.min(0.05, (now - pul.last) / 1000); pul.last = now;
    if (!S || S.phase !== 'pulsoPlay' || S.paused) return;
    const tx = Math.max(-1, Math.min(1, (ori.g - pul.g0) / 25)), ty = Math.max(-1, Math.min(1, (ori.b - pul.b0) / 25));
    pul.vx += tx * 3 * dt; pul.vy += ty * 3 * dt;
    const fr = Math.pow(0.2, dt); pul.vx *= fr; pul.vy *= fr; // rozamiento: pierde el 80 % de la velocidad por segundo
    pul.x += pul.vx * dt; pul.y += pul.vy * dt;
    const r = Math.hypot(pul.x, pul.y);
    if (r > 1) { pul.x /= r; pul.y /= r; const d = pul.vx * pul.x + pul.vy * pul.y; pul.vx -= 1.6 * d * pul.x; pul.vy -= 1.6 * d * pul.y; }
    const rr = Math.hypot(pul.x, pul.y), inside = rr <= 0.3;
    pul.total += dt; pul.good += inside ? dt : rr <= 0.5 ? dt * 0.4 : 0;
    pul.inside = inside;
    if (now - pul.sent > 150) { pul.sent = now; send({ t: 'ball', x: Math.round(pul.x * 100) / 100, y: Math.round(pul.y * 100) / 100, in: inside }); }
    const cv = document.getElementById('pcv');
    if (cv) {
      const x = cv.getContext('2d'), W = cv.width, c = W / 2;
      x.clearRect(0, 0, W, W);
      x.fillStyle = '#0a1034'; x.beginPath(); x.arc(c, c, c - 4, 0, 7); x.fill();
      x.beginPath(); x.arc(c, c, (c - 4) * 0.3, 0, 7); x.fillStyle = inside ? 'rgba(125,255,154,.3)' : 'rgba(255,210,63,.12)'; x.fill();
      x.lineWidth = 5; x.strokeStyle = inside ? '#7dff9a' : '#ffd23f'; x.stroke();
      x.beginPath(); x.arc(c + pul.x * (c - 30), c + pul.y * (c - 30), 26, 0, 7); x.fillStyle = S.me.color; x.shadowColor = S.me.color; x.shadowBlur = 24; x.fill(); x.shadowBlur = 0;
      const pc = document.getElementById('ppct'); if (pc) pc.textContent = Math.round(100 * pul.good / Math.max(0.1, pul.total)) + ' %';
    }
  }
  requestAnimationFrame(pulsoLoop);
  function pulsoState() {
    const P = S.pulso;
    if (S.phase === 'pulsoPlay' && P && P.playing && !pul) {
      pul = { x: 0, y: 0, vx: 0, vy: 0, b0: ori.b, g0: ori.g, last: performance.now(), sent: 0, total: 0, good: 0, inside: true, end: Date.now() + P.remain, done: false };
    }
    if (pul && !pul.done && (S.phase !== 'pulsoPlay' || Date.now() >= pul.end - 100)) pulsoFinish();
    if (S.phase === 'pulsoResult' || S.round !== 9) pul = S.phase === 'pulsoEnd' ? pul : null;
  }
  function pulsoFinish() {
    if (!pul || pul.done) return;
    pul.done = true;
    const pct = pul.total ? pul.good / pul.total : 0;
    sure({ t: 'pulsoScore', score: Math.round(300 * pct), pct: Math.round(pct * 1000) / 1000 });
  }
  setInterval(() => { if (pul && !pul.done && Date.now() >= pul.end) pulsoFinish(); }, 200);

  let openAt = 0, openTimer = null;
  function buzzState() {
    const Z = S.bz;
    if (!Z) return;
    if (S.phase === 'buzz' && Z.openIn != null) {
      openAt = Date.now() + Z.openIn;
      clearTimeout(openTimer);
      if (Z.openIn > 0) openTimer = setTimeout(() => { buzz(80); render(); }, Z.openIn + 20);
    }
    if (S.phase === 'buzz' || S.phase === 'buzzAnswer') deadlineFor(Z.remain, S.phase === 'buzzAnswer' ? 8000 : Math.max(Z.remain, 12000));
  }
  function deadlineFor(remain, tot) { deadline = Date.now() + remain; total = tot; }
  function buzz(ms) { try { navigator.vibrate && navigator.vibrate(ms); } catch (e) {} }

  // ---------- Entrada ----------
  function screenCode() {
    app.innerHTML = '<main class="ph-wrap center"><h1 class="logo small">¿Quién lo sabe?</h1>' +
      '<form id="f" class="card"><label for="c">Código de la sala</label>' +
      '<input id="c" maxlength="4" autocomplete="off" autocapitalize="characters" placeholder="ABCD" value="' + esc(code) + '">' +
      '<button class="big">Entrar</button></form>' +
      '<p class="muted">El código aparece en la tele, debajo del QR.</p>' +
      '<p class="muted"><a href="?tv=1">Usar este dispositivo como pantalla del concurso</a></p></main>';
    app.querySelector('#f').onsubmit = (e) => {
      e.preventDefault();
      const v = app.querySelector('#c').value.toUpperCase().replace(/[^A-Z]/g, '');
      if (v.length !== 4) return;
      code = v; history.replaceState(null, '', '?s=' + code + (QLSNet.LOCAL ? '&local=1' : '')); screenJoin();
    };
  }

  function screenJoin() {
    app.innerHTML = '<main class="ph-wrap"><h1 class="logo small">¿Quién lo sabe?</h1>' +
      '<form id="f" class="card"><label>Tu avatar</label><div class="selfie-row">' + picBadge(profile.color, profile.name, 'small') + selfieBtns() + '</div>' +
      '<label for="n">Tu nombre</label>' +
      '<input id="n" maxlength="14" autocomplete="nickname" placeholder="Cómo te llamas" value="' + esc(profile.name || '') + '">' +
      '<label>Tu color</label><div class="swatches">' + COLORS.map((c) =>
        '<button type="button" class="sw' + (c === profile.color ? ' on' : '') + '" data-c="' + c + '" style="--pc:' + c + '" aria-label="Color"></button>').join('') + '</div>' +
      '<label>Tu nivel</label><div class="levels">' + LEVEL_ORDER.map((l) =>
        '<button type="button" class="lv' + (l === profile.level ? ' on' : '') + '" data-l="' + l + '" style="--lc:' + LEVELS[l].color + '"><b>' + LEVELS[l].name + '</b><small>' +
        { i: 'De 7 a 11 años · 25 s', m: 'Desde 12 años · 20 s', e: 'Un reto · 15 s' }[l] + '</small></button>').join('') + '</div>' +
      '<button class="big">Entrar al plató</button></form></main>';
    app.querySelectorAll('.sw').forEach((b) => b.onclick = () => { profile.color = b.dataset.c; app.querySelectorAll('.sw').forEach((x) => x.classList.toggle('on', x === b)); });
    app.querySelectorAll('.lv').forEach((b) => b.onclick = () => { profile.level = b.dataset.l; app.querySelectorAll('.lv').forEach((x) => x.classList.toggle('on', x === b)); });
    bindSelfie(() => { const n = app.querySelector('#n').value.trim(); if (n) profile.name = n; save(); screenJoin(); });
    app.querySelector('#f').onsubmit = (e) => {
      e.preventDefault();
      const n = app.querySelector('#n').value.trim();
      if (!n) { app.querySelector('#n').focus(); return; }
      profile.name = n; profile.code = code; save();
      QLS.wakeLock();
      connect();
    };
  }

  const sendJoin = () => send({ t: 'join', id: profile.id, name: profile.name, color: profile.color, level: profile.level, pic: profile.pic || null });
  // Quien llega con el concurso empezado espera aquí: entra solo cuando la tele vuelve a la sala.
  setInterval(() => { if (status === 'closed') sendJoin(); }, 5000);

  let whoAt = 0, buzzLate = false;
  const counted = () => { const c = S.phase === 'question' ? S.q && S.q.choice : S.phase === 'vote' ? S.vote && S.vote.chosen : S.phase === 'humPlay' ? S.hum && S.hum.answer : S.phase === 'dibPlay' ? S.dib && S.dib.answer : S.phase === 'imgPlay' ? S.img && S.img.answer : null; return c !== null && c !== undefined; };
  function connect() {
    joined = true;
    if (net) net.close();
    net = QLSNet.joinRoom(code, {
      onStatus(s) { if (s !== status) dg('red', { s, phase: S && S.phase }); status = s; render(); },
      onOpen() {
        sendJoin();
        dg('dispositivo', { ua: UA, secure: window.isSecureContext, proto: location.protocol, standalone: !!(navigator.standalone || (window.matchMedia && matchMedia('(display-mode: standalone)').matches)), size: innerWidth + 'x' + innerHeight, mic: !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia), motion: typeof DeviceMotionEvent !== 'undefined' ? (DeviceMotionEvent.requestPermission ? 'permiso' : 'sí') : 'no' });
        while (dgQ.length) net.send(dgQ.shift());
      },
      // La tele no nos tiene apuntados aunque el canal esté abierto: entrar otra vez.
      onWho() { if (status === 'open' && Date.now() - whoAt > 1200) { whoAt = Date.now(); sendJoin(); } },
      onMessage(m) {
        if (m.t === 'closed') { S = null; status = 'closed'; render(); return; }
        if (m.t === 'kicked') {
          // Se recarga la página: así se apagan de golpe el micrófono, la cámara y los sensores.
          profile.code = null; save();
          try { sessionStorage.setItem('qls-kicked', code); } catch (e) {}
          net.close(); location.reload(); return;
        }
        if (m.t === 'full') { status = 'full'; render(); return; }
        if (m.t === 'warn') { buzz([300, 100, 300]); const w = document.getElementById('warnbox'); if (w) w.classList.add('on'); return; }
        if (m.t === 'quake') { if (pul && !pul.done) { pul.vx += m.x; pul.vy += m.y; buzz(250); } return; }
        if (m.t !== 'state') return;
        const prev = S; S = m;
        buzzLate = S.phase === 'buzzAnswer' && !(S.bz && S.bz.isBuzzer) && (prev && prev.phase === 'buzzAnswer' ? buzzLate : !!tap && !!prev && prev.phase === 'buzz' && tap.pk === prev.pk);
        // La tele la recibió pero no la ha contado: se apaga para no dar por buena una respuesta que no lo es.
        if (tap && (tap.pk !== S.pk || (tap.acked && !counted()))) { tap = null; lastHtml = ''; }
        if (status === 'closed' || status === 'full') status = 'open';
        paintKick();
        if (S.phase === 'final' && (!prev || prev.phase !== 'final')) {
          // No destripar el podio: el móvil espera a que la tele descubra al ganador (7,4 s).
          finalAt = Date.now() + 7400;
          setTimeout(() => { if (S && S.phase === 'final') { const i = S.ranking.findIndex((p) => p.id === S.me.id); if (i >= 0 && i < 3) buzz([120, 60, 120, 60, 300]); lastHtml = ''; render(); } }, 7450);
        }
        if (!prev || prev.phase !== S.phase) { pickRival = null; betOn = null; }
        if (S.q && S.phase === 'question') { deadline = Date.now() + S.q.remain; total = S.q.total; }
        else if (S.vote) { deadline = Date.now() + S.vote.remain; total = 15000; }
        else if (S.duel && (S.phase === 'duelPick' || S.phase === 'duelBet')) { deadline = Date.now() + S.duel.remain; total = S.phase === 'duelPick' ? 25000 : 15000; }
        else if (S.board && (S.phase === 'boardPick' || S.phase === 'swapPick')) { deadline = Date.now() + S.board.remain; total = S.phase === 'boardPick' ? 20000 : 15000; }
        if (S.phase === 'reveal' && (!prev || prev.phase !== 'reveal') && S.result && S.result.part) buzz(S.result.correct ? [60, 40, 60] : 250);
        if (S.phase === 'question' && (!prev || prev.phase !== 'question') && S.q) buzz(40);
        if (S.me) profile.level = S.me.level;
        karaState(prev);
        voiceState();
        buzzState();
        risaState(prev);
        dibState(prev);
        if (S.phase === 'imgPlay' && S.img) { deadlineFor(S.img.remain, S.img.dur); if (!prev || prev.phase !== 'imgPlay') buzz(40); }
        if (S.phase === 'imgReveal' && S.img && (!prev || prev.phase !== 'imgReveal') && S.img.mine != null) buzz(S.img.mine ? [60, 40, 60] : 250);
        if (S.phase === 'humPlay' && S.hum) deadlineFor(S.hum.remain, 30000);
        if (S.phase === 'humPlay' && S.hum && S.hum.isHummer && (!prev || prev.phase !== 'humPlay')) buzz([100, 60, 100]);
        // Si el «sensor listo» se pierde por el camino, se reenvía hasta que la tele lo confirma.
        if (S.sense && S.phase === 'sensePrep' && sensOn && gotEvent && S.sense.ready !== 'ok' && Date.now() - senseAt > 3000) { senseAt = Date.now(); send({ t: 'senseReady', ok: true }); }
        if (S.sense) { if (S.phase === 'sensePrep') deadlineFor(S.sense.remain, 20000); pulsoState(); if (S.phase === 'pulsoPlay' && S.pulso) deadlineFor(S.pulso.remain, 30000); }
        if (S.phase === 'statFreeze' && (!prev || prev.phase !== 'statFreeze') && S.stat && S.stat.alive) buzz([200, 80, 200]);
        render();
      }
    });
    render();
  }

  // ---------- No te rías ----------
  let risaBusy = false, risaFail = false;
  function risaState(prev) {
    const R = S.round === 14 && S.risa;
    // Todos los móviles van cargando el detector al empezar el reto: cada uno hará de gracioso una vez.
    if (S.round === 14 && S.phase === 'intro' && window.QLSRisa) QLSRisa.load().catch(() => {});
    if (!prev || prev.phase !== S.phase) risaFail = false;
    if (R && R.role === 'joker' && S.phase === 'risaTurn' && (!prev || prev.phase !== 'risaTurn')) buzz([100, 60, 100]);
    if (R && S.phase === 'risaResult' && (!prev || prev.phase !== 'risaResult') && R.last && R.last.win === me().id) buzz([60, 40, 60]);
    if (window.QLSRisa) QLSRisa.update(S, send);
  }
  const me = () => S.me;
  function risaCam() {
    if (risaBusy || !window.QLSRisa || !S || !S.risa) return;
    risaBusy = true; risaFail = false; render();
    QLSRisa.begin(S.risa.take, send, S.risa.self, (st) => net && net.call ? net.call(st) : null).then((ok) => { risaBusy = false; risaFail = !ok; if (ok) QLSRisa.update(S, send); lastHtml = ''; render(); });
  }

  // ---------- Adivina mi dibujo ----------
  // El que dibuja pinta aquí con el dedo; cada 50 ms se mandan a la tele los puntos nuevos de cada trazo.
  // Los trazos se guardan en el móvil, así que si la pantalla se repinta el dibujo se vuelve a pintar igual.
  let dib = null, dibTool = { c: 0, w: 1 };
  function dibState(prev) {
    const D = S.round === 15 && S.dib;
    if (!D || !D.isDrawer) { if (!D) dib = null; }
    else if (!dib || dib.take !== D.take) dib = { take: D.take, strokes: [], k: 0, cur: null };
    if (D && D.isDrawer && S.phase === 'dibPrep' && (!prev || prev.phase !== 'dibPrep')) buzz([100, 60, 100]);
    if (D && S.phase === 'dibPlay') deadlineFor(D.remain, 60000);
    if (D && S.phase === 'dibAward' && (!prev || prev.phase !== 'dibAward') && D.award && D.award.mine) buzz([120, 60, 120, 60, 300]);
  }
  const dibCan = () => dib && S && S.phase === 'dibPlay' && !S.paused && S.dib && S.dib.isDrawer;
  function dibFlush() {
    if (!dib) return;
    dib.strokes.forEach((s) => {
      if ((s.sent || 0) < s.p.length) { send({ t: 'dibS', take: dib.take, k: s.k, c: s.c, w: s.w, p: s.p.slice(s.sent || 0) }); s.sent = s.p.length; }
    });
  }
  setInterval(() => { if (dibCan()) dibFlush(); }, 50);
  function dibMount() {
    const cv = document.getElementById('dcv');
    if (!cv || cv._on || !dib) return;
    cv._on = true;
    const r = cv.getBoundingClientRect(), W = Math.round(r.width * Math.min(2, window.devicePixelRatio || 1)) || 600;
    cv.width = cv.height = W;
    const cx = cv.getContext('2d');
    QLS.dibPaint(cx, dib.strokes, W);
    const pt = (e) => {
      const b = cv.getBoundingClientRect();
      return [Math.max(0, Math.min(1000, Math.round((e.clientX - b.left) / b.width * 1000))), Math.max(0, Math.min(1000, Math.round((e.clientY - b.top) / b.height * 1000)))];
    };
    // id: dedo (o puntero) que pinta. Si se apoya otro, manda el último y los movimientos del primero no se mezclan.
    const start = (id, e) => {
      const s = { k: ++dib.k, c: dibTool.c, w: dibTool.w, p: pt(e), sent: 0 };
      dib.strokes.push(s); dib.cur = s; dib.pid = id;
      QLS.dibStroke(cx, s, W, 0);
    };
    const add = (evs) => {
      const s = dib.cur, from = s.p.length;
      evs.forEach((ev) => {
        const q = pt(ev), n = s.p.length;
        if (Math.abs(q[0] - s.p[n - 2]) + Math.abs(q[1] - s.p[n - 1]) >= 4) s.p.push(q[0], q[1]);
      });
      if (s.p.length > from) QLS.dibStroke(cx, s, W, from);
    };
    const end = (id) => {
      if (!dib || !dib.cur || dib.pid !== id) return;
      dib.cur = null; dibFlush();
      if (repaintLater) { repaintLater = false; render(); }
    };
    cv.addEventListener('pointerdown', (e) => {
      if (!dibCan()) return;
      e.preventDefault();
      try { cv.setPointerCapture(e.pointerId); } catch (er) {}
      start('p' + e.pointerId, e);
    });
    cv.addEventListener('pointermove', (e) => {
      if (!dibCan() || !dib.cur || dib.pid !== 'p' + e.pointerId) return;
      e.preventDefault();
      const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
      add(evs.length ? evs : [e]);
    });
    cv.addEventListener('pointerup', (e) => end('p' + e.pointerId)); cv.addEventListener('pointerleave', (e) => end('p' + e.pointerId));
    // Si el móvil corta los avisos de puntero con el dedo aún apoyado, el trazo sigue con los táctiles.
    cv.addEventListener('pointercancel', (e) => { if (e.pointerType === 'touch' && dib && dib.cur && dib.pid === 'p' + e.pointerId) dib.pid = 't?'; else end('p' + e.pointerId); });
    // Segunda vía: hay móviles donde el lienzo no recibía los avisos de puntero y no pintaba nada.
    cv.addEventListener('touchstart', (e) => {
      if (!dibCan()) return;
      e.preventDefault();
      if (noPtr(e)) { const t = e.changedTouches[0]; start('t' + t.identifier, t); }
    }, { passive: false });
    cv.addEventListener('touchmove', (e) => {
      if (!dibCan() || !dib.cur || dib.pid[0] !== 't') return;
      e.preventDefault();
      const t = [...e.changedTouches].find((x) => dib.pid === 't?' || dib.pid === 't' + x.identifier);
      if (t) { dib.pid = 't' + t.identifier; add([t]); }
    }, { passive: false });
    const tEnd = (e) => { for (const t of e.changedTouches) end('t' + t.identifier); if (dib && dib.pid === 't?') end('t?'); };
    cv.addEventListener('touchend', tEnd); cv.addEventListener('touchcancel', tEnd);
  }
  function dibUndo() {
    if (!dibCan() || !dib.strokes.length) return;
    const s = dib.strokes.pop();
    send({ t: 'dibU', take: dib.take, k: s.k });
    const cv = document.getElementById('dcv'); if (cv) QLS.dibPaint(cv.getContext('2d'), dib.strokes, cv.width);
  }
  function dibClear() {
    if (!dibCan() || !dib.strokes.length) return;
    dib.strokes = []; dib.cur = null;
    send({ t: 'dibC', take: dib.take });
    const cv = document.getElementById('dcv'); if (cv) QLS.dibPaint(cv.getContext('2d'), [], cv.width);
  }
  function dibScreen(ph) {
    const D = S.dib, me = S.me, dn = esc(D.drawer ? D.drawer.name : '');
    if (ph === 'dibAward') {
      const A2 = D.award || { wins: [] };
      if (A2.mine) return '<section class="block center"><div class="medal-big">🎨</div><h2 class="huge">¡Tu dibujo, el más claro!</h2><p>Fue el que más gente acertó y más rápido. Ganas ' + A2.pts + ' puntos.</p></section>';
      return wait('🎨 ' + A2.wins.map((w) => esc(w.name)).join(' y '), 'Se lleva el premio al dibujo más claro: el que más gente acertó y más rápido.');
    }
    if (ph === 'dibReveal') {
      if (D.isDrawer || D.mine === undefined) {
        if (!D.isDrawer) return wait('Era «' + esc(D.word) + '»', '');
        return D.pen ? wait('Nadie lo ha adivinado', 'Pierdes ' + (-D.pen) + ' puntos. Era «' + esc(D.word) + '».')
          : wait('¡Lo han adivinado!', (D.nOk === 1 ? 'Un concursante' : D.nOk + ' concursantes') + ' han acertado. No pierdes puntos.');
      }
      const ok = D.mine > 0;
      return '<section class="block center result ' + (ok ? 'yes' : 'no') + '"><div class="mark">' + (ok ? '✓' : '✗') + '</div><h2>' +
        (ok ? '¡Correcto! +' + D.mine : D.mine ? 'Fallaste: ' + D.mine : 'Sin respuesta') + '</h2><p>Era <b>' + LETTERS[D.correct] + '</b>: ' + esc(D.word) + '</p></section>';
    }
    if (D.isDrawer) {
      if (ph === 'dibPrep') return '<section class="block center hum-card"><div class="kicker">Tu palabra secreta</div><h2 class="huge">' + esc(D.word) + '</h2>' +
        '<p>Que no la vea nadie. En cuanto la tele diga «¡a dibujar!», dibújala aquí con el dedo.</p><p class="muted">Ni letras ni números. Si nadie la adivina, pierdes 100 puntos.</p></section>';
      const C = QLS.DIB.colors, last = C.length - 1;
      return '<section class="dib-ph"><div class="dib-top"><span>Dibuja: <b>' + esc(D.word) + '</b></span>' + tbar + '</div>' +
        '<canvas id="dcv" class="dib-cv' + (S.paused ? ' off' : '') + '"></canvas>' +
        '<div class="dib-tools"><div class="dib-cols">' + C.map((c, i) => '<button class="dib-col' + (i === dibTool.c ? ' on' : '') + (i === last ? ' eraser' : '') + '" data-dibc="' + i + '" style="--dc:' + c + '" aria-label="' + (i === last ? 'Goma' : 'Color') + '">' + (i === last ? '🧽' : '') + '</button>').join('') + '</div>' +
        '<div class="dib-row">' + QLS.DIB.widths.map((w, i) => '<button class="dib-w' + (i === dibTool.w ? ' on' : '') + '" data-dibw="' + i + '" aria-label="Grosor"><i style="width:' + Math.round(6 + i * 9) + 'px;height:' + Math.round(6 + i * 9) + 'px"></i></button>').join('') +
        '<button class="dib-act" data-dibundo="1">↶ Deshacer</button><button class="dib-act" data-dibclear="1">🗑️ Borrar</button></div></div></section>';
    }
    if (ph === 'dibPrep') return wait('Atento', dn + ' va a dibujar algo. Mira la tele y adivina qué es.');
    const sel = D.answer != null ? D.answer : tapped(), done = sel != null;
    return '<section class="pad" style="--lc:#ffd23f"><div class="pad-head"><span class="lvl">¿Qué dibuja ' + dn + '?</span>' + tbar + '</div>' +
      '<div class="pad-grid n' + D.n + '">' + Array.from({ length: D.n }, (_, i) =>
        '<button class="pad-btn' + (done && sel === i ? ' on' : '') + (done && sel !== i ? ' off' : '') + '" data-dib="' + i + '" style="--oc:' + OPT_COLORS[i] + '"' + (done || S.paused ? ' disabled' : '') + '>' + LETTERS[i] + '</button>').join('') +
      '</div><p class="sent">' + (D.answer != null ? 'Respuesta enviada' : done ? 'Enviando…' : 'Mira el dibujo y las opciones en la tele. Fallar resta 50.') + '</p></section>';
  }

  // ---------- La Imagen Misteriosa ----------
  function imgScreen(ph) {
    const I = S.img;
    if (ph === 'imgPrep') return wait('Imagen ' + I.no + ' de ' + I.total, 'Mira la tele: la imagen se va a ir desvelando.');
    if (ph === 'imgReveal') {
      if (I.mine === undefined) return wait('Era: ' + esc(I.word), '');
      return '<section class="block center result ' + (I.mine ? 'yes' : 'no') + '"><div class="mark">' + (I.mine ? '✓' : '✗') + '</div><h2>' +
        (I.mine ? '¡Correcto! +' + I.mine : I.mine === 0 ? 'Fallaste' : 'Sin respuesta') + '</h2><p>' + (I.first ? '¡Has sido quien antes la ha adivinado! ' : '') + 'Era <b>' + LETTERS[I.correct] + '</b>: ' + esc(I.word) + '</p></section>';
    }
    const sel = I.answer != null ? I.answer : tapped(), done = sel != null;
    return '<section class="pad" style="--lc:#ffd23f"><div class="pad-head"><span class="lvl">¿Qué es?</span>' + tbar + '</div>' +
      '<div class="pad-grid n' + I.n + '">' + Array.from({ length: I.n }, (_, i) =>
        '<button class="pad-btn' + (done && sel === i ? ' on' : '') + (done && sel !== i ? ' off' : '') + '" data-img="' + i + '" style="--oc:' + OPT_COLORS[i] + '"' + (done || S.paused ? ' disabled' : '') + '>' + LETTERS[i] + '</button>').join('') +
      '</div><p class="sent">' + (I.answer != null ? 'Respuesta enviada' : done ? 'Enviando…' : 'Cuanto antes la aciertes, más puntos. Solo tienes un intento.') + '</p></section>';
  }

  // ---------- Piezas ----------
  function hostBar() {
    if (!S || !S.isHost || S.phase === 'lobby' || S.phase === 'final') return '';
    return '<div class="hostbar" role="group" aria-label="Anfitrión">' +
      (S.paused ? '<button data-cmd="resume">Continuar</button>' : '<button data-cmd="pause">Pausar</button>') +
      '<button data-cmd="skip">Saltar</button><button data-kick="open" class="ghost">Jugadores</button><button data-cmd="end" class="ghost">Terminar</button></div>';
  }
  // ---------- Anfitrión: eliminar jugadores ----------
  // Va fuera de #app para que los repintados del juego no lo cierren ni muevan los botones bajo el dedo.
  const kickBox = document.createElement('div');
  kickBox.id = 'kickBox'; kickBox.hidden = true;
  document.body.appendChild(kickBox);
  let kickAsk = null, kickHtml = ''; // id del jugador pendiente de confirmar
  const rivals = () => (S ? S.players.filter((p) => p.id !== S.me.id && p.id !== 'bot') : []);
  const kickBtn = () => (S.isHost && rivals().length ? '<button type="button" class="ghost-btn" data-kick="open">Eliminar jugadores</button>' : '');
  function paintKick() {
    if (kickBox.hidden) return;
    if (!S || !S.isHost) { kickBox.hidden = true; return; }
    const list = rivals();
    if (!list.some((p) => p.id === kickAsk)) kickAsk = null;
    const html = '<div class="kick-card" role="dialog" aria-modal="true" aria-label="Eliminar jugadores"><h2>Eliminar jugadores</h2>' +
      (list.length ? '<ul>' + list.map((p) => '<li style="--pc:' + p.color + '"' + (p.id === kickAsk ? ' class="ask"' : '') + '>' + (p.id === kickAsk
        ? '<p>¿Eliminar a <b>' + esc(p.name) + '</b>?' + (S.phase === 'lobby' ? '' : ' No podrá volver a este concurso.') + '</p><div><button data-kick="yes" class="yes">Sí, eliminar</button><button data-kick="no">Cancelar</button></div>'
        : '<span class="dot"></span><b>' + esc(p.name) + (p.online ? '' : '<small>Sin conexión</small>') + '</b><button data-kick="ask" data-id="' + esc(p.id) + '" aria-label="Eliminar a ' + esc(p.name) + '">Eliminar</button>') + '</li>').join('') + '</ul>'
        : '<p class="muted">No hay nadie más en el concurso.</p>') +
      '<button data-kick="close" class="close">Cerrar</button></div>';
    if (html !== kickHtml) { kickHtml = html; kickBox.innerHTML = html; }
  }
  kickBox.addEventListener('click', (e) => {
    const b = e.target.closest('[data-kick]'), k = b ? b.dataset.kick : e.target === kickBox ? 'close' : null;
    if (!k) return;
    if (k === 'ask') kickAsk = b.dataset.id;
    else if (k === 'yes') { if (kickAsk) { b.disabled = true; sure({ t: 'cmd', c: 'kick', id: kickAsk }); buzz(30); } return; }
    else kickAsk = null;
    if (k === 'close') kickBox.hidden = true;
    paintKick();
  });
  function statusBanner() {
    const t = { connecting: 'Conectando con la tele…', lost: 'Se ha perdido la conexión. Reconectando…', blocked: 'No consigo conectar con la tele. Sigo intentándolo… Mientras tanto, prueba a conectar este móvil al mismo wifi que la tele y a quitar la VPN si usas una.', wifi: 'Ahora mismo no se puede entrar con datos móviles. Conecta este móvil a la misma red wifi que la tele y entrarás automáticamente.', noroom: 'No encuentro esa sala. ¿Está la tele encendida con el código ' + esc(code) + '?', full: 'La sala está llena (máximo ' + QLS.MAX_PLAYERS + ' concursantes).', closed: 'El concurso ya ha empezado y no se puede entrar. Entrarás automáticamente cuando el anfitrión vuelva a la sala.' }[status];
    return t && (status !== 'connecting' || !S) ? '<div class="banner' + (status === 'connecting' ? '' : ' warn') + '">' + t + '</div>' : '';
  }
  function head() {
    const me = S.me;
    const pts = me.step != null && S.round === 5 ? 'Peldaño ' + me.step : me.score + ' pts';
    return '<header class="me" style="--pc:' + me.color + '"><span class="dot"></span><b>' + esc(me.name) + '</b>' +
      '<span class="lvl" style="--lc:' + LEVELS[me.level].color + '">' + LEVELS[me.level].name + '</span><span class="pts">' + pts + '</span></header>';
  }
  const who = (p, attrs, on) => '<button class="choice who' + (on ? ' on' : '') + '" ' + attrs + ' style="--pc:' + p.color + '"><span class="dot"></span>' + esc(p.name) + '</button>';
  const wait = (title, text) => '<section class="block center"><h2 class="huge">' + title + '</h2>' + (text ? '<p>' + text + '</p>' : '') + '</section>';
  const tbar = '<div class="tbar"><i id="tb"></i></div>';

  // ---------- Pantallas de juego ----------
  function render() {
    if (!joined) return;
    if (!S) { app.innerHTML = '<main class="ph-wrap center">' + statusBanner() + '<div class="spinner"></div><p class="muted">Sala ' + esc(code) + '</p></main>'; lastHtml = ''; return; }
    let body = '', bare = false;
    const ph = S.phase, me = S.me, D = S.duel, B = S.board;
    if (ph !== 'lobby') editName = false;
    // Mientras escribe el nombre no se repinta la pantalla, para no borrarle lo que lleva escrito.
    if (editName && app.querySelector('#nameForm')) return;

    if (S.needSound && (ph === 'lobby' || ph === 'final')) {
      body = '<section class="block center"><div class="kicker">Un momento</div><h2 class="huge">Activa el sonido de la tele</h2>' +
        '<p>Pulsa OK en el mando de la tele, o haz clic en la pantalla donde está el juego. La partida empezará sola.</p>' +
        (S.isHost ? '<button class="ghost-btn" data-cmd="startmute">Empezar sin sonido</button>' : '') + '</section>';
    } else if (ph === 'lobby') {
      if (editName) body = '<section class="block center"><form id="nameForm" class="card name-edit"><label for="nn">Tu nombre</label>' +
        '<input id="nn" maxlength="14" autocomplete="nickname" placeholder="Cómo te llamas" value="' + esc(me.name || '') + '">' +
        '<div class="selfie-btns"><button class="big go">Guardar</button><button type="button" class="ghost-btn" data-name="cancel">Cancelar</button></div></form></section>';
      else body = '<section class="block center">' + picBadge(me.color, me.name) + selfieBtns().replace('</div>',
          '<button type="button" class="ghost-btn" data-name="edit">✏️ Cambiar nombre</button></div>') +
        '<h2>¡Estás dentro!</h2><p class="muted">Mira la tele: tu atril ya está encendido.</p>' +
        '<label>Nivel</label><div class="levels row">' + LEVEL_ORDER.map((l) =>
          '<button class="lv' + (l === me.level ? ' on' : '') + '" data-level="' + l + '" style="--lc:' + LEVELS[l].color + '"><b>' + LEVELS[l].name + '</b></button>').join('') + '</div>' +
        (S.isHost ? '<button class="big go" data-cmd="start">Empezar partida (' + S.players.filter((p) => p.online).length + ')</button><p class="muted">Eres el anfitrión: tú decides cuándo empieza.</p>' + kickBtn()
          : '<p class="muted">Esperando a que el anfitrión empiece…</p>') + '</section>';
    } else if (ph === 'intro') {
      body = '<section class="block center"><div class="kicker">Ronda ' + (S.roundNo || S.round) + ' de ' + (S.roundsTotal || 5) + '</div><h2 class="huge">' + esc(S.roundName) + '</h2><p>' + esc(S.rule) + '</p></section>';
    } else if (ph === 'vote') {
      const v = S.vote, sel = v.chosen || tapped();
      body = '<section class="block"><div class="kicker">' + esc(S.cat) + '</div><h2 class="huge">¿Quién acertará?</h2>' + tbar + '<div class="choices">' +
        v.options.map((o) => who(o, 'data-vote="' + esc(o.id) + '"' + (sel ? ' disabled' : ''), sel === o.id)).join('') + '</div>' +
        (sel ? '<p class="sent">' + (v.chosen ? 'Voto enviado. Es secreto hasta el final de la pregunta.' : 'Enviando…') + '</p>' : '') + '</section>';
    } else if (ph === 'question') {
      if (!S.q) {
        if (D) body = wait('Mira el duelo', esc(D.a.name) + ' contra ' + esc(D.b.name) + (D.bet ? '. Has apostado ' + D.bet.amt + ' por ' + esc(D.bet.on === D.a.id ? D.a.name : D.b.name) + '.' : '.'));
        else body = wait('Atento a la tele', 'Entras en la siguiente pregunta.');
      } else {
        // Solo los botones: la pregunta se lee en la tele.
        const q = S.q, got = q.choice !== null && q.choice !== undefined, sel = got ? q.choice : tapped(), done = sel !== null, up = !done && timeUp(), lv = LEVELS[q.level];
        bare = true;
        body = '<section class="pad" style="--lc:' + lv.color + '"><div class="pad-head"><span class="lvl">Tu panel: ' + lv.name + '</span>' + tbar + '</div>' +
          '<div class="pad-grid n' + q.n + '">' + Array.from({ length: q.n }, (_, i) =>
            '<button class="pad-btn' + (done && sel === i ? ' on' : '') + (up || (done && sel !== i) ? ' off' : '') + '" data-ans="' + i + '" style="--oc:' + OPT_COLORS[i] + '"' + (done || up || S.paused ? ' disabled' : '') + '>' + LETTERS[i] + '</button>').join('') +
          '</div>' + (done || up ? '<p class="sent">' + (got ? 'Respuesta enviada' : done ? 'Enviando…' : 'Se acabó tu tiempo') + '</p>' : '') + '</section>';
      }
    } else if (ph === 'reveal') {
      const r = S.result || {};
      if (!r.part) body = wait('Mira la tele', '');
      else {
        const q = S.q || {};
        const good = S.round === 5 ? '¡Subes un peldaño!' : '¡Correcto! +' + r.pts;
        body = '<section class="block center result ' + (r.correct ? 'yes' : 'no') + '"><div class="mark">' + (r.correct ? '✓' : '✗') + '</div>' +
          '<h2>' + (r.correct ? good : (r.choice === null || r.choice === undefined ? 'Sin respuesta' : 'Fallaste')) + '</h2>' +
          (!r.correct && q.correct != null ? '<p>Era la <b>' + LETTERS[q.correct] + '</b>: ' + esc(q.correctText) + '</p>' : '') +
          (S.round === 2 && r.voteName ? '<p class="' + (r.voteOk ? 'okt' : '') + '">Votaste a ' + esc(r.voteName) + (r.voteOk ? ': acertó, +75' : ': no acertó') + '</p>' : '') + '</section>';
      }
    } else if (ph === 'duelPick') {
      if (D.isChallenger) {
        if (!pickRival) body = '<section class="block"><div class="kicker">El duelo</div><h2 class="huge">¿A quién retas?</h2>' + tbar + '<div class="choices">' +
          D.rivals.map((o) => who(o, 'data-rival="' + esc(o.id) + '"')).join('') + '</div></section>';
        else body = '<section class="block"><div class="kicker">Retas a ' + esc((D.rivals.find((x) => x.id === pickRival) || {}).name || '') + '</div><h2 class="huge">Elige categoría</h2>' + tbar + '<div class="choices">' +
          D.cats.map((c) => '<button class="choice" data-cat="' + esc(c) + '">' + esc(c) + '</button>').join('') + '</div><button class="link" data-back="1">Cambiar de rival</button></section>';
      } else body = wait('Reto en marcha', esc(D.a.name) + ' está eligiendo rival y categoría.');
    } else if (ph === 'duelBet') {
      if (D.isDuelist) body = wait('¡A por el duelo!', 'Tres preguntas de ' + esc(D.cat) + ' contra ' + esc(D.a.id === me.id ? D.b.name : D.a.name) + '.');
      else if (D.bet) body = wait('Apuesta hecha', D.bet.amt + ' puntos por ' + esc(D.bet.on === D.a.id ? D.a.name : D.b.name) + '.');
      else body = '<section class="block"><div class="kicker">' + esc(D.cat) + '</div><h2 class="huge">¿Quién gana el duelo?</h2>' + tbar +
        '<div class="choices">' + [D.a, D.b].map((o) => who(o, 'data-on="' + esc(o.id) + '"', betOn === o.id)).join('') + '</div>' +
        '<label>Cuánto apuestas</label><div class="amounts">' + [25, 50, 100].map((a) => '<button class="amt' + (betAmt === a ? ' on' : '') + '" data-amt="' + a + '">' + a + '</button>').join('') + '</div>' +
        (betOn ? '<p class="sent pend">Aún no está enviada. Confírmala aquí:</p>' : '') +
        '<button class="big go' + (betOn ? ' pend' : '') + '" data-bet="1"' + (betOn ? '' : ' disabled') + '>' + (betOn ? 'Apostar ' + betAmt + ' por ' + esc(betOn === D.a.id ? D.a.name : D.b.name) : 'Apostar') + '</button></section>';
    } else if (ph === 'duelResult') {
      const bt = D.bet;
      body = wait(D.winner ? 'Gana ' + esc(D.winner) : 'Empate', esc(D.a.name) + ' ' + D.okA + ' – ' + D.okB + ' ' + esc(D.b.name) +
        (bt && bt.delta != null ? '<br>Tu apuesta: ' + (bt.delta > 0 ? '+' : '') + bt.delta + ' puntos' : ''));
    } else if (ph === 'boardPick') {
      if (B.isChooser) body = '<section class="block"><div class="kicker">El panel</div><h2 class="huge">Elige casilla</h2>' + tbar +
        '<div class="mini-board">' + B.cats.map((c) => '<div class="mbh">' + esc(c) + '</div>').join('') +
        B.cells.map((c) => '<button class="mcell" data-cell="' + c.i + '"' + (c.used ? ' disabled' : '') + '>' + (c.used ? '' : c.value) + '</button>').join('') + '</div></section>';
      else body = wait('Turno de ' + esc(B.chooser.name), 'Está eligiendo casilla.');
    } else if (ph === 'surprise') {
      body = wait(B.cell.surprise === 'double' ? '¡Puntos dobles!' : '¡Intercambio!', B.cell.surprise === 'double' ? 'Esta pregunta vale ' + B.cell.value * 2 + ' puntos.' : 'Si ' + esc(B.chooser.name) + ' acierta, podrá cambiar sus puntos con un rival que falle.');
    } else if (ph === 'swapPick') {
      if (B.isChooser) body = '<section class="block"><div class="kicker">Intercambio</div><h2 class="huge">¿Cambias tus ' + me.score + ' puntos?</h2>' + tbar + '<div class="choices">' +
        B.swapOptions.map((o) => '<button class="choice who" data-swap="' + esc(o.id) + '" style="--pc:' + o.color + '"><span class="dot"></span>' + esc(o.name) + '<span class="right">' + o.score + '</span></button>').join('') +
        '<button class="choice" data-swap="">No cambiar</button></div></section>';
      else body = wait(esc(B.chooser.name) + ' decide', 'Puede cambiar sus puntos con los de un rival.');
    } else if (ph === 'swapDone') {
      body = wait('Intercambio hecho', esc(S.swapInfo.a.name) + ' y ' + esc(S.swapInfo.b.name) + ' cambian sus puntos.');
    } else if (ph === 'sensePrep') {
      const r = S.sense.ready;
      body = '<section class="block center"><div class="kicker">' + (S.sense.kind === 8 ? 'Las estatuas' : 'Pulso de cirujano') + '</div>' +
        (r === 'ok' ? '<h2 class="huge">Sensor listo</h2><p>' + (S.sense.kind === 8 ? 'Sujeta bien el móvil: vas a bailar con él.' : 'Sujeta el móvil plano, como una bandeja.') + '</p>'
          : '<h2 class="huge">Activa el sensor</h2>' + tbar + (r === 'no' ? '<p class="warn-t">' + esc(senseErr || 'No he podido usar el sensor de movimiento. Prueba otra vez.') + '</p>' : '') +
            '<button class="big go" data-sense="1">Activar sensor</button><p class="muted">Solo se usa el movimiento del móvil durante esta prueba.</p>') +
        '<p class="muted">Agárralo con firmeza o con la correa: no lo sueltes.</p></section>';
    } else if (ph === 'statCount' || ph === 'statDance' || ph === 'statFreeze' || ph === 'statResult' || ph === 'statWinner') {
      const St = S.stat || {};
      if (ph === 'statCount') body = '<section class="block center"><div class="kicker">Las estatuas</div><h2 class="huge stat-count-ph">' + (St.count || '') + '</h2><p>¡Prepárate para bailar!</p></section>'; else
      if (ph === 'statWinner') body = wait((St.winners || []).some((w) => w.id === me.id) ? '¡Sigues en pie! +' + St.bonus : 'Fin de las estatuas', (St.winners || []).map((w) => esc(w.name)).join(', '));
      else if (!St.alive) body = wait('Eliminado', St.why === 'sin sensor' ? 'Tu móvil no tiene sensor de movimiento disponible.' : St.why === 'dejó de bailar' ? 'Te quedaste quieto con música.' : 'Te moviste cuando se paró la música.');
      else if (ph === 'statResult') body = wait('¡Sigues en pie!', (St.moved && St.moved.length ? 'Fuera: ' + St.moved.map(esc).join(', ') : 'Nadie se ha movido.'));
      else { bare = true; body = '<section class="stat-ph ' + (ph === 'statDance' ? 'dance' : 'freeze') + '"><div class="stat-big">' + (ph === 'statDance' ? '¡Baila!' : '¡Quieto!') + '</div><div id="warnbox" class="warnbox">¡Muévete o quedas fuera!</div></section>'; }
    } else if (ph === 'pulsoCal' || ph === 'pulsoPlay' || ph === 'pulsoEnd' || ph === 'pulsoResult') {
      const Pp = S.pulso || {};
      if (!Pp.playing) body = wait('Mira la tele', 'Esta prueba es para los que tienen sensor.');
      else if (ph === 'pulsoCal') body = wait('Sujeta el móvil plano', 'Como una bandeja, a la altura del pecho. Empieza enseguida.');
      else if (ph === 'pulsoPlay') { bare = true; body = '<section class="pulso-ph">' + tbar + '<canvas id="pcv" width="600" height="600"></canvas><div class="ppct-lab">En el centro</div><div class="ppct" id="ppct">–</div></section>'; }
      else body = wait(Pp.res ? '+' + Pp.res.score + ' puntos' : '¡Tiempo!', Pp.res ? 'Bola en el centro: ' + Math.round(Pp.res.pct * 100) + ' %' : 'Calculando…');
    } else if (ph === 'buzz' || ph === 'buzzAnswer' || ph === 'buzzReveal' || ph === 'buzzWinner') {
      const Z = S.bz, lv = LEVELS[me.level];
      if (ph === 'buzzWinner') body = wait((Z.winners || []).some((w) => w.id === me.id) ? '¡Sigues en pie! +' + Z.bonus : 'Fin del botón rojo', (Z.winners || []).map((w) => esc(w.name)).join(', ') + (Z.winners && Z.winners.length ? ' gana la ronda.' : ''));
      else if (!Z.alive && ph !== 'buzzReveal') body = wait('Eliminado', 'Mira la tele: sigue la ronda hasta que quede uno.');
      else if (ph === 'buzz') {
        const locked = !openAt || Date.now() < openAt, hit = tapped() !== null;
        bare = true;
        body = '<section class="pad" style="--lc:' + lv.color + '"><div class="pad-head"><span class="lvl">Tu panel: ' + lv.name + '</span>' + tbar + '</div>' +
          '<div class="red-wrap"><button class="red-btn' + (locked ? ' locked' : '') + (hit ? ' pressed' : '') + '" data-buzz="1"' + (locked || hit || S.paused ? ' disabled' : '') + '><span>' + (locked ? 'Espera…' : '¡Pulsa!') + '</span></button></div>' +
          '<p class="sent">' + (hit ? 'Enviando…' : locked ? 'Lee tu pregunta en la tele. El pulsador se abre en un momento.' : 'Pulsa solo si sabes la respuesta: si fallas, quedas eliminado.') + '</p></section>';
      } else if (ph === 'buzzAnswer') {
        if (Z.isBuzzer) {
          bare = true;
          body = '<section class="pad" style="--lc:' + lv.color + '"><div class="pad-head"><span class="lvl">¡Respondes tú! · ' + lv.name + '</span>' + tbar + '</div>' +
            '<div class="pad-grid n' + Z.n + '">' + Array.from({ length: Z.n }, (_, i) => '<button class="pad-btn' + (tapped() === null ? '' : tapped() === i ? ' on' : ' off') + '" data-ans="' + i + '" style="--oc:' + OPT_COLORS[i] + '"' + (tapped() !== null || S.paused ? ' disabled' : '') + '>' + LETTERS[i] + '</button>').join('') + '</div></section>';
        } else body = wait('Responde ' + esc(Z.buzzer ? Z.buzzer.name : ''), buzzLate ? 'Has pulsado, pero se te ha adelantado por muy poco.' : 'Si falla, queda eliminado.');
      } else {
        const L = Z.last || {};
        if (L.nobody) body = wait('Nadie ha pulsado', 'Siguiente pregunta.');
        else if (L.id === me.id) body = '<section class="block center result ' + (L.correct ? 'yes' : 'no') + '"><div class="mark">' + (L.correct ? '✓' : '✗') + '</div><h2>' + (L.correct ? '¡Correcto! +100' : 'Eliminado') + '</h2></section>';
        else body = wait(esc(L.name) + (L.correct ? ' acierta' : ' queda eliminado'), Z.alive ? 'Tú sigues en juego.' : '');
      }
    } else if (ph === 'karaPrep' || ph === 'karaSing' || ph === 'karaResult') {
      const K = S.kara;
      const meter = '<div class="meter"><i id="lvl"></i></div>';
      if (ph === 'karaResult') body = wait(K.isSinger ? (K.nomic ? 'Sin micrófono' : '+' + K.score + ' puntos') : esc(K.singer.name) + ': +' + K.score, K.nomic ? '' : 'Afinación ' + Math.round((K.pct || 0) * 100) + ' %');
      else if (!K.isSinger) body = wait(ph === 'karaPrep' ? 'Canta ' + esc(K.singer.name) : 'Escucha a ' + esc(K.singer.name), '«' + esc(K.title) + '»');
      else if (!mic) {
        body = '<section class="block center"><div class="kicker">El karaoke</div><h2 class="huge">¡Te toca cantar!</h2><p class="song-name">«' + esc(K.title) + '»</p>' +
          (ph === 'karaPrep' ? tbar : '') +
          (micErr ? '<p class="warn-t">' + esc(micErr) + '</p>' : '') +
          '<button class="big go" data-mic="1">Activar micrófono</button>' +
          (micErr && ph === 'karaPrep' ? '<button class="link" data-nomic="1">Pasar turno</button>' : '') +
          '<p class="muted">Tu voz no sale del móvil: solo se envían las notas que cantas y la puntuación.</p></section>';
      } else if (ph === 'karaPrep') {
        body = '<section class="block center"><div class="kicker">Micrófono listo</div><h2 class="huge">Acércalo a la boca</h2><p class="song-name">«' + esc(K.title) + '»</p>' + meter + '<p class="muted">Empieza enseguida. Mira la letra en la tele.</p></section>';
      } else {
        bare = true;
        body = '<section class="block center sing"><div class="kicker">' + esc(K.title) + '</div><div class="cd" id="cd">…</div>' + meter +
          '<div class="live-lab">Afinación en directo</div><div class="live" id="live">–</div><p class="muted">Canta mirando la letra de la tele. Da igual la octava: puntúa la nota.</p></section>';
      }
    } else if (ph === 'micPrep') {
      const ok = S.mic.ready === 'ok' && mic;
      body = '<section class="block center"><div class="kicker">' + esc(QLS.ROUNDS[S.round] ? QLS.ROUNDS[S.round].name : '') + '</div>' +
        (ok ? '<h2 class="huge">Micrófono listo</h2><div class="meter"><i id="lvl"></i></div><p>Tenlo cerca de la boca durante la prueba.</p>'
          : '<h2 class="huge">Activa el micrófono</h2>' + tbar + (micErr ? '<p class="warn-t">' + esc(micErr) + '</p>' : '') +
            '<button class="big go" data-vmic="1">Activar micrófono</button>') +
        '<p class="muted">Tu voz no sale del móvil: solo se envían los resultados.</p></section>';
    } else if (ph === 'humPrep' || ph === 'humPlay' || ph === 'humReveal') {
      const H = S.hum;
      if (ph === 'humReveal') {
        if (H.isHummer) body = wait(H.hum > 0 ? '+' + H.hum + ' puntos' : 'Nadie la ha adivinado', H.hum > 0 ? (H.nOk === 1 ? 'Un concursante' : H.nOk + ' concursantes') + ' la han adivinado.' : 'Pierdes 100 puntos. Era «' + esc(H.correctText) + '».');
        else body = '<section class="block center result ' + (H.mine ? 'yes' : 'no') + '"><div class="mark">' + (H.mine ? '✓' : '✗') + '</div><h2>' + (H.mine ? '¡Correcto! +' + H.mine : H.mine === 0 ? 'Fallaste' : 'Sin respuesta') + '</h2><p>Era <b>' + LETTERS[H.correct] + '</b>: ' + esc(H.correctText) + '</p></section>';
      } else if (H.isHummer) {
        body = '<section class="block center hum-card"><div class="kicker">' + (ph === 'humPrep' ? 'Tu canción secreta' : '¡Tararea ya!') + '</div>' +
          '<h2 class="huge">' + esc(H.song.t) + '</h2><p class="song-name">' + esc(H.song.a) + '</p>' + (ph === 'humPlay' ? tbar : '') +
          '<p class="muted">Solo «na, na, na»: sin letra, sin gestos y sin decir el título. Si nadie la adivina, pierdes 100 puntos.</p></section>';
      } else if (ph === 'humPrep') body = wait('Atento', esc(H.hummer.name) + ' va a tararear una canción. Prepárate para adivinarla.');
      else {
        const sel = H.answer != null ? H.answer : tapped(), done = sel != null;
        bare = true;
        body = '<section class="pad" style="--lc:#ffd23f"><div class="pad-head"><span class="lvl">¿Qué canción tararea ' + esc(H.hummer.name) + '?</span>' + tbar + '</div>' +
          '<div class="pad-grid n' + H.n + '">' + Array.from({ length: H.n }, (_, i) =>
            '<button class="pad-btn' + (done && sel === i ? ' on' : '') + (done && sel !== i ? ' off' : '') + '" data-hum="' + i + '" style="--oc:' + OPT_COLORS[i] + '"' + (done || S.paused ? ' disabled' : '') + '>' + LETTERS[i] + '</button>').join('') +
          '</div><p class="sent">' + (H.answer != null ? 'Respuesta enviada' : done ? 'Enviando…' : 'Las canciones están en la tele') + '</p></section>';
      }
    } else if (voiceView() && !mic && voiceView().pending) {
      const VV = voiceView();
      body = '<section class="block center"><div class="kicker">' + esc(QLS.ROUNDS[S.round] ? QLS.ROUNDS[S.round].name : '') + '</div>' +
        '<h2 class="huge">' + (VV.V.inGame ? 'Activa el micrófono' : '¿Te apuntas?') + '</h2>' +
        '<p>' + (VV.V.inGame ? 'Lo necesitas para jugar tu turno.' : 'Activa el micrófono y entras al final de la cola.') + '</p>' +
        (micErr ? '<p class="warn-t">' + esc(micErr) + '</p>' : '') +
        '<button class="big go" data-vmic="1">Activar micrófono</button><p class="muted">Tu voz no sale del móvil: solo se envían los resultados.</p></section>';
    } else if (voiceView() && !voiceView().V.inGame && voiceView().pending) {
      body = wait('Micrófono listo', 'Entras al final de la cola. Espera tu turno.');
    } else if (ph.startsWith('eco')) {
      const E = S.eco || {};
      if (ph === 'ecoWinner') { const r = E.res; body = wait(r ? r.pos + 'º · ' + r.n + ' notas' : 'Fin del eco', r ? '+' + r.pts + ' puntos' : ''); }
      else if (!E.inGame) body = wait('Mira la tele', 'Esta prueba es para quien tiene el micrófono activado.');
      else if (!E.mine) body = E.played ? wait('Has llegado a ' + (E.best || 0) + ' notas', 'Ahora le toca a ' + esc(E.turn) + '.') : wait('Le toca a ' + esc(E.turn), 'Espera tu turno y escucha bien las melodías.');
      else if (ph === 'ecoTurn') body = '<section class="block center"><div class="kicker">El eco</div><h2 class="huge">¡Te toca!</h2><p>Escucha la melodía en la tele y luego cántala tú. Cada acierto, una nota más.</p></section>';
      else if (ph === 'ecoListen') body = '<section class="block center"><div class="kicker">El eco</div><h2 class="huge">¡Escucha!</h2><p>Memoriza la melodía de ' + E.n + ' notas. Después la cantas tú.</p>' + cueBtn(E.cue) + '</section>';
      else if (ph === 'ecoSing') {
        if (!mic) body = wait('Sin micrófono', 'Activa el micrófono para seguir jugando.');
        else if (eco && eco.sent) body = wait('¡Hecho!', 'Mira la tele…');
        else { bare = true; body = '<section class="block center sing"><div class="kicker">El eco · ' + E.n + ' notas</div><div class="cd" id="ecd">Nota 1</div><div class="eco-dots ph" id="edots">' + '<i></i>'.repeat(E.n) + '</div><div class="meter"><i id="lvl"></i></div><div class="heard" id="heard"></div><p class="muted">Canta nota a nota, separándolas: «la… la… la…». Da igual la octava.</p></section>'; }
      } else {
        body = E.ok ? wait('¡Perfecto! ' + E.good + ' de ' + E.n, E.more ? 'Siguiente: ' + (E.n + 1) + ' notas' : '¡Melodía más larga completada!')
          : wait((E.good || 0) + ' de ' + E.n + ' notas', 'Había que acertarlas todas. Te quedas en ' + (E.best || 0) + ' notas.');
      }
    } else if (ph.startsWith('nota')) {
      const N = S.nota || {};
      const secs = (x) => x.toFixed(1).replace('.', ',');
      if (ph === 'notaResult') { const r = N.res; body = wait(r ? r.pos + 'º · ' + secs(r.secs) + ' s' : 'Fin', r ? '+' + r.pts + ' puntos' : ''); }
      else if (!N.inGame) body = wait('Mira la tele', 'Esta prueba es para quien tiene el micrófono activado.');
      else if (!N.playing) body = N.mySecs != null ? wait('Has aguantado ' + secs(N.mySecs) + ' s', 'Ahora le toca a ' + esc(N.turn) + '.') : wait('Le toca a ' + esc(N.turn), 'Espera tu turno.');
      else if (ph === 'notaTurn') body = '<section class="block center"><div class="kicker">Aguanta la nota</div><h2 class="huge">¡Te toca!</h2><p>Escucha la nota en la tele y aguántala todo lo que puedas.</p></section>';
      else if (ph === 'notaListen') body = '<section class="block center"><div class="kicker">Aguanta la nota</div><h2 class="huge">¡Escucha la nota!</h2><p>Cuando acabe, cántala y aguántala sin desafinar.</p>' + cueBtn(N.cue) + '</section>';
      else if (ph === 'notaSing') {
        if (nota && nota.done) body = wait(secs(nota.secs) + ' segundos', 'Mira la tele…');
        else { bare = true; body = '<section class="block center sing"><div class="kicker">Aguanta la nota</div><div class="nst" id="nst">¡Canta la nota!</div><div class="cd" id="nsecs">0,0 s</div><div class="meter"><i id="lvl"></i></div><div class="heard" id="heard"></div><p class="muted">Da igual la octava. Si paras o desafinas más de medio segundo, se acaba.</p></section>'; }
      } else body = wait(N.mySecs != null ? secs(N.mySecs) + ' segundos' : 'Mira la tele', '');
    } else if (ph.startsWith('asc')) {
      const Q = S.asc || {};
      const tm = (r) => r && r.time != null ? r.time.toFixed(1).replace('.', ',') + ' s' : 'No has llegado';
      if (ph === 'ascResult') { const r = Q.res; body = wait(r ? r.pos + 'º' + (r.time != null ? ' · ' + r.time.toFixed(1).replace('.', ',') + ' s' : '') : 'Fin', r ? '+' + r.pts + ' puntos' : ''); }
      else if (!Q.inGame) body = wait('Mira la tele', 'Esta prueba es para quien tiene el micrófono activado.');
      else if (!Q.playing) body = Q.mine ? wait('Tu tiempo: ' + tm(Q.mine), 'Ahora le toca a ' + esc(Q.turn) + '.') : wait('Le toca a ' + esc(Q.turn), 'Espera tu turno.');
      else if (ph === 'ascTurn') body = '<section class="block center"><div class="kicker">El ascensor</div><h2 class="huge">¡Te toca!</h2><p>Primero calibramos tu voz. Ten el móvil cerca de la boca.</p></section>';
      else if (ph === 'ascShow') body = wait(tm(Q.mine), 'Mira la tele…');
      else if (ph === 'ascCal') body = '<section class="block center"><div class="kicker">El ascensor · calibración</div><h2 class="huge cal" id="calt">Prepárate…</h2><div class="meter"><i id="lvl"></i></div><div class="heard" id="heard"></div><p class="muted">Así la bola se adapta a tu voz, sea grave o aguda.</p></section>';
      else if (ph === 'ascPlay') { bare = true; body = '<section class="asc-ph">' + '<canvas id="acv" width="640" height="760"></canvas><p class="muted">Aguda: sube · Grave: baja · Silencio: se queda quieta</p></section>'; }
      else { const r = Q.res; body = wait(r ? r.pos + 'º' + (r.time != null ? ' · ' + r.time.toFixed(1).replace('.', ',') + ' s' : '') : 'Fin', r ? '+' + r.pts + ' puntos' : ''); }
    } else if (ph.startsWith('dib') && S.dib) {
      body = dibScreen(ph);
      bare = ph === 'dibPlay';
    } else if (ph.startsWith('img') && S.img) {
      body = imgScreen(ph);
      bare = ph === 'imgPlay';
    } else if (ph.startsWith('risa') && S.risa) {
      const Rr = S.risa, jn = esc(Rr.joker ? Rr.joker.name : ''), vn = esc(Rr.victim ? Rr.victim.name : '');
      if (ph === 'risaResult') {
        const L = Rr.last || {};
        body = wait(L.laughed == null ? 'Sin cámara' : L.laughed ? '¡Se ha reído!' : '¡Ha aguantado!', L.win === me.id ? '¡Ganas ' + L.pts + ' puntos!' : 'Mira la tele…');
      } else if (Rr.role === 'joker') {
        if (ph === 'risaTurn') body = '<section class="block center"><div class="kicker">No te rías</div><h2 class="huge">¡Te toca hacer reír a ' + vn + '!</h2><p>Vas a apuntar la cámara de atrás de tu móvil a su cara. Busca un sitio con buena luz.</p></section>';
        else if (ph === 'risaPrep' && !(window.QLSRisa && QLSRisa.active())) body = '<section class="block center"><div class="kicker">No te rías</div><h2 class="huge">Activa la cámara</h2>' +
          (risaFail ? '<p class="warn-t">' + esc(QLSRisa.why || 'No he podido abrir la cámara. Prueba otra vez.') + '</p>' : '') +
          '<button class="big go" data-risacam="1"' + (risaBusy ? ' disabled' : '') + '>' + (risaBusy ? 'Preparando la cámara…' : '📷 Activar cámara') + '</button>' +
          '<p class="muted">Apunta a la cara de ' + vn + ', de frente y con buena luz. La imagen solo se ve en la tele: no se guarda en ningún sitio.</p></section>';
        else body = wait('¡Haz reír a ' + vn + '!', 'Apunta la cámara a su cara.');
      } else if (Rr.role === 'victim') {
        body = ph === 'risaTurn' || ph === 'risaPrep' ? wait('😐 ¡Que no te hagan reír!', jn + ' va a apuntarte con su cámara. Ponte de frente y con buena luz.')
          : '<section class="block center"><div class="kicker">No te rías</div><div class="medal-big">😐</div><h2 class="huge">¡Aguanta serio!</h2><p>Mira a ' + jn + ' y no sonrías.</p></section>';
      } else body = wait('Mira la tele', jn + ' intenta hacer reír a ' + vn + '.');
    } else if (ph === 'ladder') {
      body = '<section class="block center"><div class="kicker">La final</div><h2 class="huge">Peldaño ' + me.step + ' de 10</h2>' +
        '<ol class="mini-rank">' + S.ranking.map((p) => '<li style="--pc:' + p.color + '"' + (p.id === me.id ? ' class="me-row"' : '') + '><span class="dot"></span>' + esc(p.name) + '<b>' + p.step + '/10</b></li>').join('') + '</ol></section>';
    } else if (ph === 'final' && Date.now() < finalAt) {
      body = '<section class="block center"><div class="kicker">Gran final</div><h2 class="huge">Mira la tele…</h2><p>¡Se descubre el podio!</p><div class="drum">🥁</div></section>';
    } else if (ph === 'final') {
      const i = S.ranking.findIndex((p) => p.id === me.id);
      const MED = [['🥇', '¡Oro! ¡Has ganado!', '#ffd23f'], ['🥈', '¡Plata!', '#cfd8e6'], ['🥉', '¡Bronce!', '#e08a4c']][i];
      body = '<section class="block center">' + (MED ? '<div class="medal-big" style="--mc:' + MED[2] + '">' + MED[0] + '</div><h2 class="huge">' + MED[1] + '</h2>' : '<div class="kicker">Resultado final</div><h2 class="huge">Quedas ' + (i + 1) + 'º</h2>') +
        '<ol class="mini-rank">' + S.ranking.map((p, k) => '<li style="--pc:' + p.color + '"' + (p.id === me.id ? ' class="me-row"' : '') + '><span>' + (['🥇', '🥈', '🥉'][k] || (k + 1) + 'º') + '</span>' + esc(p.name) + '<b>' + p.score + '</b></li>').join('') + '</ol>' +
        (S.isHost ? '<button class="big go" data-cmd="start">Otra partida</button><button type="button" class="ghost-btn" data-cmd="end">Volver a la sala</button> ' + kickBtn() : '') + '</section>';
    } else if (ph === 'scores') {
      const pos = S.ranking.findIndex((p) => p.id === me.id) + 1;
      body = '<section class="block center"><div class="kicker">' + (ph === 'final' ? 'Resultado final' : 'Marcador') + '</div>' +
        '<h2 class="huge">' + (ph === 'final' && S.champion === me.id ? '¡Has ganado!' : 'Vas ' + pos + 'º') + '</h2>' +
        '<ol class="mini-rank">' + S.ranking.map((p) => '<li style="--pc:' + p.color + '"' + (p.id === me.id ? ' class="me-row"' : '') + '><span class="dot"></span>' + esc(p.name) + '<b>' + p.score + '</b></li>').join('') + '</ol>' +
        (ph === 'final' && S.isHost ? '<button class="big go" data-cmd="start">Otra partida</button>' : '') + '</section>';
    }
    if (S.paused) body += '<div class="pausebox">Partida en pausa</div>';
    const html = '<main class="ph-wrap' + (bare ? ' bare' : '') + '">' + statusBanner() + (bare ? '' : head()) + body + hostBar() + '</main>';
    if (html !== lastHtml) {
      // Con un trazo a medias no se cambia el lienzo bajo el dedo.
      if (dibCan() && dib.cur && document.getElementById('dcv')) { repaintLater = true; return; }
      // Con el dedo encima de un botón no se repinta: si el botón desaparece bajo el dedo, la tablet anula el toque.
      if (touchAt && Date.now() - touchAt < 1500) {
        repaintLater = true;
        // Por si el navegador no avisa de que se levantó el dedo: no quedarse con la pantalla anterior.
        clearTimeout(repaintT); repaintT = setTimeout(() => { if (repaintLater) { touchAt = 0; repaintLater = false; render(); } }, 1600);
        return;
      }
      lastHtml = html; app.innerHTML = html;
    }
    dibMount();
    paintBar();
  }

  function paintBar() {
    const el = document.getElementById('tb');
    if (!el) return;
    const left = S && S.paused ? (S.q ? S.q.remain : 0) : Math.max(0, deadline - Date.now());
    const f = Math.max(0, Math.min(1, left / total));
    el.style.width = (f * 100).toFixed(1) + '%';
    el.parentElement.classList.toggle('hurry', f < 0.3);
  }
  setInterval(paintBar, 150);
  // Al acabar su tiempo se apagan los botones: antes seguían encendiéndose y la tele ya no contaba la respuesta.
  let upFor = 0;
  setInterval(() => { if (S && timeUp()) { if (!upFor) { upFor = 1; render(); } } else upFor = 0; }, 100);
  // Registro de pruebas: cada toque durante un reto de responder, aunque caiga fuera de un botón o esté apagado.
  const LOGGED = ['question', 'vote', 'duelBet', 'humPlay', 'dibPlay', 'imgPlay', 'buzz', 'buzzAnswer'];
  function logTouch(x, y, via) {
    if (!S || !LOGGED.includes(S.phase) || (S.phase === 'question' && !S.q)) return;
    const el = document.elementFromPoint(x, y) || app, b = el.closest('button');
    // Al dibujar solo interesa el primer trazo y los que llegan por la segunda vía.
    if (S.dib && S.dib.isDrawer && dib && dib.strokes.length > 1 && via === 'puntero') return;
    dg('toque', { fase: S.phase, via, b: b ? keyOf(b) : el.id || null, apagado: b ? b.disabled : null, left: deadline - Date.now() });
  }
  // ptrAt: último aviso de puntero. Si llega un toque sin él, el móvil no los está mandando.
  let ptrAt = 0, ptrTs = 0;
  const noPtr = (e) => Date.now() - ptrAt > 80 && Math.abs(e.timeStamp - ptrTs) > 80;
  document.addEventListener('pointerdown', (e) => { ptrAt = Date.now(); ptrTs = e.timeStamp; logTouch(e.clientX, e.clientY, 'puntero'); }, true);
  document.addEventListener('touchstart', (e) => { const t = e.changedTouches[0]; if (noPtr(e)) logTouch(t.clientX, t.clientY, 'táctil'); }, { capture: true, passive: true });


  app.addEventListener('pointerdown', (e) => { if (e.target.closest('button')) touchAt = Date.now(); }, true);
  const touchEnd = () => { if (!touchAt) return; setTimeout(() => { touchAt = 0; if (repaintLater) { repaintLater = false; render(); } }, 400); };
  document.addEventListener('pointerup', touchEnd, true);
  document.addEventListener('pointercancel', touchEnd, true);
  // Los pulsadores de juego (A/B/C/D, pulsador, tarareo) responden al tocar, no al soltar:
  // en tablet un dedo que se desliza un poco o una pulsación larga anulaba el «click» y la
  // respuesta no llegaba a la tele.
  const FAST = '[data-ans],[data-buzz],[data-hum],[data-dib],[data-img]';
  let fastAt = 0, fastKey = '';
  app.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const b = e.target.closest(FAST);
    if (!b || b.disabled) return;
    e.preventDefault();
    fastKey = keyOf(b); fastAt = Date.now();
    act(b);
  });
  // Si el móvil no manda el aviso de puntero, se atiende el táctil: la respuesta no depende solo del «click».
  app.addEventListener('touchstart', (e) => {
    const b = e.target.closest(FAST);
    if (!b || b.disabled || !noPtr(e)) return;
    touchAt = Date.now(); fastKey = keyOf(b); fastAt = Date.now();
    act(b);
  }, { passive: true });
  document.addEventListener('touchend', touchEnd, true);
  app.addEventListener('contextmenu', (e) => { if (e.target.closest(FAST + ',' + TAP)) e.preventDefault(); });
  function keyOf(b) { return Object.keys(b.dataset).map((k) => k + b.dataset[k]).join(); }
  // Votos, apuestas y elecciones responden al levantar el dedo. El «click» del navegador se anula si el dedo
  // tiembla o se queda apoyado un momento: el botón se hundía y a la tele no le llegaba nada.
  const TAP = '[data-vote],[data-on],[data-amt],[data-bet],[data-rival],[data-cat],[data-cell],[data-swap],[data-back],[data-dibc],[data-dibw],[data-dibundo],[data-dibclear]';
  // Se mira con eventos táctiles: los de puntero se cancelan en cuanto el navegador cree que se quiere desplazar.
  let down = null, tapAt = 0;
  app.addEventListener('touchstart', (e) => {
    const t = e.changedTouches[0], b = e.target.closest(TAP);
    if (b && !b.disabled) down = { id: t.identifier, key: keyOf(b), x: t.clientX, y: t.clientY, top: scrollY, pk: S && S.pk };
  }, { passive: true });
  document.addEventListener('touchcancel', () => { down = null; });
  document.addEventListener('touchend', (e) => {
    const d = down, t = d && [...e.changedTouches].find((x) => x.identifier === d.id);
    if (!t) return;
    down = null;
    // Si la página se ha desplazado, no era una pulsación.
    if (!S || d.pk !== S.pk || Math.abs(scrollY - d.top) > 8 || Math.hypot(t.clientX - d.x, t.clientY - d.y) > 40) return;
    const at = document.elementFromPoint(t.clientX, t.clientY), b = at && at.closest(TAP);
    if (!b || b.disabled || keyOf(b) !== d.key) return;
    tapAt = Date.now();
    act(b);
  });
  app.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    if (b.matches(FAST) && keyOf(b) === fastKey && Date.now() - fastAt < 1500) return; // ya atendida al tocar
    if (b.matches(TAP) && Date.now() - tapAt < 500) return; // ídem; y si la pantalla cambió al tocar, que no pulse lo que hay debajo
    act(b);
  });
  function act(b) {
    const d = b.dataset;
    if (d.kick) { kickAsk = null; kickBox.hidden = false; paintKick(); }
    else if (d.ans != null) { if (timeUp()) { render(); return; } press({ t: 'answer', choice: Number(d.ans), left: S.phase === 'question' ? deadline - Date.now() : undefined }, Number(d.ans)); buzz(30); b.classList.add('on'); app.querySelectorAll('[data-ans]').forEach((x) => { x.disabled = true; if (x !== b) x.classList.add('off'); }); }
    else if (d.vote) { press({ t: 'vote', target: d.vote }, d.vote); buzz(30); b.classList.add('on'); app.querySelectorAll('[data-vote]').forEach((x) => x.disabled = true); }
    else if (d.rival) { pickRival = d.rival; render(); }
    else if (d.back) { pickRival = null; render(); }
    else if (d.cat) { sure({ t: 'duelPick', rival: pickRival, cat: d.cat }); buzz(30); }
    else if (d.on) { betOn = d.on; render(); }
    else if (d.amt) { betAmt = Number(d.amt); render(); }
    else if (d.bet) { if (betOn) { sure({ t: 'bet', on: betOn, amt: betAmt }); buzz(30); } }
    else if (d.cell != null) { sure({ t: 'cell', i: Number(d.cell) }); buzz(30); }
    else if (d.swap != null) { sure({ t: 'swap', target: d.swap || null }); buzz(30); }
    else if (d.selfie && joined) {
      if (d.selfie === 'off') { profile.pic = null; save(); sure({ t: 'pic', pic: null }); lastHtml = ''; render(); }
      else { onPic = (pic) => { sure({ t: 'pic', pic }); lastHtml = ''; render(); }; picker.click(); }
    }
    else if (d.name === 'edit') {
      editName = true; touchAt = 0; repaintLater = false; lastHtml = ''; render();
      const i = app.querySelector('#nn'); if (i) { i.focus(); i.select(); }
      const f = app.querySelector('#nameForm');
      if (f) f.onsubmit = (e) => {
        e.preventDefault();
        const n = i.value.trim().slice(0, 14);
        if (!n) { i.focus(); return; }
        profile.name = n; save(); sure({ t: 'name', name: n });
        if (S && S.me) S.me.name = n; // se ve al momento; la tele lo confirma con el siguiente estado
        editName = false; touchAt = 0; lastHtml = ''; render();
      };
    }
    else if (d.name === 'cancel') { editName = false; touchAt = 0; lastHtml = ''; render(); }
    else if (d.cmd) sure({ t: 'cmd', c: d.cmd });
    else if (d.level) { sure({ t: 'level', level: d.level }); profile.level = d.level; save(); }
    else if (d.sense) { b.disabled = true; sensorsOn().then((ok) => { senseAt = Date.now(); sure({ t: 'senseReady', ok }); lastHtml = ''; render(); }); }
    else if (d.risacam) risaCam();
    else if (d.buzz) { if (Date.now() >= openAt) { press({ t: 'buzz' }, 1); buzz(120); b.disabled = true; b.classList.add('pressed'); } }
    else if (d.mic) { micOn().then((ok) => { if (ok && S && S.phase === 'karaPrep') { readySent = S.kara.singer.id + S.kara.song; sure({ t: 'karaReady', ok: true }); } render(); }); }
    else if (d.cue) { b.disabled = true; sure({ t: 'cue' }); }
    else if (d.nomic) sure({ t: 'karaReady', ok: false });
    else if (d.vmic) { b.disabled = true; micOn().then((ok) => { if (S) { micSentFor = S.round + ':' + (S.mic ? S.mic.kind : ''); if (ok) lateAt = Date.now(); sure({ t: 'micReady', ok }); } lastHtml = ''; render(); }); }
    else if (d.dib != null) { press({ t: 'dibA', c: Number(d.dib) }, Number(d.dib)); buzz(30); b.classList.add('on'); app.querySelectorAll('[data-dib]').forEach((x) => { x.disabled = true; if (x !== b) x.classList.add('off'); }); }
    else if (d.img != null) { press({ t: 'imgA', c: Number(d.img) }, Number(d.img)); buzz(30); b.classList.add('on'); app.querySelectorAll('[data-img]').forEach((x) => { x.disabled = true; if (x !== b) x.classList.add('off'); }); }
    else if (d.dibc != null) { dibTool.c = Number(d.dibc); lastHtml = ''; render(); }
    else if (d.dibw != null) { dibTool.w = Number(d.dibw); lastHtml = ''; render(); }
    else if (d.dibundo) dibUndo();
    else if (d.dibclear) dibClear();
    else if (d.hum != null) { press({ t: 'hum', c: Number(d.hum) }, Number(d.hum)); buzz(30); b.classList.add('on'); app.querySelectorAll('[data-hum]').forEach((x) => { x.disabled = true; if (x !== b) x.classList.add('off'); }); }
  }

  let kicked = null;
  try { kicked = sessionStorage.getItem('qls-kicked'); sessionStorage.removeItem('qls-kicked'); } catch (e) {}
  if (kicked && kicked === code) {
    app.innerHTML = '<main class="ph-wrap center"><section class="block center"><h2 class="huge">Has salido del concurso</h2><p>El anfitrión te ha eliminado. Podrás volver a entrar en la próxima partida.</p><button class="ghost-btn" id="again">Volver a entrar</button></section></main>';
    app.querySelector('#again').onclick = screenJoin;
  }
  else if (!code) screenCode();
  else if (profile.name && profile.code === code) connect();
  else screenJoin();
})();
