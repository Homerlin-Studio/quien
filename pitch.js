// Detección de tono y puntuación del karaoke. Se ejecuta en el móvil del cantante:
// el audio nunca sale del teléfono, solo la nota detectada y la puntuación final.
(function () {
  // YIN simplificado: devuelve la frecuencia fundamental en Hz o null.
  // th: umbral de claridad (más alto = acepta voces con más aire o ruido de sala).
  function yin(buf, sr, fmin, fmax, th) {
    fmin = fmin || 75; fmax = fmax || 1000; th = th || 0.15;
    const minLag = Math.floor(sr / fmax), maxLag = Math.min(Math.floor(sr / fmin), buf.length >> 1);
    const W = buf.length - maxLag;
    const d = new Float32Array(maxLag + 1);
    for (let tau = 1; tau <= maxLag; tau++) {
      let s = 0;
      for (let i = 0; i < W; i++) { const x = buf[i] - buf[i + tau]; s += x * x; }
      d[tau] = s;
    }
    // Diferencia normalizada acumulada.
    let run = 0, tau = -1;
    const c = new Float32Array(maxLag + 1); c[0] = 1;
    for (let t = 1; t <= maxLag; t++) { run += d[t]; c[t] = run ? d[t] * t / run : 1; }
    for (let t = minLag; t <= maxLag; t++) {
      if (c[t] < th) { while (t + 1 <= maxLag && c[t + 1] < c[t]) t++; tau = t; break; }
    }
    if (tau < 0) return null;
    // Interpolación parabólica para afinar.
    const a = c[tau - 1] || c[tau], b = c[tau], z = c[tau + 1] || c[tau];
    const den = a + z - 2 * b;
    const t = den ? tau + (a - z) / (2 * den) : tau;
    return sr / t;
  }
  function rms(buf) { let s = 0; for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i]; return Math.sqrt(s / buf.length); }
  const toMidi = (f) => 69 + 12 * Math.log2(f / 440);
  // Distancia en semitonos sin tener en cuenta la octava (niños y adultos cantan en octavas distintas).
  function fold(a, b) { const d = Math.abs(a - b) % 12; return Math.min(d, 12 - d); }

  // Puntuación: cada fotograma con nota de referencia suma 1 si la voz está a 0,7 semitonos o menos,
  // medio si está a 1,3. Se admite un margen de 0,25 s de adelanto o retraso.
  function Scorer(song) {
    this.song = song; this.hit = 0; this.count = 0; this.floor = []; this.live = [];
  }
  Scorer.prototype.gate = function () {
    if (!this.floor.length) return 0.012;
    // Ruido de la sala medido durante la cuenta atrás (percentil 25, por si alguien habla).
    const f = this.floor.slice().sort((a, b) => a - b)[Math.floor(this.floor.length / 4)];
    return Math.min(0.04, Math.max(0.012, f * 2.5));
  };
  // s: segundos desde el inicio de la canción; f: Hz o null; level: RMS. Devuelve la nota cantada (midi) o null.
  Scorer.prototype.push = function (s, f, level) {
    if (s < 0) { this.floor.push(level); return null; }
    if (s > this.song.dur + 0.3) return null;
    const m = f && level > this.gate() ? toMidi(f) : null;
    const targets = this.song.notes.filter((n) => n.t < s + 0.25 && n.t + n.d > s - 0.25);
    if (!targets.length) return m;
    this.count++;
    let v = 0;
    if (m != null) {
      const d = Math.min(...targets.map((n) => fold(m, n.m)));
      v = d <= 0.7 ? 1 : d <= 1.3 ? 0.5 : 0;
    }
    this.hit += v;
    this.live.push(v); if (this.live.length > 40) this.live.shift();
    return m;
  };
  Scorer.prototype.pct = function () { return this.count ? this.hit / this.count : 0; };
  // Por debajo del 25 % no puntúa (una nota fija al azar acierta a veces); desde el 80 %, puntuación máxima.
  Scorer.prototype.score = function () { return Math.round(300 * Math.max(0, Math.min(1, (this.pct() - 0.25) / 0.55))); };

  window.QLSPitch = { yin, rms, toMidi, fold, Scorer };
})();
