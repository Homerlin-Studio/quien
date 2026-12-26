// Música y efectos de concurso, generados en el navegador con Web Audio.
// No hay archivos de audio: todo se sintetiza, así que pesa poco y carga al instante.
(function () {
  let onState = null; // aviso a la tele cuando el navegador activa o corta el sonido
  let out = null, meter = null, meterBuf = null;
  let ctx = null, master, musicBus, sfxBus, delay, noiseBuf;
  let track = null, step = 0, nextTime = 0, timer = null, musicOn = true;
  try { musicOn = localStorage.getItem('qls-music') !== 'off'; } catch (e) {}

  function init() {
    if (ctx) { if (ctx.state !== 'running') { const r = ctx.resume(); if (r && r.catch) r.catch(() => {}); } return ctx; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    ctx.onstatechange = () => { if (onState) onState(ctx.state); };
    master = ctx.createGain(); master.gain.value = 0.8;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 4;
    master.connect(comp).connect(ctx.destination); out = comp;
    musicBus = ctx.createGain(); musicBus.gain.value = musicOn ? 0.55 : 0; musicBus.connect(master);
    sfxBus = ctx.createGain(); sfxBus.gain.value = 0.9; sfxBus.connect(master);
    // Eco suave para dar sensación de plató.
    delay = ctx.createDelay(1); delay.delayTime.value = 0.28;
    const fb = ctx.createGain(); fb.gain.value = 0.28;
    const wet = ctx.createGain(); wet.gain.value = 0.22;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2600;
    delay.connect(lp).connect(fb).connect(delay); lp.connect(wet).connect(master);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return ctx;
  }

  // Con el sonido bloqueado no se programa nada: se quedaría en cola y sonaría todo de golpe al activarlo.
  const ready = () => !!init() && ctx.state === 'running';
  const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);

  // ---------- Instrumentos ----------
  function voice(bus, { type = 'sawtooth', midi, t, dur, vol = 0.2, cutoff = 3000, q = 1, attack = 0.01, release = 0.12, detune = 0, send = 0, glideFrom = null }) {
    const o = ctx.createOscillator(), g = ctx.createGain(), f = ctx.createBiquadFilter();
    o.type = type; o.detune.value = detune;
    if (glideFrom != null) { o.frequency.setValueAtTime(hz(glideFrom), t); o.frequency.exponentialRampToValueAtTime(hz(midi), t + 0.08); }
    else o.frequency.setValueAtTime(hz(midi), t);
    f.type = 'lowpass'; f.frequency.setValueAtTime(cutoff, t); f.Q.value = q;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.setValueAtTime(vol, t + Math.max(attack, dur - release));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(f).connect(g).connect(bus);
    if (send) { const s = ctx.createGain(); s.gain.value = send; g.connect(s).connect(delay); }
    o.start(t); o.stop(t + dur + 0.05);
  }
  function brass(bus, midi, t, dur, vol = 0.12) {
    [-8, 0, 8].forEach((dt) => voice(bus, { type: 'sawtooth', midi, t, dur, vol: vol / 2, cutoff: 1800, attack: 0.03, release: 0.15, detune: dt, send: 0.5 }));
    voice(bus, { type: 'square', midi: midi + 12, t, dur, vol: vol / 4, cutoff: 2600, attack: 0.03, send: 0.4 });
  }
  // Guitarra eléctrica distorsionada: quintas (power chords) con sierras desafinadas y saturación.
  let distCurve = null;
  function dist(bus, notes, t, dur, vol, muted) {
    if (!distCurve) { distCurve = new Float32Array(1024); for (let i = 0; i < 1024; i++) { const v = i / 511.5 - 1; distCurve[i] = Math.tanh(v * 9) * 0.8; } }
    const ws = ctx.createWaveShaper(), pre = ctx.createGain(), lp = ctx.createBiquadFilter(), hp = ctx.createBiquadFilter(), g = ctx.createGain();
    ws.curve = distCurve; pre.gain.value = 0.9;
    lp.type = 'lowpass'; lp.frequency.setValueAtTime(muted ? 1100 : 3400, t); lp.Q.value = 0.9;
    hp.type = 'highpass'; hp.frequency.value = 90;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.005);
    g.gain.setValueAtTime(vol, t + Math.max(0.01, dur - (muted ? 0.05 : 0.12)));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur + (muted ? 0.03 : 0.12));
    pre.connect(ws).connect(hp).connect(lp).connect(g).connect(bus);
    notes.forEach((m) => [-9, 7].forEach((dt) => {
      const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = hz(m); o.detune.value = dt;
      const og = ctx.createGain(); og.gain.value = 0.35; o.connect(og).connect(pre); o.start(t); o.stop(t + dur + 0.2);
    }));
  }
  function kick(t, vol = 0.9) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.14);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
    o.connect(g).connect(musicBus); o.start(t); o.stop(t + 0.35);
  }
  function noise(bus, t, dur, vol, freq, type = 'highpass') {
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noiseBuf; f.type = type; f.frequency.value = freq;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(bus); s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.02);
  }
  const hat = (t, v = 0.12) => noise(musicBus, t, 0.05, v, 8000);
  const snare = (t, v = 0.35) => { noise(musicBus, t, 0.18, v, 1500, 'bandpass'); voice(musicBus, { type: 'triangle', midi: 50, t, dur: 0.1, vol: v / 2, cutoff: 4000 }); };
  const clap = (t, v = 0.3) => { [0, 0.012, 0.024].forEach((d) => noise(musicBus, t + d, 0.12, v, 1200, 'bandpass')); };
  const tickTock = (t, hi) => voice(musicBus, { type: 'square', midi: hi ? 96 : 89, t, dur: 0.03, vol: 0.06, cutoff: 6000, attack: 0.002, release: 0.02 });

  // ---------- Pistas ----------
  // Cada pista: bpm y una función que programa un paso de semicorchea.
  const TRACKS = {
    // Sala de espera: groove luminoso, tono de programa de tarde.
    lobby: {
      bpm: 118,
      bars: [[48, 52, 55, 59], [45, 48, 52, 55], [41, 45, 48, 52], [43, 47, 50, 53]], // Cmaj7 Am7 Fmaj7 G7
      lead: [72, null, 76, 79, null, 76, 74, null, 72, null, 69, 72, null, null, 74, null],
      play(s, t, d) {
        const bar = Math.floor(s / 16) % 4, i = s % 16, ch = this.bars[bar];
        if (i % 4 === 0) kick(t, 0.75);
        if (i === 4 || i === 12) clap(t, 0.22);
        if (i % 2 === 1) hat(t, 0.07); else hat(t, 0.035);
        const bassPat = [0, null, 0, 12, null, 0, 7, null, 0, null, 0, 12, null, 7, 10, null];
        if (bassPat[i] != null) voice(musicBus, { type: 'sawtooth', midi: ch[0] - 12 + bassPat[i], t, dur: d * 1.6, vol: 0.16, cutoff: 700, q: 6 });
        if (i === 0 || i === 6 || i === 10) ch.forEach((n) => voice(musicBus, { type: 'square', midi: n + 12, t, dur: d * 1.5, vol: 0.025, cutoff: 2200, send: 0.3 }));
        if (Math.floor(s / 64) % 2 === 1 && this.lead[i] != null) {
          const off = [0, -3, -7, -5][bar];
          voice(musicBus, { type: 'triangle', midi: this.lead[i] + off, t, dur: d * 1.8, vol: 0.09, cutoff: 5000, send: 0.45 });
        }
      }
    },
    // Pensando: tensión con pulso de bajo y reloj.
    think: {
      bpm: 112,
      bars: [45, 41, 38, 40], // A F D E
      play(s, t, d) {
        const bar = Math.floor(s / 16) % 4, i = s % 16, root = this.bars[bar];
        tickTock(t, i % 4 === 0);
        if (i % 8 === 0) kick(t, 0.5);
        if (i % 2 === 0) voice(musicBus, { type: 'sawtooth', midi: root - 12 + (i % 4 === 2 ? 12 : 0), t, dur: d * 0.9, vol: 0.13, cutoff: 500 + (s % 64) * 20, q: 8 });
        if (i === 0) [0, 3, 7].map((x) => root + 12 + x + (bar === 3 ? (x === 3 ? 1 : 0) : 0)).forEach((n) =>
          voice(musicBus, { type: 'sawtooth', midi: n, t, dur: d * 15, vol: 0.022, cutoff: 1400, attack: 0.4, release: 0.6, detune: 6, send: 0.5 }));
        if (i === 8 && bar % 2 === 1) voice(musicBus, { type: 'triangle', midi: root + 24 + 7, t, dur: d * 4, vol: 0.05, cutoff: 4000, send: 0.6 });
      }
    },
    // Votación: más intriga, misterio en pizzicato.
    vote: {
      bpm: 100,
      seq: [57, 60, 64, 60, 56, 59, 64, 59, 53, 57, 60, 57, 52, 56, 59, 62],
      play(s, t, d) {
        const i = s % 16;
        if (i % 2 === 0) voice(musicBus, { type: 'triangle', midi: this.seq[(s / 2) % 16], t, dur: d * 1.2, vol: 0.1, cutoff: 2500, send: 0.55 });
        if (i % 4 === 0) voice(musicBus, { type: 'sine', midi: this.seq[(Math.floor(s / 8) * 4) % 16] - 24, t, dur: d * 3.5, vol: 0.2 });
        if (i === 12) hat(t, 0.06);
        tickTock(t, i === 0);
      }
    },
    // Las estatuas: canción bailable propia (124 bpm, La menor, Am–F–C–G) con instrumentos reales
    // de FluidR3 (MIT). Estructura de 20 compases: groove, estribillo con flauta y parón con redoble.
    dance: {
      bpm: 124,
      chords: [[57, 60, 64], [57, 60, 65], [55, 60, 64], [55, 59, 62]],
      roots: [33, 29, 36, 31],
      hook: [
        [[0, 76, 3], [3, 76, 3], [6, 74, 2], [8, 72, 2], [10, 74, 2], [12, 76, 4]],
        [[0, 81, 3], [3, 79, 3], [6, 77, 2], [8, 76, 2], [10, 77, 2], [12, 81, 4]],
        [[0, 79, 3], [3, 79, 3], [6, 76, 2], [8, 72, 2], [10, 74, 2], [12, 76, 4]],
        [[0, 74, 3], [3, 74, 3], [6, 71, 2], [8, 67, 2], [10, 71, 2], [12, 74, 4]]
      ],
      play(s, t, d) {
        const bar = Math.floor(s / 16) % 20, i = s % 16, c = bar % 4, ch = this.chords[c], root = this.roots[c];
        const sec = bar < 8 ? 'A' : bar < 16 ? 'B' : 'C', B = danceBus || musicBus;
        const P = (inst, m, dur, v, r) => samp(B, inst, m, t, dur, v, r);
        // batería
        if (sec !== 'C' || bar === 19) { if (i % 4 === 0) drum(B, 'kick', t, 0.95); }
        if (sec === 'C' && bar < 19 && i === 0) drum(B, 'kick', t, 0.7);
        if (i % 4 === 2) drum(B, 'ohat', t, sec === 'A' ? 0.28 : 0.34, 0.12);
        drum(B, 'shaker', t, i % 2 ? 0.16 : 0.1);
        if (sec !== 'A' && (i === 4 || i === 12)) drum(B, 'clap', t, 0.55);
        if (sec === 'A' && bar >= 4 && (i === 4 || i === 12)) drum(B, 'snare', t, 0.35);
        if (sec === 'B' && (i === 4 || i === 12)) drum(B, 'tamb', t, 0.3);
        if ((bar === 8 || bar === 0) && i === 0) drum(B, 'crash', t, 0.4, 1.5);
        if (bar === 19 && i >= 8) drum(B, 'snare', t, 0.2 + (i - 8) * 0.06);
        if (bar === 7 && i >= 12) drum(B, 'snare', t, 0.3);
        // bajo saltarín (en el parón, solo notas largas)
        if (sec !== 'C') { const bp = { 0: 0, 3: 0, 6: 12, 8: 0, 11: 0, 14: 12 }; if (bp[i] != null) P('bass', root + bp[i], d * 1.6, 0.75, 0.08); }
        else if (i === 0) P('bass', root, d * 15, 0.6, 0.3);
        // piano de house: acordes a contratiempo
        const stab = sec === 'C' ? [0, 6, 10] : sec === 'A' ? [2, 6, 10, 14] : [2, 6, 7, 10, 14];
        if (stab.includes(i)) ch.forEach((m) => P('piano', m + 12, d * 1.3, sec === 'C' ? 0.32 : 0.26, 0.12));
        // cuerdas de fondo en el estribillo y el parón
        if (sec !== 'A' && i === 0) ch.forEach((m) => P('strings', m, d * 15.5, 0.12, 0.4));
        // gancho de flauta en el estribillo; en el parón, una octava abajo y suave
        if (sec !== 'A') this.hook[c].forEach((n) => { if (n[0] === i) P('flute', n[1] - (sec === 'C' ? 12 : 0), d * n[2] * 0.95, sec === 'C' ? 0.4 : 0.5, 0.1); });
        // guitarra rasgueada a semicorcheas en la segunda mitad de A
        if (sec === 'A' && bar >= 4 && i % 2 === 1) P('guitar', ch[(i >> 1) % 3], d * 0.6, 0.16, 0.05);
      }
    },
    // Las estatuas (versión rock): 140 bpm, Mi menor, Em–C–G–D. Guitarras distorsionadas sintetizadas,
    // batería y bajo con muestras reales. 18 compases: riff, estribillo con solista y parón con redoble.
    rock: {
      bpm: 140,
      roots: [40, 36, 43, 38], // E2 C2 G2 D2
      lead: [
        [[0, 71, 4], [4, 74, 2], [6, 76, 6], [12, 74, 2], [14, 71, 2]],
        [[0, 72, 4], [4, 71, 2], [6, 67, 6], [12, 69, 2], [14, 71, 2]],
        [[0, 74, 4], [4, 76, 2], [6, 79, 6], [12, 78, 2], [14, 76, 2]],
        [[0, 74, 6], [6, 78, 4], [10, 81, 6]]
      ],
      play(s, t, d) {
        const bar = Math.floor(s / 16) % 18, i = s % 16, c = bar % 4, root = this.roots[c];
        const sec = bar < 8 ? 'R' : bar < 16 ? 'C' : 'X', B = danceBus || musicBus;
        const pc = (r) => [r, r + 7, r + 12];
        // batería
        if (sec !== 'X') {
          if (i === 0 || i === 8 || (sec === 'C' && i === 10) || (sec === 'R' && i === 7)) drum(B, 'kick', t, 1);
          if (i === 4 || i === 12) drum(B, 'snare', t, 0.75);
          if (i % 2 === 0) drum(B, sec === 'C' ? 'ohat' : 'hat', t, sec === 'C' ? 0.22 : 0.3, 0.1);
          if (i === 0 && (bar === 0 || bar === 8 || bar === 12)) drum(B, 'crash', t, 0.55, 1.6);
        } else {
          if (bar === 16 && i === 0) drum(B, 'crash', t, 0.5, 1.6);
          if (bar === 16 && i % 4 === 0) drum(B, 'kick', t, 0.9);
          if (bar === 17) drum(B, i < 8 ? 'snare' : (i % 2 ? 'snare' : 'kick'), t, 0.35 + i * 0.035);
        }
        if (bar === 7 && i >= 12) drum(B, 'snare', t, 0.6);
        // guitarra rítmica: en el riff, corcheas con la mano apagada y acentos abiertos
        if (sec === 'R') {
          if (i === 0 || i === 6 || i === 10) dist(B, pc(root), t, d * (i === 10 ? 5.5 : 3.5), 0.07, false);
          else if (i % 2 === 0) dist(B, [root, root + 7], t, d * 0.9, 0.06, true);
        } else if (sec === 'C') {
          if (i === 0 || i === 8) dist(B, pc(root), t, d * 7.6, 0.07, false);
          if (i === 6 || i === 14) dist(B, [root, root + 7], t, d * 0.9, 0.05, true);
          this.lead[c].forEach((n) => { if (n[0] === i) dist(B, [n[1]], t, d * n[2] * 0.95, 0.05, false); });
        } else if (bar === 16 && i === 0) dist(B, pc(root), t, d * 15, 0.07, false);
        // bajo con muestra real, corcheas siguiendo la raíz
        if (sec !== 'X' && i % 2 === 0) samp(B, 'bass', root - 12 + (sec === 'C' && i === 14 ? 7 : 0), t, d * 1.6, 0.85, 0.05);
        if (sec === 'X' && bar === 16 && i === 0) samp(B, 'bass', root - 12, t, d * 15, 0.8, 0.3);
      }
    },
    // Marcador y final: celebración.
    party: {
      bpm: 126,
      bars: [[48, 52, 55], [53, 57, 60], [55, 59, 62], [53, 57, 60]], // C F G F
      play(s, t, d) {
        const bar = Math.floor(s / 16) % 4, i = s % 16, ch = this.bars[bar];
        if (i % 4 === 0) kick(t, 0.8);
        if (i === 4 || i === 12) snare(t, 0.25);
        hat(t, i % 2 ? 0.08 : 0.04);
        if (i % 2 === 0) voice(musicBus, { type: 'sawtooth', midi: ch[0] - 12 + (i % 4 ? 12 : 0), t, dur: d * 0.9, vol: 0.14, cutoff: 900, q: 5 });
        if (i === 0 || i === 3 || i === 6 || i === 10 || i === 12) ch.forEach((n) => voice(musicBus, { type: 'sawtooth', midi: n + 12, t, dur: d * 1.2, vol: 0.03, cutoff: 2600, detune: 7, send: 0.35 }));
      }
    }
  };

  let danceStep = 0, danceBus = null;
  function scheduler() {
    if (!track) return;
    const d = 60 / track.bpm / 4;
    while (nextTime < ctx.currentTime + 0.12) {
      try { track.play(step, nextTime, d); } catch (e) {}
      step++; nextTime += d;
    }
    if (track === TRACKS.dance || track === TRACKS.rock) danceStep = step;
  }

  function music(name) {
    if (!init()) return;
    const t = TRACKS[name] || null;
    if (t === track) return;
    // La canción de las estatuas se corta en seco y, al volver, sigue por donde iba.
    if (danceBus) { const b = danceBus; b.gain.setValueAtTime(0, ctx.currentTime); setTimeout(() => { try { b.disconnect(); } catch (e) {} }, 300); danceBus = null; }
    if (t === TRACKS.dance || t === TRACKS.rock) { danceBus = ctx.createGain(); danceBus.gain.value = 1; danceBus.connect(musicBus); }
    track = t; step = t === TRACKS.dance || t === TRACKS.rock ? danceStep : 0; nextTime = ctx.currentTime + 0.08;
    clearInterval(timer);
    if (track) timer = setInterval(scheduler, 25);
  }

  // ---------- Efectos ----------
  function sfx(name) {
    if (!ready()) return;
    const t = ctx.currentTime + 0.02, b = sfxBus;
    switch (name) {
      case 'join': // alguien entra
        [76, 83].forEach((m, k) => voice(b, { type: 'square', midi: m, t: t + k * 0.08, dur: 0.12, vol: 0.08, cutoff: 5000, send: 0.4 }));
        break;
      case 'select':
        voice(b, { type: 'triangle', midi: 88, t, dur: 0.06, vol: 0.08, cutoff: 6000 });
        break;
      case 'answer': // un concursante pulsa
        voice(b, { type: 'sine', midi: 84, t, dur: 0.09, vol: 0.12, glideFrom: 72 });
        break;
      case 'tick':
        voice(b, { type: 'square', midi: 93, t, dur: 0.05, vol: 0.07, cutoff: 5000 });
        break;
      case 'intro': { // sintonía de ronda: fanfarria
        noise(b, t, 1.0, 0.0001, 3000);
        for (let k = 0; k < 14; k++) snare(t + k * 0.045, 0.06 + k * 0.012);
        const hit = t + 0.66;
        kick(hit, 1); noise(b, hit, 1.4, 0.25, 6000);
        [[60, 64, 67], [65, 69, 72], [67, 71, 74], [72, 76, 79]].forEach((ch, k) =>
          ch.forEach((m) => brass(b, m, hit + k * 0.22, k === 3 ? 1.3 : 0.2, 0.11)));
        break;
      }
      case 'reveal': { // redoble y golpe
        for (let k = 0; k < 10; k++) noise(b, t + k * 0.04, 0.05, 0.05 + k * 0.015, 1800, 'bandpass');
        noise(b, t + 0.42, 0.6, 0.3, 5000);
        break;
      }
      case 'right': // acierto
        [72, 76, 79, 84].forEach((m, k) => voice(b, { type: 'square', midi: m, t: t + 0.42 + k * 0.07, dur: 0.3, vol: 0.07, cutoff: 4500, send: 0.5 }));
        [84, 88, 91].forEach((m) => voice(b, { type: 'triangle', midi: m, t: t + 0.72, dur: 0.7, vol: 0.06, cutoff: 7000, send: 0.6 }));
        break;
      case 'wrong': // nadie acierta
        voice(b, { type: 'sawtooth', midi: 46, t: t + 0.42, dur: 0.35, vol: 0.14, cutoff: 900 });
        voice(b, { type: 'sawtooth', midi: 43, t: t + 0.8, dur: 0.6, vol: 0.14, cutoff: 700 });
        break;
      case 'buzzer': // pulsador de concurso
        voice(b, { type: 'sawtooth', midi: 40, t, dur: 0.45, vol: 0.2, cutoff: 1400, q: 3 });
        voice(b, { type: 'square', midi: 47, t, dur: 0.45, vol: 0.08, cutoff: 1800 });
        break;
      case 'open': // se abre el pulsador
        voice(b, { type: 'triangle', midi: 84, t, dur: 0.12, vol: 0.12, cutoff: 7000 });
        voice(b, { type: 'triangle', midi: 91, t: t + 0.09, dur: 0.2, vol: 0.12, cutoff: 7000, send: 0.4 });
        break;
      case 'freeze': { // la música se corta de golpe
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = 'sawtooth'; o.frequency.setValueAtTime(600, t); o.frequency.exponentialRampToValueAtTime(60, t + 0.35);
        g.gain.setValueAtTime(0.18, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
        o.connect(g).connect(b); o.start(t); o.stop(t + 0.45);
        noise(b, t, 0.3, 0.2, 3000);
        break;
      }
      case 'quake':
        for (let k = 0; k < 6; k++) noise(b, t + k * 0.05, 0.12, 0.25, 200, 'lowpass');
        voice(b, { type: 'sine', midi: 31, t, dur: 0.5, vol: 0.4 });
        break;
      case 'timeup':
        [0, 0.15].forEach((d) => voice(b, { type: 'square', midi: 69, t: t + d, dur: 0.12, vol: 0.1, cutoff: 3000 }));
        break;
      case 'drumroll': { // redoble que crece durante 1,5 s
        for (let k = 0; k < 34; k++) noise(b, t + k * 0.045, 0.07, 0.05 + k * 0.007, 1500, 'bandpass');
        break;
      }
      case 'podium3': case 'podium2': { // golpe de platillo y acorde al subir cada escalón
        const up = name === 'podium2' ? 5 : 0;
        kick(t, 0.9); noise(b, t, 1.2, 0.22, 6000);
        [60, 64, 67, 72].forEach((m) => brass(b, m + up, t, 0.9, 0.08));
        break;
      }
      case 'cheer': { // público: ruido filtrado con aplausos
        noise(b, t, 3.5, 0.09, 1200, 'bandpass');
        for (let k = 0; k < 60; k++) noise(b, t + Math.random() * 3.2, 0.03, 0.05 + Math.random() * 0.05, 2500 + Math.random() * 2500, 'bandpass');
        break;
      }
      case 'fireworks': { // silbido que sube y estalla
        for (let k = 0; k < 3; k++) {
          const s = t + k * 0.35;
          voice(b, { type: 'sine', midi: 84, t: s, dur: 0.5, vol: 0.03, glideFrom: 70 });
          noise(b, s + 0.5, 0.9, 0.2, 900, 'lowpass'); kick(s + 0.5, 0.5);
        }
        break;
      }
      case 'win': { // fanfarria final
        const seq = [[67, 0, 0.18], [67, 0.2, 0.18], [67, 0.4, 0.18], [72, 0.6, 0.9], [71, 1.55, 0.18], [72, 1.75, 1.5]];
        seq.forEach(([m, d, l]) => { brass(b, m, t + d, l, 0.12); brass(b, m - 12, t + d, l, 0.08); });
        kick(t + 0.6); kick(t + 1.75); noise(b, t + 1.75, 2, 0.25, 6000);
        break;
      }
    }
  }


  // ---------- Karaoke: bases con instrumentos reales ----------
  // Muestras de FluidR3 GM (Frank Wen, licencia MIT) en sounds/. Cada instrumento tiene
  // una muestra cada tres semitonos; el resto de notas se obtiene ajustando la velocidad.
  const INST = {
    piano: [2, 6], guitar: [2, 5], bass: [1, 3], strings: [3, 5], flute: [4, 6], accordion: [3, 5]
  };
  const NAMES = { 0: 'C', 3: 'Eb', 6: 'Gb', 9: 'A' };
  const DRUMS = ['kick', 'snare', 'stick', 'hat', 'ohat', 'crash', 'tamb', 'shaker', 'cast', 'clap'];
  const bufs = {}; let loading = null;
  function preload() {
    if (!init()) return Promise.resolve();
    if (loading) return loading;
    const jobs = [];
    const get = (url, put) => jobs.push(fetch(url).then((r) => r.arrayBuffer()).then((ab) => new Promise((ok, ko) => ctx.decodeAudioData(ab, ok, ko))).then(put).catch(() => {}));
    for (const k in INST) {
      bufs[k] = {};
      for (let o = INST[k][0]; o <= INST[k][1]; o++) for (const pc in NAMES) {
        const m = 12 * (o + 1) + Number(pc);
        get('sounds/' + k + '/' + NAMES[pc] + o + '.mp3', (b) => { bufs[k][m] = b; });
      }
    }
    bufs.drums = {};
    DRUMS.forEach((d) => get('sounds/drums/' + d + '.mp3', (b) => { bufs.drums[d] = b; }));
    loading = Promise.all(jobs);
    return loading;
  }
  function samp(bus, inst, m, t, dur, vol, rel) {
    const set = bufs[inst];
    let best = null;
    if (set) for (const k in set) if (best == null || Math.abs(k - m) < Math.abs(best - m)) best = Number(k);
    if (best == null) return voice(bus, { type: 'triangle', midi: m, t, dur, vol: vol * 0.6, cutoff: 3000 });
    rel = rel == null ? 0.25 : rel;
    const src = ctx.createBufferSource(), g = ctx.createGain();
    src.buffer = set[best]; src.playbackRate.value = Math.pow(2, (m - best) / 12);
    g.gain.setValueAtTime(vol, t);
    g.gain.setValueAtTime(vol, t + Math.max(0.02, dur));
    g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(0.02, dur) + rel);
    src.connect(g).connect(bus); src.start(t); src.stop(t + dur + rel + 0.05);
  }
  function drum(bus, name, t, vol, len) {
    const b = bufs.drums && bufs.drums[name];
    if (!b) { if (name === 'kick') kick(t, vol); else noise(bus, t, 0.06, vol * 0.3, name === 'snare' ? 1500 : 7000, name === 'snare' ? 'bandpass' : 'highpass'); return; }
    const src = ctx.createBufferSource(), g = ctx.createGain();
    src.buffer = b; g.gain.value = vol;
    if (len) { g.gain.setValueAtTime(vol, t + len); g.gain.exponentialRampToValueAtTime(0.0001, t + len + 0.3); }
    src.connect(g).connect(bus); src.start(t); if (len) src.stop(t + len + 0.35);
  }

  // Estilo de arreglo por canción (si no se indica, según el compás).
  function styleOf(song) { return song.st || (song.bar === 3 ? 'vals' : song.bar === 2 ? 'marcha' : 'pop'); }
  // Acordes: posición cerrada entre Sol3 y Fa#4; bajo entre Mi1 y Re#2.
  const voicing = (ch) => ch.iv.map((x) => 55 + ((ch.root + x - 7 + 24) % 12)).sort((a, b) => a - b);
  const bassOf = (pc) => 28 + ((pc - 4 + 12) % 12);

  let karaBus = null;
  function karaokeStop() {
    if (karaBus) { const b = karaBus; try { b.gain.setTargetAtTime(0, ctx.currentTime, 0.08); } catch (e) {} setTimeout(() => { try { b.disconnect(); } catch (e) {} }, 400); karaBus = null; }
  }
  function karaoke(song, startPerf, opts) {
    if (!init()) return;
    karaokeStop();
    opts = opts || {};
    const bus = ctx.createGain(); bus.gain.value = 1.1; bus.connect(master);
    karaBus = bus;
    const rev = ctx.createGain(); rev.gain.value = 0.25; rev.connect(delay);
    const spb = song.spb, st = styleOf(song), B = song.bar;
    const t0 = ctx.currentTime + Math.max(0.05, (startPerf - performance.now()) / 1000);
    const ci = song.countIn, ts = t0 + ci * spb;
    // Cuenta con baquetas y nota de entrada.
    for (let k = 0; k < ci; k++) drum(bus, 'stick', t0 + k * spb, k % B === 0 ? 0.9 : 0.6, 0.15);
    if (song.notes[0]) samp(bus, 'piano', song.notes[0].m, t0 + (ci - 2) * spb, spb * 1.5, 0.35, 0.5);

    const P = (inst, m, t, d, v, r) => samp(bus, inst, m, t, d, v, r);
    const chordAt = (inst, notes, t, d, v, spread) => notes.forEach((m, i) => P(inst, m, t + (spread || 0) * i, d, v));
    song.chords.forEach((ch, bar) => {
      const tb = ts + bar * B * spb, at = (beat) => tb + beat * spb;
      const vc = voicing(ch), bs = bassOf(ch.root), fifth = bs + 7 > 40 ? bs - 5 : bs + 7;
      if (st === 'pop') {
        for (let k = 0; k < 4; k++) { drum(bus, k % 2 ? 'snare' : 'kick', at(k), k % 2 ? 0.45 : 0.8); drum(bus, 'hat', at(k), 0.22, 0.1); drum(bus, 'hat', at(k + 0.5), 0.14, 0.1); }
        if (song.id === 'jingle') for (let k = 0; k < 8; k++) drum(bus, 'shaker', at(k / 2), 0.35);
        P('bass', bs, at(0), spb * 1.4, 0.75); P('bass', bs, at(1.5), spb * 0.45, 0.55); P('bass', fifth, at(2), spb * 1.4, 0.7); P('bass', bs + 12, at(3.5), spb * 0.45, 0.5);
        chordAt('piano', vc, at(0), spb * 1.4, 0.22); chordAt('piano', vc, at(1.5), spb * 0.4, 0.14); chordAt('piano', vc, at(2), spb * 1.4, 0.2); chordAt('piano', vc, at(3.5), spb * 0.4, 0.14);
        chordAt('strings', vc.map((m) => m + 12), at(0), spb * 4, 0.06, 0);
      } else if (st === 'balada') {
        const arp = [vc[0] - 12, vc[1], vc[2], vc[0] + 12, vc[2], vc[1]];
        const n = B === 3 ? 6 : 8;
        for (let k = 0; k < n; k++) P('piano', arp[k % arp.length], at(k / 2), spb * 1.2, 0.2, 0.6);
        P('bass', bs, at(0), spb * B * 0.95, 0.6, 0.4);
        chordAt('strings', vc, at(0), spb * B, 0.1);
        if (B === 4) { drum(bus, 'stick', at(1), 0.25, 0.15); drum(bus, 'stick', at(3), 0.25, 0.15); }
      } else if (st === 'vals') {
        P('bass', bs, at(0), spb * 0.9, 0.75);
        chordAt('piano', vc, at(1), spb * 0.6, 0.18); chordAt('piano', vc, at(2), spb * 0.6, 0.16);
        chordAt('strings', vc.map((m) => m + 12), at(0), spb * 3, 0.07);
        drum(bus, 'shaker', at(1), 0.2); drum(bus, 'shaker', at(2), 0.2);
      } else if (st === 'marcha') {
        for (let k = 0; k < B; k++) {
          P('bass', k % 2 ? fifth : bs, at(k), spb * 0.8, 0.75);
          chordAt('piano', vc, at(k + 0.5), spb * 0.35, 0.18);
          drum(bus, k % 2 ? 'snare' : 'kick', at(k), k % 2 ? 0.3 : 0.6);
          drum(bus, 'hat', at(k + 0.5), 0.18, 0.1);
        }
        chordAt('accordion', vc, at(0), spb * B * 0.95, 0.06);
      } else if (st === 'habanera') {
        // Ritmo de habanera: corchea con puntillo, semicorchea y dos corcheas.
        for (let k = 0; k < B; k += 2) {
          [[0, bs, 0.7], [0.75, bs, 0.5], [1, fifth, 0.65], [1.5, bs + 12, 0.5]].forEach(([o, m, v]) => { P('bass', m, at(k + o), spb * 0.45, v); drum(bus, 'cast', at(k + o), 0.5); });
          chordAt('guitar', vc, at(k + 1), spb * 0.5, 0.2, 0.012); chordAt('guitar', vc, at(k + 1.5), spb * 0.5, 0.16, 0.012);
        }
        chordAt('strings', vc, at(0), spb * B, 0.08);
      } else if (st === 'villancico') {
        for (let k = 0; k < B; k++) {
          P('bass', k === 0 ? bs : fifth, at(k), spb * 0.8, k === 0 ? 0.75 : 0.45);
          chordAt('guitar', vc, at(k), spb * 0.45, 0.22, 0.015);
          chordAt('guitar', vc.slice().reverse(), at(k + 0.5), spb * 0.4, 0.15, 0.01);
          drum(bus, 'tamb', at(k + 0.5), 0.35);
          if (k === 0) drum(bus, 'kick', at(k), 0.4);
        }
      } else if (st === 'tarantela') {
        // 6/8 contado en corcheas: bajo en 1 y 4, guitarra en las demás, pandereta continua.
        for (let k = 0; k < B; k++) {
          if (k % 3 === 0) { P('bass', k ? fifth : bs, at(k), spb * 1.6, 0.75); drum(bus, 'kick', at(k), k ? 0.35 : 0.55); }
          else chordAt('guitar', vc, at(k), spb * 0.8, k % 3 === 1 ? 0.2 : 0.16, 0.01);
          drum(bus, 'tamb', at(k), k % 3 === 0 ? 0.4 : 0.22);
        }
        chordAt('accordion', vc, at(0), spb * B * 0.95, 0.06);
      } else if (st === 'napolitana') {
        const arp = [vc[0], vc[1], vc[2], vc[1]];
        for (let k = 0; k < B * 2; k++) P('guitar', arp[k % 4] + (k % 4 === 2 ? 12 : 0), at(k / 2), spb * 0.6, 0.2);
        P('bass', bs, at(0), spb * B * 0.6, 0.65); if (B === 4) P('bass', fifth, at(2), spb * 1.5, 0.55);
        chordAt('accordion', vc, at(0), spb * B * 0.95, 0.07);
        chordAt('strings', vc.map((m) => m + 12), at(0), spb * B, 0.05);
      }
      if (bar === 0) drum(bus, 'crash', at(0), 0.25, 2);
    });
    // Final: acorde de tónica con platillo.
    const tEnd = ts + song.beats * spb, fin = song.ch ? song.chords[song.chords.length - 1] : song.chords[0], fv = voicing(fin);
    chordAt('piano', fv.concat(fv[0] + 12), tEnd, 1.8, 0.28); P('bass', bassOf(fin.root), tEnd, 1.8, 0.8, 0.6);
    chordAt('strings', fv.map((m) => m + 12), tEnd, 1.8, 0.1); drum(bus, 'crash', tEnd, 0.4, 2.5); drum(bus, 'kick', tEnd, 0.8);
    // Melodía guía (modo ensayo): flauta.
    if (opts.guide) song.notes.forEach((n) => P('flute', n.m + (n.m < 60 ? 12 : 0), ts + n.t, Math.max(0.08, n.d * 0.9), 0.5, 0.15));
  }

  // ---------- Retos de voz: melodía de referencia, nota y claqueta ----------
  // Usan su propio canal (el mismo que el karaoke) para poder cortarlos de golpe.
  function cueBus() {
    karaokeStop();
    const bus = ctx.createGain(); bus.gain.value = 1.1; bus.connect(master); karaBus = bus;
    return bus;
  }
  const atPerf = (p) => ctx.currentTime + Math.max(0.05, (p - performance.now()) / 1000);
  // Las muestras de instrumentos están grabadas muy bajas (pico 0,1; la batería, 0,9). En la música van
  // de fondo, pero aquí la nota ES el reto: se suben para que se oigan tanto como la sintonía.
  const CUE_GAIN = 9;
  function cueNote(bus, inst, m, t, dur, vol, rel) {
    const loaded = bufs[inst] && Object.keys(bufs[inst]).length > 0; // sin muestras suena el sintetizador, que ya va alto
    samp(bus, inst, m, t, dur, loaded ? vol * CUE_GAIN : vol, rel);
  }
  function melody(notes, startPerf, spb) {
    if (!ready()) return;
    const bus = cueBus(), t0 = atPerf(startPerf);
    notes.forEach((m, i) => { cueNote(bus, 'piano', m, t0 + i * spb, spb * 0.9, 0.55, 0.25); cueNote(bus, 'flute', m + 12, t0 + i * spb, spb * 0.85, 0.3, 0.15); });
  }
  function clicks(n, startPerf, spb) {
    if (!ready()) return;
    const bus = cueBus(), t0 = atPerf(startPerf);
    for (let k = 0; k < n; k++) drum(bus, 'stick', t0 + k * spb, k === 0 ? 0.9 : 0.6, 0.15);
  }
  function tone(m, startPerf, dur) {
    if (!ready()) return;
    const bus = cueBus(), t0 = atPerf(startPerf);
    cueNote(bus, 'piano', m, t0, dur, 0.5, 0.4); cueNote(bus, 'flute', m + 12, t0 + 0.05, dur - 0.1, 0.3, 0.3); cueNote(bus, 'strings', m, t0, dur, 0.3, 0.4);
  }

  function setMusicOn(v) {
    musicOn = v;
    try { localStorage.setItem('qls-music', v ? 'on' : 'off'); } catch (e) {}
    if (musicBus) musicBus.gain.setTargetAtTime(v ? 0.55 : 0, ctx.currentTime, 0.1);
  }

  // Volumen real que sale (pico de los últimos 46 ms). Solo lo usa el registro de diagnóstico.
  function peak() {
    if (!ctx || ctx.state !== 'running') return 0;
    if (!meter) { meter = ctx.createAnalyser(); meter.fftSize = 2048; meterBuf = new Float32Array(2048); out.connect(meter); }
    meter.getFloatTimeDomainData(meterBuf);
    let p = 0; for (let i = 0; i < meterBuf.length; i++) p = Math.max(p, Math.abs(meterBuf[i]));
    return p;
  }
  // Cuántas muestras de piano han cargado (0 = suena el sintetizador de reserva).
  const samples = () => Object.keys(bufs.piano || {}).length;

  window.QLSAudio = {
    peak, samples,
    init, music, sfx, setMusicOn, karaoke, karaokeStop, preload, melody, clicks, tone,
    set onstate(f) { onState = f; },
    get musicOn() { return musicOn; },
    get state() { return ctx ? ctx.state : 'sin audio'; },
    get unlocked() { return !!ctx && ctx.state === 'running'; }
  };
})();
