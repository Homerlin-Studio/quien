// Pantalla de la tele: lleva la partida (cinco rondas) y la muestra a 1920x1080.
(function () {
  const { LEVELS, LEVEL_ORDER, LETTERS, ROUNDS, OPT_COLORS, SHORT_CAT, esc } = QLS;
  const A = window.QLSAudio;
  const stage = document.getElementById('screen');
  const frame = document.getElementById('stage');
  const short = (c) => SHORT_CAT[c] || c;
  let lastPh = null, lastKey = '';

  // ---------- Sala ----------
  const ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  function newCode() { let s = ''; for (let i = 0; i < 4; i++) s += ABC[Math.floor(Math.random() * ABC.length)]; return s; }
  let code = null;
  try { code = sessionStorage.getItem('qls-room'); } catch (e) {}
  if (!code) code = newCode();

  const G = {
    // out: eliminados de esta partida · left: cuándo se fue cada uno · back: quienes pueden volver aunque
    // no estuvieran conectados justo al empezar.
    out: new Map(), left: new Map(), back: new Set(),
    phase: 'lobby', players: [], round: 0, qIndex: 0, cur: null,
    paused: false, phaseEnd: 0, phaseDur: 0, pauseLeft: 0, onEnd: null, netError: false, ready: false,
    duel: null, board: null, ladder: null, ladderStart: null, champion: null, anyRight: false, swapInfo: null,
    kara: null, karaOn: true, ensayo: /[?&]ensayo=1/.test(location.search)
  };
  try { G.karaOn = localStorage.getItem('qls-kara') !== 'off'; } catch (e) {}
  // Explicación visual de cada reto al empezarlo (se activa o desactiva en la sala).
  G.howOn = true;
  try { G.howOn = localStorage.getItem('qls-how') !== 'off'; } catch (e) {}
  // Modo pruebas (?reto=N, desde pruebas.html): la partida es solo ese reto y al acabar vuelve a la sala.
  G.test = (() => { const n = +new URLSearchParams(location.search).get('reto'); return ROUNDS[n] ? n : 0; })();

  // ---------- Configurador del concurso ----------
  // G.plan es la lista de retos de la sala, en orden, cada uno dentro o fuera. Por defecto, todos dentro.
  // La partida sigue exactamente esa lista; los retos que piden más concursantes de los que hay se saltan solos.
  G.plan = loadPlan(); G.cfg = false;
  function loadPlan() {
    const def = QLS.DEFAULT_PLAN;
    let p = null;
    try { p = JSON.parse(localStorage.getItem('qls-plan') || 'null'); } catch (e) {}
    if (!Array.isArray(p)) {
      // Quien tenía «Pruebas físicas y de voz: no» las encuentra fuera (Tararéalo no usa micrófono: va dentro).
      p = def.map((n) => ({ n, on: G.karaOn || ROUNDS[n].kind === 'q' || n === 10 }));
    }
    const seen = new Set();
    p = p.filter((x) => x && def.includes(+x.n) && !seen.has(+x.n) && seen.add(+x.n)).map((x) => ({ n: +x.n, on: !!x.on }));
    // Retos nuevos: entran en su sitio del orden original (delante del siguiente que ya estaba), no al final.
    def.forEach((n, k) => {
      if (seen.has(n)) return;
      const nx = def.slice(k + 1).find((x) => seen.has(x)), at = nx == null ? -1 : p.findIndex((x) => x.n === nx);
      if (at < 0) p.push({ n, on: true }); else p.splice(at, 0, { n, on: true });
      seen.add(n);
    });
    return p;
  }
  function savePlan() { try { localStorage.setItem('qls-plan', JSON.stringify(G.plan)); } catch (e) {} }
  // Retos que se jugarán con n concursantes.
  const planFor = (n) => G.plan.filter((x) => x.on && ROUNDS[x.n].min <= Math.max(1, n)).map((x) => x.n);
  // Orden de la partida en curso (se fija al empezar). Fuera de partida, el de la sala con los que hay.
  const order = () => G.test ? [G.test] : G.order || planFor(online().length);
  const after = (r) => { const o = order(), i = o.indexOf(r); return i < 0 ? undefined : o[i + 1]; };
  const roundNo = () => Math.max(1, order().indexOf(G.round) + 1);

  // ---------- Canciones ----------
  function songPrefs() { try { return JSON.parse(localStorage.getItem('qls-songs') || '{}'); } catch (e) { return {}; } }
  function songOn(s) { const p = songPrefs(); return p[s.id] != null ? p[s.id] : !s.rev; }
  function toggleSong(id) {
    const p = songPrefs(), s = QLS_SONGS.list.find((x) => x.id === id); if (!s) return;
    p[id] = !songOn(s);
    try { localStorage.setItem('qls-songs', JSON.stringify(p)); } catch (e) {}
  }
  function pickSong(used) {
    const on = QLS_SONGS.list.filter(songOn);
    const pool = on.length ? on : QLS_SONGS.list.filter((x) => !x.rev);
    let h = [];
    try { h = JSON.parse(localStorage.getItem('qls-sung') || '[]'); } catch (e) {}
    let cand = pool.filter((x) => !used.includes(x.id) && !h.includes(x.id));
    if (!cand.length) { h = []; cand = pool.filter((x) => !used.includes(x.id)); }
    if (!cand.length) cand = pool;
    const s = cand[Math.floor(Math.random() * cand.length)];
    h.push(s.id); if (h.length >= pool.length) h = [s.id];
    try { localStorage.setItem('qls-sung', JSON.stringify(h)); } catch (e) {}
    return s.id;
  }

  let room;
  function openRoom() {
    try { sessionStorage.setItem('qls-room', code); } catch (e) {}
    room = QLSNet.createRoom(code, {
      onReady() { G.ready = true; G.netError = false; render(); announceRoom(); },
      onError(kind) {
        if (kind === 'taken') { room.close(); code = newCode(); openRoom(); render(); }
        else { G.netError = true; render(); }
      },
      onMessage, onLeave, onCall: risaCall, knows: (cid) => !!byCid(cid)
    });
  }
  // Avisa al servidor de que esta sala está abierta: solo así da el servidor puente a los móviles que lo necesiten.
  let announceT = null;
  function announceRoom() {
    clearTimeout(announceT);
    const t = window.QLSGate && QLSGate.token ? QLSGate.token() : null;
    if (QLSNet.LOCAL || !t || !window.TVS || !TVS.on) return;
    const next = (ms) => { clearTimeout(announceT); announceT = setTimeout(announceRoom, ms); };
    TVS.rpc('tv_room_open', { p_token: t, p_code: code }).then(() => next(30 * 60000), () => next(5 * 60000));
  }
  function joinUrl() {
    const base = location.origin + location.pathname.replace(/index\.html$/, '');
    return base + '?s=' + code + (QLSNet.LOCAL ? '&local=1' : '');
  }

  // ---------- Banco de preguntas ----------
  const ALL_CATS = Array.from(new Set(QLS_QUESTIONS.map((q) => q.c)));
  const deck = {
    used: new Set(),
    history() { try { return JSON.parse(localStorage.getItem('qls-used') || '[]'); } catch (e) { return []; } },
    remember(id) {
      let h = this.history(); if (!h.includes(id)) h.push(id);
      if (h.length >= QLS_QUESTIONS.length) h = [id];
      try { localStorage.setItem('qls-used', JSON.stringify(h)); } catch (e) {}
    },
    available(cat) { return QLS_QUESTIONS.filter((q) => !this.used.has(q.id) && (!cat || q.c === cat)); },
    take(cat) {
      let pool = this.available(cat);
      if (!pool.length) pool = QLS_QUESTIONS.filter((q) => !cat || q.c === cat);
      const h = this.history();
      const fresh = pool.filter((q) => !h.includes(q.id));
      const from = fresh.length ? fresh : pool;
      const q = from[Math.floor(Math.random() * from.length)];
      this.used.add(q.id); this.remember(q.id);
      return q;
    },
    catsWith(n) {
      const c = {}; this.available().forEach((q) => { c[q.c] = (c[q.c] || 0) + 1; });
      return Object.keys(c).filter((k) => c[k] >= n);
    }
  };
  function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

  // ---------- Jugadores ----------
  const byCid = (cid) => G.players.find((p) => p.cid === cid);
  // Los eliminados por el anfitrión salen de G.players, pero la pantalla en curso aún puede nombrarlos.
  const byId = (id) => G.players.find((p) => p.id === id) || G.out.get(id);
  const online = () => G.players.filter((p) => p.online);
  const soloTest = () => G.test && online().filter((p) => !p.bot).length < 2;
  const host = () => { const h = G.hostId && byId(G.hostId); return h && h.online ? h : online()[0] || null; };
  const PIC_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
  const okPic = (x) => typeof x === 'string' && x.length < 60000 && PIC_RE.test(x) ? x : null;
  // Avatar: el selfie del jugador o, si no tiene, su inicial sobre su color.
  const avatar = (p, cls) => { const pic = (byId(p.id) || p).pic; return '<span class="ava' + (cls ? ' ' + cls : '') + '" style="--pc:' + p.color + '">' + (pic ? '<img src="' + pic + '" alt="">' : esc((p.name || '?').slice(0, 1).toUpperCase())) + '</span>'; };
  const mini = (p) => p && { id: p.id, name: p.name, color: p.color };

  // ---------- Registro de diagnóstico (solo cuentas de pruebas, settings.diag_emails) ----------
  // La tele junta lo que pasa en la partida y lo que cuentan los móviles (modelo, navegador, permisos,
  // errores) y lo sube cada 10 s. Para el resto de cuentas no se guarda ni se envía nada.
  const DIAG = { on: false, buf: [], busy: false, peak: 0, since: Date.now() };
  function diag(device, kind, detail) {
    if (DIAG.off) return;
    DIAG.buf.push({ game: code, device: String(device || '').slice(0, 120), kind, detail: detail == null ? null : detail, at: Date.now() });
    if (DIAG.buf.length > 600) DIAG.buf.shift();
  }
  function diagFlush() {
    if (!DIAG.on || DIAG.busy || !DIAG.buf.length) return;
    const batch = DIAG.buf.splice(0, 300); DIAG.busy = true;
    TVS.rpc('tv_diag_log', { p_token: QLSGate.token(), p_events: batch })
      .catch(() => { DIAG.buf = batch.concat(DIAG.buf).slice(-600); })
      .then(() => { DIAG.busy = false; });
  }
  (function () {
    const t = window.QLSGate && QLSGate.token ? QLSGate.token() : null;
    if (!t || !window.TVS || !TVS.on) { DIAG.off = true; return; }
    diag('tele', 'inicio', { ua: navigator.userAgent, url: location.href.replace(/[?#].*$/, ''), secure: window.isSecureContext, size: innerWidth + 'x' + innerHeight, body: document.body.clientWidth + 'x' + document.body.clientHeight, dpr: window.devicePixelRatio });
    TVS.rpc('tv_diag_enabled', { p_token: t }).then((ok) => { if (ok === true) { DIAG.on = true; setInterval(() => { DIAG.peak = Math.max(DIAG.peak, A.peak()); }, 40); diagFlush(); } else { DIAG.off = true; DIAG.buf = []; } }).catch(() => {});
    setInterval(diagFlush, 10000);
    addEventListener('pagehide', diagFlush);
    addEventListener('error', (e) => diag('tele', 'error', { msg: String(e.message).slice(0, 300), at: (e.filename || '').split('/').pop() + ':' + e.lineno }));
  })();
  // Al cambiar de fase: cómo ha ido la que acaba (duración y volumen real que ha salido por la tele) y cuál empieza.
  function diagPhase(phase) {
    if (DIAG.off) return;
    const d = { phase, round: G.round, ronda: roundNo() + ' de ' + order().length, online: online().length,
      prev: G.phase, ms: Date.now() - DIAG.since, pico: Math.round(DIAG.peak * 1000) / 1000, audio: A.state, musica: A.musicOn, muestras: A.samples() };
    if (phase === 'scores' || phase === 'final') d.puntos = ranking().map((p) => p.name + ': ' + p.score);
    DIAG.peak = 0; DIAG.since = Date.now();
    diag('tele', 'fase', d);
  }
  const pdev = (p) => (p ? p.name : '?') + (p && p.dev ? ' · ' + p.dev : '');

  function onMessage(cid, m) {
    if (!m || typeof m !== 'object') return;
    if (m.t === 'diag') { const p = byCid(cid); if (p && m.dev) p.dev = String(m.dev).slice(0, 60); diag(p ? pdev(p) : 'móvil ' + cid, String(m.kind || '?').slice(0, 40), m.detail || null); return; }
    if (m.t === 'join') {
      const name = String(m.name || '').trim().slice(0, 14) || 'Jugador';
      const level = LEVELS[m.level] ? m.level : 'm';
      const color = QLS.COLORS.includes(m.color) ? m.color : QLS.COLORS[0];
      let p = G.players.find((x) => x.id === m.id);
      if (p) {
        Object.assign(p, { cid, online: true, name, color });
        if ('pic' in m) p.pic = okPic(m.pic);
        if (G.phase === 'lobby') p.level = level;
      } else {
        // Con el concurso empezado no entra nadie nuevo; quien ya jugaba vuelve por la rama de arriba.
        if (G.phase !== 'lobby' && !G.back.has(m.id)) { room.send(cid, { t: G.out.has(m.id) ? 'kicked' : 'closed' }); return; }
        // En la sala, quien ya se fue no ocupa sitio.
        if (G.phase === 'lobby' && G.players.length >= QLS.MAX_PLAYERS) G.players = G.players.filter((x) => x.online);
        if (G.players.length >= QLS.MAX_PLAYERS) { room.send(cid, { t: 'full' }); return; }
        p = { id: String(m.id || cid).slice(0, 40), cid, name, color, level, pic: okPic(m.pic), score: 0, online: true, answer: null, answerAt: 0, vote: null, last: null };
        G.players.push(p);
        if (G.ladder && G.ladder[p.id] == null) G.ladder[p.id] = 0;
        A.sfx('join');
      }
      diag(pdev(p), 'entra', { phase: G.phase, nivel: p.level });
      render(); sync(); return;
    }
    const p = byCid(cid);
    if (!p) return;
    // Pulsación hecha en una pantalla que ya pasó (llegó tarde o se reenvió): no puede contar para la siguiente.
    if (m.pk != null && m.pk !== G.pk) { ignored(p, m, 'pantalla pasada'); return; }
    const pk = G.pk;
    const D = G.duel, B = G.board, K = G.kara;
    if (m.t === 'answer' && G.phase === 'buzzAnswer') { if (G.buzz && p.id === G.buzz.buzzer && !G.paused) buzzJudge(m.choice); }
    else if (m.t === 'buzz') onBuzz(p);
    else if (m.t === 'senseReady') senseReady(p, m.ok);
    else if (m.t === 'mot') statMotion(p, Number(m.v) || 0);
    else if (m.t === 'ball') { if (G.pulso && G.phase === 'pulsoPlay') G.pulso.pos[p.id] = { x: +m.x || 0, y: +m.y || 0, in: !!m.in }; }
    else if (m.t === 'pulsoScore') pulsoScore(p, m);
    else if (m.t === 'micReady') micReady(p, m.ok);
    else if (m.t === 'cue') cueAsk(p);
    else if (m.t === 'hum') onHum(p, m.c);
    else if (m.t === 'ecoScore') ecoScore(p, m);
    else if (m.t === 'ecoNote') ecoNote(p, m);
    else if (m.t === 'notaLive') { const N = G.nota; if (N && G.phase === 'notaSing' && m.take === N.take && p.id === N.cur) N.live[p.id] = { secs: +m.secs || 0, on: !!m.on }; }
    else if (m.t === 'notaDone') notaDone(p, m);
    else if (m.t === 'asc') { const S = G.asc; if (S && G.phase === 'ascPlay' && m.take === S.take && p.id === S.cur) S.pos[p.id] = { x: +m.x || 0, y: +m.y || 0, b: !!m.b, v: !!m.v, at: performance.now() }; }
    else if (m.t === 'ascDone') ascDone(p, m);
    else if (m.t === 'answer') answer(p, m.choice, m.left);
    else if (m.t === 'vote') vote(p, m.target);
    else if (m.t === 'pic') { p.pic = okPic(m.pic); render(); }
    else if (m.t === 'name' && G.phase === 'lobby') { const n = String(m.name || '').trim().slice(0, 14); if (n) { p.name = n; render(); sync(); } }
    else if (m.t === 'level' && G.phase === 'lobby' && LEVELS[m.level]) { p.level = m.level; render(); sync(); }
    else if (m.t === 'cmd' && p === host()) { if (m.c === 'kick') kick(G.players.find((x) => x.id === m.id && x !== p && !x.bot)); else command(m.c); }
    else if (m.t === 'duelPick' && G.phase === 'duelPick' && !G.paused && D && p.id === D.challenger) { G.onEnd = null; duelPicked(m.rival, m.cat); }
    else if (m.t === 'bet' && G.phase === 'duelBet' && !G.paused && D && p.id !== D.challenger && p.id !== D.rival && !D.bets[p.id]) {
      if ((m.on === D.challenger || m.on === D.rival) && [25, 50, 100].includes(m.amt)) {
        D.bets[p.id] = { on: m.on, amt: m.amt }; A.sfx('answer'); render(); sync();
        if (online().filter((x) => x.id !== D.challenger && x.id !== D.rival).every((x) => D.bets[x.id])) setTimeout(() => { if (G.phase === 'duelBet') endPhase(); }, 600);
      }
    }
    else if (m.t === 'cell' && G.phase === 'boardPick' && !G.paused && B && p.id === B.chooser) {
      const c = B.cells[m.i]; if (c && !c.used) { G.onEnd = null; A.sfx('select'); boardPicked(m.i); }
    }
    else if (m.t === 'swap' && G.phase === 'swapPick' && !G.paused && B && p.id === B.chooser) { G.onEnd = null; doSwap(m.target); }
    else if (m.t && m.t.startsWith('risa')) risaMessage(p, m);
    else if (m.t && m.t.startsWith('dib')) dibMessage(p, m);
    else if (m.t === 'imgA') imgAnswer(p, m);
    else if (K && p.id === K.singer) karaMessage(m);
    if (PRESS.includes(m.t) && G.pk === pk && !counted(p)) ignored(p, m, G.paused ? 'en pausa' : 'no cuenta');
  }
  // Pulsaciones de juego. Si la tele no da por buena una, se lo dice al móvil para que no la deje encendida.
  const PRESS = ['answer', 'buzz', 'hum', 'dibA', 'imgA', 'vote'];
  function counted(p) {
    const ph = G.phase;
    return ph === 'question' ? p.answer !== null : ph === 'vote' ? !!p.vote : ph === 'humPlay' ? !!(G.hum && G.hum.answers[p.id]) : ph === 'dibPlay' ? !!(G.dib && G.dib.answers[p.id]) : ph === 'imgPlay' ? !!(G.img && G.img.answers[p.id]) : false;
  }
  function ignored(p, m, why) {
    const L = G.phase === 'question' && G.cur && G.cur.levels[levelFor(p)];
    diag(pdev(p), 'pulsacionIgnorada', { t: m.t, why, phase: G.phase, left: m.left, tele: L ? L.deadline - Date.now() : null });
    if (p.cid) room.send(p.cid, view(p));
  }

  function onLeave(cid) {
    const p = byCid(cid);
    if (!p) return;
    diag(pdev(p), 'sale', { phase: G.phase });
    p.online = false; p.cid = null; G.left.set(p.id, Date.now());
    if (G.phase === 'lobby') G.players = G.players.filter((x) => x !== p);
    render(); sync(); checkAllDone();
  }

  // ---------- Eliminar a un jugador (lo decide el anfitrión desde su móvil) ----------
  function kick(p) {
    if (!p) return;
    diag(pdev(p), 'eliminado', { phase: G.phase });
    if (p.cid) room.send(p.cid, { t: 'kicked' });
    const id = p.id;
    p.online = false; p.cid = null;
    G.players = G.players.filter((x) => x !== p);
    G.left.delete(id); G.back.delete(id);
    if (G.phase !== 'lobby') { G.out.set(id, p); kickFromRound(id); }
    render(); sync();
  }
  // Pasa ya a otro momento de la partida. Si estaba en pausa, sigue en pausa.
  function jump(f) {
    const was = G.paused;
    A.karaokeStop();
    G.paused = false; G.onEnd = null; f();
    if (was) setPaused(true);
  }
  // Saca al eliminado del reto en curso: si era su turno, se pasa al siguiente; si solo faltaba él, se avanza.
  function kickFromRound(id) {
    const ph = G.phase, r = G.round, n = online().length, not = (x) => x !== id;
    if (ph === 'final') { const w = ranking()[0]; G.champion = w ? w.id : null; return; }
    if (ph === 'scores') return;
    if (G.ladder) delete G.ladder[id];
    if (ph === 'intro') { if (!G.test && ROUNDS[r].min > n) jump(() => startRound(r)); return; }
    const soon = () => setTimeout(() => { if (G.phase === ph && !G.paused) endPhase(); }, 600);
    if (G.cur) G.cur.parts = G.cur.parts.filter(not);
    if (ph === 'vote') {
      G.players.forEach((p) => { if (p.vote === id) p.vote = null; }); // su voto ya no vale: puede votar a otro
      if (n < 2) return jump(askQuestion);
    }
    if (r === 3 && G.duel) {
      const D = G.duel;
      if ((id === D.challenger || id === D.rival) && ph !== 'duelResult') return jump(duelNext); // sin duelo no hay apuestas
      delete D.bets[id];
      if (ph === 'duelBet') { const b = online().filter((x) => x.id !== D.challenger && x.id !== D.rival); if (b.length && b.every((x) => D.bets[x.id])) soon(); }
    } else if (r === 4 && G.board) {
      if (ph === 'boardPick' && id === G.board.chooser) return jump(boardNext);
      if (ph === 'swapPick' && (id === G.board.chooser || !swapTargets().length)) return jump(boardNext);
    } else if (r === 6 && G.kara) {
      if (id === G.kara.singer && ph !== 'karaResult') return jump(karaNext);
    } else if (r === 7 && G.buzz && ph !== 'buzzWinner') {
      const Z = G.buzz;
      Z.alive = Z.alive.filter(not);
      const few = Z.alive.length <= (soloTest() ? 0 : 1);
      if (ph === 'buzzAnswer' && id === Z.buzzer) return jump(few ? buzzNext : buzzOpen);
      if (few && ph === 'buzz') return jump(buzzNext);
      if (few && ph === 'buzzReveal') G.onEnd = buzzNext;
    } else if (r === 8 && G.stat && ph !== 'statWinner') {
      const S = G.stat;
      S.alive = S.alive.filter(not); S.pend = S.pend.filter(not);
      if ((ph === 'statDance' || ph === 'statFreeze') && statAlive().length <= (soloTest() ? 0 : 1)) return jump(statEnd);
    } else if (r === 9 && G.pulso) {
      G.pulso.players = G.pulso.players.filter(not);
      if (!G.pulso.players.length && ph !== 'pulsoResult') return jump(roundEnd);
    } else if (r === 10 && G.hum) {
      const H = G.hum;
      H.order = H.order.filter((x, i) => i <= H.i || x !== id); delete H.answers[id];
      if (n < 2 && !G.test) return jump(roundEnd);
      if (id === H.hummer && ph !== 'humReveal') return jump(humNext);
      if (ph === 'humPlay' && humGuessers().every((x) => H.answers[x.id])) soon();
    } else if (VOICE.includes(r) && ph !== 'micPrep' && ph !== VOICE_END[r]) {
      const X = r === 11 ? G.eco : r === 12 ? G.nota : G.asc;
      X.players = X.players.filter(not);
      X.order = X.order.filter((x, i) => i <= X.i || x !== id);
      if (!X.players.length) return jump(roundEnd);
      if (id === X.cur) return jump(r === 11 ? ecoTurn : r === 12 ? notaTurn : ascTurn);
    } else if (r === 14 && G.risa) {
      const Rz = G.risa, live = ['risaTurn', 'risaPrep', 'risaCount', 'risaPlay'].includes(ph);
      if (n < 2 && !G.test) return jump(roundEnd);
      // A quien iba a hacer reír el eliminado, le hará reír quien iba a hacer reír al eliminado.
      const own = Rz.pairs.find((x) => x.v === id), from = Rz.i + (live ? 0 : 1);
      const wasV = live && Rz.cur && Rz.cur.v === id, wasJ = live && Rz.cur && Rz.cur.j === id;
      Rz.pairs.forEach((x, i) => { if (i >= from && x.j === id && own && own.j !== x.v) x.j = own.j; });
      Rz.pairs = Rz.pairs.filter((x, i) => i <= Rz.i || x.v !== id);
      if (wasJ) Rz.i--; // se repite el turno con el nuevo gracioso
      if (wasV || wasJ) return jump(risaNext);
    } else if (r === 15 && G.dib && ph !== 'dibAward') {
      const Db = G.dib;
      Db.order = Db.order.filter((x, i) => i <= Db.i || x !== id); delete Db.answers[id];
      Db.gallery = Db.gallery.filter((g) => g.id !== id);
      if (n < 2 && !G.test) return jump(dibBest);
      if (id === Db.cur && ph !== 'dibReveal') return jump(dibNext);
      if (ph === 'dibPlay' && dibGuessers().every((x) => Db.answers[x.id])) soon();
    } else if (r === 16 && G.img) {
      delete G.img.answers[id];
      if (ph === 'imgPlay' && n && online().every((x) => G.img.answers[x.id])) soon();
    }
    if (ph === 'sensePrep' && n && online().every((x) => G.sense.ready[x.id] === 'ok')) soon();
    if (ph === 'micPrep' && n && online().every((x) => G.mic.ready[x.id] === 'ok')) soon();
    checkAllDone();
  }

  function command(c) {
    diag('tele', 'orden', { c, phase: G.phase, audio: A.state });
    if ((c === 'start' || c === 'startmute') && (G.phase === 'lobby' || G.phase === 'final')) {
      // Empezando desde el móvil, el navegador de la tele puede tener el sonido bloqueado (solo lo
      // permite tras un toque o una tecla en la propia tele): se pide antes de empezar.
      if (c === 'start' && !A.unlocked && !G.muteOk) { G.needSound = true; render(); sync(); }
      else { if (c === 'startmute') G.muteOk = true; startGame(); }
    }
    else if (c === 'pause') setPaused(true);
    else if (c === 'resume') setPaused(false);
    else if (c === 'skip' && G.onEnd && G.phase !== 'lobby' && G.phase !== 'final') { G.paused = false; endPhase(); }
    else if (c === 'end') toLobby();
  }

  // ---------- Reloj de fases ----------
  function setPhase(phase, ms, onEnd) {
    diagPhase(phase);
    G.pk = (G.pk || 0) + 1; // identifica cada pantalla: el móvil la devuelve con su pulsación
    G.phase = phase; G.phaseDur = ms || 0; G.phaseEnd = ms ? Date.now() + ms : 0; G.onEnd = onEnd || null;
    focusIndex = 0; soundFor(phase); render(); sync();
  }
  function soundFor(phase) {
    if (!A.unlocked) return;
    const music = { imgPrep: 'vote', imgPlay: 'think', dibPrep: 'vote', dibPlay: 'think', risaPrep: 'vote', risaPlay: 'think', micPrep: 'vote', humPrep: 'vote', lobby: 'lobby', ensayo: 'lobby', karaPrep: 'vote', buzz: 'think', sensePrep: 'vote', statDance: 'rock', pulsoPlay: 'think', pulsoCal: 'vote', vote: 'vote', question: 'think', duelPick: 'vote', duelBet: 'vote', boardPick: 'vote', swapPick: 'vote', scores: 'party', ladder: 'think' };
    if (phase === 'intro') { A.music(null); A.sfx('intro'); }
    else if (phase === 'reveal') { A.music(null); A.sfx('reveal'); A.sfx(G.anyRight ? 'right' : 'wrong'); }
    else if (phase === 'surprise' || phase === 'duelResult' || phase === 'swapDone') { A.music(null); A.sfx('intro'); }
    else if (phase === 'karaSing' || VOICE_QUIET.includes(phase)) A.music(null);
    else if (phase === 'humReveal') { A.music(null); A.sfx('reveal'); A.sfx(G.anyRight ? 'right' : 'wrong'); }
    else if (phase === 'ecoResult') { A.music(null); A.sfx(G.anyRight ? 'right' : 'wrong'); }
    else if (phase === 'ecoWinner') { A.music(null); A.sfx('win'); }
    else if (phase === 'ecoTurn' || phase === 'notaTurn' || phase === 'ascTurn') { A.music(null); A.sfx('intro'); }
    else if (phase === 'notaShow' || phase === 'ascShow') { A.music(null); A.sfx(G.anyRight ? 'right' : 'wrong'); }
    else if (phase === 'notaResult' || phase === 'ascResult') { A.music(null); A.sfx('win'); }
    else if (phase === 'buzzAnswer') { A.music(null); A.sfx('buzzer'); }
    else if (phase === 'risaTurn') { A.music(null); A.sfx('intro'); }
    else if (phase === 'dibReveal' || phase === 'imgReveal') { A.music(null); A.sfx('reveal'); A.sfx(G.anyRight ? 'right' : 'wrong'); }
    else if (phase === 'dibAward') { A.music(null); A.sfx(G.anyRight ? 'win' : 'wrong'); }
    else if (phase === 'risaCount') { A.music(null); A.sfx('tick'); }
    else if (phase === 'risaResult') { A.music(null); A.sfx(G.risa && G.risa.last && G.risa.last.laughed == null ? 'wrong' : 'win'); }
    else if (phase === 'buzzReveal') { A.music(null); A.sfx('reveal'); if (G.buzz && G.buzz.last && !G.buzz.last.nobody) A.sfx(G.buzz.last.correct ? 'right' : 'wrong'); }
    else if (phase === 'buzzWinner' || phase === 'statWinner') { A.music(null); A.sfx('win'); }
    else if (phase === 'statFreeze') { A.music(null); A.sfx('freeze'); }
    else if (phase === 'statCount') { A.music(null); A.sfx('tick'); }
    else if (phase === 'statResult' || phase === 'pulsoEnd') A.music(null);
    else if (phase === 'pulsoResult') { A.music(null); A.sfx('intro'); }
    else if (phase === 'karaResult') { A.music(null); A.sfx('reveal'); A.sfx(G.kara && G.kara.score >= 150 ? 'right' : 'wrong'); }
    else if (phase === 'final') {
      A.music(null); A.sfx('drumroll');
      const at = (s, f) => setTimeout(() => { if (G.phase === 'final') f(); }, s * 1000);
      const n = Math.min(3, G.players.length);
      if (n >= 3) at(POD_T[2] - 0.1, () => A.sfx('podium3'));
      if (n >= 2) at(POD_T[1] - 0.1, () => A.sfx('podium2'));
      at(POD_T[0] - 1.6, () => A.sfx('drumroll'));
      at(POD_T[0] - 0.05, () => { A.sfx('win'); A.sfx('cheer'); });
      at(POD_T[0] + 0.8, () => A.sfx('fireworks')); at(POD_T[0] + 2.2, () => A.sfx('fireworks'));
      at(POD_T[0] + 4.2, () => A.music('party'));
    }
    else if (music[phase]) A.music(music[phase]);
  }
  const VOICE_QUIET = ['humPlay', 'ecoListen', 'ecoSing', 'notaListen', 'notaSing', 'ascCal', 'ascPlay'];
  function unlockAudio() {
    if (A.unlocked) return;
    A.init(); A.preload();
    if (!soundWait) { soundWait = true; startSoundWhenReady(0); }
  }
  let soundWait = false;
  // El navegador acaba de activar (o de cortar) el sonido.
  A.onstate = () => {
    diag('tele', 'sonido', { on: A.unlocked, phase: G.phase });
    if (A.unlocked) {
      A.preload();
      if (G.needSound) return startGame();
      // Si se activa mientras tocaba la melodía o la nota, se vuelve a tocar para que se oiga entera.
      if (!G.paused && G.phase === 'ecoListen') { G.onEnd = null; return ecoListen(); }
      if (!G.paused && G.phase === 'notaListen') { G.onEnd = null; return notaListen(); }
    }
    render(); sync();
  };
  // Toque o tecla en la tele mientras se pide el sonido: la partida arranca al activarse y, si este
  // navegador no lo permite de ninguna manera, arranca igualmente.
  function soundGesture() {
    unlockAudio();
    setTimeout(() => { if (G.needSound) { G.muteOk = true; startGame(); } }, 2500);
  }
  // El navegador tarda un instante en activar el audio tras el primer toque: esperamos a que esté
  // de verdad en marcha antes de arrancar la música de la pantalla actual (antes se perdía).
  function startSoundWhenReady(n) {
    if (!A.unlocked) { if (n < 50) setTimeout(() => startSoundWhenReady(n + 1), 100); else soundWait = false; return; }
    soundWait = false; A.preload();
    setTimeout(() => { if (!['reveal', 'intro', 'surprise', 'duelResult', 'swapDone', 'final', 'karaSing', 'karaResult', 'buzzAnswer', 'buzzReveal', 'buzzWinner', 'statFreeze', 'statResult', 'statWinner', 'pulsoEnd', 'pulsoResult', 'humReveal', 'ecoResult', 'ecoWinner', 'ecoTurn', 'notaTurn', 'notaShow', 'ascTurn', 'ascShow', 'notaResult', 'ascResult', 'dibReveal', 'dibAward', 'imgReveal'].concat(VOICE_QUIET).includes(G.phase)) soundFor(G.phase); render(); }, 60);
  }
  function endPhase() { const f = G.onEnd; G.onEnd = null; if (f) f(); }
  function remaining() { return G.paused ? G.pauseLeft : Math.max(0, G.phaseEnd - Date.now()); }
  function setPaused(v) {
    if (G.phase === 'lobby' || G.phase === 'final' || G.phase === 'ensayo' || G.paused === v) return;
    if (G.phase === 'karaSing' || ['ecoListen', 'ecoSing', 'notaListen', 'notaSing', 'ascPlay'].includes(G.phase)) A.karaokeStop(); // al continuar, se repite el intento
    if (v) {
      G.pauseLeft = Math.max(0, G.phaseEnd - Date.now()); G.paused = true;
      if (G.cur) G.cur.pausedAt = Date.now();
    } else {
      G.paused = false; G.phaseEnd = Date.now() + G.pauseLeft;
      if (G.cur && G.cur.pausedAt) for (const l in G.cur.levels) G.cur.levels[l].deadline += Date.now() - G.cur.pausedAt;
      if (G.cur && G.cur.pausedAt && G.cur.open) for (const l in G.cur.open) G.cur.open[l] += Date.now() - G.cur.pausedAt;
      if (G.phase === 'karaSing') { G.onEnd = null; return karaStart(); }
      if (G.phase === 'ecoListen' || G.phase === 'ecoSing') { G.onEnd = null; return ecoListen(); }
      if (G.phase === 'notaListen' || G.phase === 'notaSing') { G.onEnd = null; return notaListen(); }
      if (G.phase === 'ascPlay') { G.onEnd = null; G.asc.take++; delete G.asc.res[G.asc.cur]; delete G.asc.pos[G.asc.cur]; return ascGo(); }
      if (G.stat) G.stat.alive.forEach((id) => { G.stat.lastMove[id] = Date.now(); G.stat.warned[id] = false; });
    }
    focusIndex = 0; render(); sync();
  }
  let lastTick = 0;
  setInterval(() => {
    if (!G.paused && G.onEnd && G.phaseEnd && Date.now() >= G.phaseEnd) endPhase();
    if (!G.paused && G.phase === 'statDance') statIdleCheck();
    const r = Math.ceil(remaining() / 1000);
    if (G.phase === 'question' && !G.paused && r <= 5 && r > 0 && r !== lastTick) { lastTick = r; A.sfx('tick'); }
    paintTimers();
  }, 200);

  // ---------- Partida ----------
  function startGame() {
    G.needSound = false;
    G.players = G.players.filter((p) => p.online && !p.bot);
    if (!G.players.length) return;
    // Si a alguien se le durmió el móvil o perdió la conexión justo antes de empezar, podrá volver.
    G.back = new Set(Array.from(G.left.keys()).filter((id) => Date.now() - G.left.get(id) < 120000));
    G.players.forEach((p) => { p.score = 0; p.last = null; });
    deck.used = new Set();
    G.paused = false; G.cur = null; G.duel = null; G.board = null; G.ladder = null; G.champion = null; G.kara = null; G.buzz = null;
    G.hum = G.eco = G.nota = G.asc = G.mic = G.dib = G.img = null;
    G.cfg = false; G.order = null;
    const o = order();
    if (!o.length) return render();
    G.order = o.slice();
    startRound(G.order[0]);
  }
  function toLobby() {
    G.needSound = false;
    G.paused = false; G.cur = null; G.round = 0; G.order = null; G.duel = null; G.board = null; G.ladder = null; G.kara = null; G.buzz = null;
    A.karaokeStop();
    G.out.clear(); G.back.clear();
    G.players = G.players.filter((p) => p.online && !p.bot);
    G.players.forEach((p) => { p.score = 0; p.last = null; });
    setPhase('lobby');
  }

  function startRound(r) {
    if (!ROUNDS[r]) return finish();
    G.round = r; G.qIndex = 0; G.cur = null;
    // En el modo pruebas se puede jugar solo: el duelo trae un robot rival y el resto sigue hasta el final.
    G.players = G.players.filter((p) => !p.bot);
    if (G.test && r === 3 && online().length < 2 && online().length) {
      const me = online()[0];
      G.players.push({ id: 'bot', bot: true, cid: null, name: 'Robot', color: me.color === '#9be15d' ? '#5b8cff' : '#9be15d', level: me.level, score: 0, online: true, answer: null, answerAt: 0, vote: null, last: null });
    }
    // Si alguien se ha ido y ya no hay concursantes suficientes para este reto, se pasa al siguiente.
    // y sale de la lista, para que la numeración («Ronda 3 de 8») no dé saltos.
    if (!G.test && ROUNDS[r].min > online().length) {
      const nx = after(r);
      if (G.order) G.order = G.order.filter((x) => x !== r);
      return startRound(nx);
    }
    if (r === 3) G.duel = { n: 0, total: online().length >= 3 ? 2 : 1, done: [] };
    if (r === 4) setupBoard();
    if (r === 5) setupLadder();
    if (r === 8 || r === 9) G.sense = { kind: r, ready: {} };
    if (r === 8) G.stat = null;
    if (r === 9) G.pulso = null;
    if (r === 7) G.buzz = { alive: online().map((p) => p.id), out: [], q: 0, buzzer: null, last: null, winners: [], bonus: 0 };
    if (r === 6) G.kara = { done: [], used: [], take: 0, singer: null, song: null, results: [] };
    G.risa = null; G.dib = null; G.img = null;
    G.hum = r === 10 ? G.hum : null; G.eco = null; G.nota = null; G.asc = null; G.mic = null;
    setPhase('intro', G.howOn && ROUNDS[r].how ? 11000 : 5000, roundStep);
  }
  function roundStep() {
    const r = G.round;
    if (r === 1 || r === 2) {
      if (G.qIndex >= (r === 1 ? 8 : 6)) return roundEnd();
      prepare(deck.take(), null);
      if (r === 2 && online().length >= 2) setPhase('vote', 15000, askQuestion);
      else askQuestion();
    } else if (r === 3) duelNext();
    else if (r === 4) boardNext();
    else if (r === 6) karaNext();
    else if (r === 7) buzzNext();
    else if (r === 8 || r === 9) senseNext();
    else if (r === 10) humStart();
    else if (r === 14) risaStart();
    else if (r === 15) dibStart();
    else if (r === 16) imgStart();
    else if (VOICE.includes(r)) micNext();
    else ladderNext();
  }
  function roundEnd() {
    G.cur = null;
    const next = G.test ? undefined : after(G.round);
    // La escalera se cierra con la final: el marcador y el podio van siempre por puntos.
    G.ladder = null;
    if (G.round === 5 && !next) return finish();
    if (G.test) return setPhase('scores', 8000, toLobby);
    setPhase('scores', 8000, () => next ? startRound(next) : finish());
  }
  function finish() {
    G.cur = null;
    const r = ranking();
    G.champion = r[0] ? r[0].id : null;
    setPhase('final');
  }

  // Prepara una pregunta: misma categoría, una por cada nivel en juego.
  function prepare(slot, ids, extra) {
    const parts = (ids ? G.players.filter((p) => ids.includes(p.id)) : online());
    const levels = {};
    for (const l of LEVEL_ORDER) {
      if (!parts.some((p) => p.level === l)) continue;
      const raw = slot[l], right = raw[1];
      let options = raw.slice(1);
      const vf = options.length === 2 && options.includes('Verdadero') && options.includes('Falso');
      options = vf ? ['Verdadero', 'Falso'] : shuffle(options);
      levels[l] = { text: raw[0], options, correct: options.indexOf(right), deadline: 0, total: 1 };
    }
    G.cur = Object.assign({ cat: slot.c, levels, parts: parts.map((p) => p.id), pausedAt: 0 }, extra || {});
    G.players.forEach((p) => { p.answer = null; p.answerAt = 0; p.vote = null; p.last = null; });
  }

  function askQuestion() {
    const now = Date.now();
    let max = 0;
    for (const l in G.cur.levels) {
      const t = LEVELS[l].time * 1000;
      Object.assign(G.cur.levels[l], { deadline: now + t, total: t });
      max = Math.max(max, t);
    }
    G.cur.start = now; lastTick = 0;
    setPhase('question', max + ANSWER_GRACE, endQuestion);
    // El robot de pruebas responde solo: acierta más o menos 6 de cada 10.
    G.players.filter((p) => p.bot && levelFor(p)).forEach((b) => setTimeout(() => {
      const L = G.cur && G.cur.levels[levelFor(b)]; if (!L) return;
      answer(b, Math.random() < 0.6 ? L.correct : Math.floor(Math.random() * L.options.length));
    }, 2500 + Math.random() * 6000));
  }

  function levelFor(p) { return G.cur && G.cur.parts.includes(p.id) && G.cur.levels[p.level] ? p.level : null; }

  // Margen para lo que se pulsa en el último momento y llega un poco después (wifi, tele lenta).
  const ANSWER_GRACE = 900;
  // left: ms que le quedaban en el móvil al pulsar. Si pulsó a tiempo, vale aunque el mensaje haya tardado.
  function answer(p, choice, left) {
    if (G.phase !== 'question' || G.paused || p.answer !== null) return;
    const l = levelFor(p); if (!l) return;
    const L = G.cur.levels[l];
    if (typeof choice !== 'number' || choice < 0 || choice >= L.options.length) return;
    const now = Date.now(), inTime = typeof left === 'number' && left > 0;
    if (!inTime && now > L.deadline + ANSWER_GRACE) return;
    p.answer = choice; p.answerAt = Math.min(now, inTime ? Math.max(G.cur.start, L.deadline - left) : L.deadline);
    A.sfx('answer');
    render(); sync(); checkAllDone();
  }

  function vote(p, target) {
    if (G.phase !== 'vote' || G.paused || p.vote) return;
    const t = G.players.find((x) => x.id === target && x !== p && x.online);
    if (!t) return;
    p.vote = t.id; A.sfx('answer');
    render(); sync(); checkAllDone();
  }

  function checkAllDone() {
    const on = online();
    if (!on.length) return;
    if (G.phase === 'question' && on.filter((p) => levelFor(p)).every((p) => p.answer !== null))
      setTimeout(() => { if (G.phase === 'question' && !G.paused) endPhase(); }, 600);
    if (G.phase === 'vote' && on.every((p) => p.vote))
      setTimeout(() => { if (G.phase === 'vote' && !G.paused) endPhase(); }, 600);
    if (G.phase === 'imgPlay' && G.img) imgAllDone();
  }

  function endQuestion() {
    const miss = G.players.filter((p) => levelFor(p) && p.answer === null).map((p) => p.name + ' (' + p.level + (p.online ? '' : ', sin conexión') + ')');
    if (miss.length) diag('tele', 'sinRespuesta', { quien: miss, nivel: Object.keys(G.cur.levels).join('') });
    const r = G.round, right = new Set();
    for (const p of G.players) {
      const l = levelFor(p);
      const last = { correct: false, pts: 0, votePts: 0, choice: p.answer, level: l, vote: p.vote, voteOk: false, step: false, part: !!l };
      if (l && p.answer !== null && p.answer === G.cur.levels[l].correct) {
        const L = G.cur.levels[l];
        last.correct = true; right.add(p.id);
        if (r === 4) last.pts = G.cur.value * (G.cur.double ? 2 : 1);
        else if (r === 5) { last.step = true; G.ladder[p.id] = Math.min(10, (G.ladder[p.id] || 0) + 1); }
        else last.pts = 100 + Math.round(50 * Math.max(0, L.deadline - p.answerAt) / L.total);
        if (r === 3 && G.duel.stats[p.id]) { G.duel.stats[p.id].ok++; G.duel.stats[p.id].time += p.answerAt - G.cur.start; }
      }
      p.last = last;
    }
    if (r === 2) for (const p of G.players) if (p.vote && right.has(p.vote)) { p.last.voteOk = true; p.last.votePts = 75; }
    for (const p of G.players) p.score += p.last.pts + p.last.votePts;
    G.anyRight = right.size > 0;
    G.qIndex++;
    setPhase('reveal', r === 2 ? 8000 : 6500, afterReveal);
  }

  function afterReveal() {
    const r = G.round;
    if (r === 3) { G.duel.q++; return G.duel.q >= 3 ? duelResult() : duelQuestion(); }
    if (r === 4) {
      const ch = byId(G.board.chooser);
      if (G.cur.swap && ch && !G.out.has(ch.id) && ch.last && ch.last.correct && swapTargets().length) return setPhase('swapPick', 15000, () => doSwap(null));
      return boardNext();
    }
    if (r === 5) { const won = ladderAward(); setPhase('ladder', won ? 7000 : 4500, ladderNext); if (won) A.sfx('win'); return; }
    roundStep();
  }

  // ---------- Ronda 3: el duelo ----------
  function duelNext() {
    const D = G.duel;
    if (D.n >= D.total || online().length < 2) return roundEnd();
    const on = online().sort((a, b) => a.score - b.score);
    const ch = on.find((p) => !p.bot && !D.done.includes(p.id)) || on.find((p) => !p.bot) || on[0];
    let cats = shuffle(deck.catsWith(3)).slice(0, 3);
    if (cats.length < 3) cats = cats.concat(shuffle(ALL_CATS.filter((c) => !cats.includes(c)))).slice(0, 3);
    Object.assign(D, { challenger: ch.id, rival: null, cat: null, cats, q: 0, bets: {}, stats: {}, winner: null });
    setPhase('duelPick', 25000, () => duelPicked(null, null));
  }
  function duelPicked(rivalId, cat) {
    const D = G.duel;
    const rivals = online().filter((p) => p.id !== D.challenger).sort((a, b) => b.score - a.score);
    if (!rivals.length) return roundEnd();
    const rv = rivals.find((p) => p.id === rivalId) || rivals[0];
    D.rival = rv.id; D.cat = D.cats.includes(cat) ? cat : D.cats[0];
    D.done.push(D.challenger, D.rival);
    D.stats = { [D.challenger]: { ok: 0, time: 0 }, [D.rival]: { ok: 0, time: 0 } };
    const bettors = online().filter((p) => p.id !== D.challenger && p.id !== D.rival);
    if (bettors.length) setPhase('duelBet', 15000, duelQuestion);
    else setPhase('duelBet', 5000, duelQuestion);
  }
  function duelQuestion() { const D = G.duel;
    const miss = online().filter((p) => p.id !== D.challenger && p.id !== D.rival && !D.bets[p.id]).map((p) => p.name);
    if (miss.length) diag('tele', 'sinApuesta', { quien: miss });
    prepare(deck.take(D.cat), [D.challenger, D.rival]); askQuestion(); }
  function duelResult() {
    const D = G.duel, a = D.stats[D.challenger], b = D.stats[D.rival];
    let win = null;
    if (a.ok !== b.ok) win = a.ok > b.ok ? D.challenger : D.rival;
    else if (a.ok > 0 && a.time !== b.time) win = a.time < b.time ? D.challenger : D.rival;
    D.winner = win; D.tieBreak = !!win && a.ok === b.ok;
    for (const id in D.bets) {
      const p = byId(id), bet = D.bets[id]; if (!p) continue;
      bet.delta = !win ? 0 : (bet.on === win ? bet.amt : -bet.amt);
      p.score = Math.max(0, p.score + bet.delta);
    }
    D.n++;
    setPhase('duelResult', 8000, duelNext);
  }

  // ---------- Ronda 4: el panel ----------
  function setupBoard() {
    let cats = shuffle(deck.catsWith(3)).slice(0, 4);
    if (cats.length < 4) cats = cats.concat(shuffle(ALL_CATS.filter((c) => !cats.includes(c)))).slice(0, 4);
    const cells = [];
    [100, 200, 300].forEach((v) => cats.forEach((c) => cells.push({ cat: c, value: v, used: false, surprise: null })));
    const idx = shuffle(cells.map((_, i) => i));
    cells[idx[0]].surprise = 'double'; cells[idx[1]].surprise = 'swap';
    G.board = { cats, cells, order: online().sort((a, b) => a.score - b.score).map((p) => p.id), turn: 0, chooser: null, cell: null };
  }
  function boardNext() {
    const B = G.board;
    if (!B.cells.some((c) => !c.used) || !online().length) return roundEnd();
    online().forEach((p) => { if (!B.order.includes(p.id)) B.order.push(p.id); });
    let id = null;
    for (let k = 0; k < B.order.length; k++) {
      const cand = B.order[B.turn % B.order.length]; B.turn++;
      if (byId(cand) && byId(cand).online) { id = cand; break; }
    }
    B.chooser = id || online()[0].id; B.cell = null;
    setPhase('boardPick', 20000, () => boardPicked(null));
  }
  function boardPicked(i) {
    const B = G.board;
    if (!B.cells[i] || B.cells[i].used) { const left = B.cells.map((c, k) => k).filter((k) => !B.cells[k].used); i = left[Math.floor(Math.random() * left.length)]; }
    const cell = B.cells[i]; cell.used = true; B.cell = i;
    const go = () => { prepare(deck.take(cell.cat), null, { value: cell.value, double: cell.surprise === 'double', swap: cell.surprise === 'swap' }); askQuestion(); };
    if (cell.surprise) setPhase('surprise', 4500, go); else go();
  }
  // Solo se puede cambiar con quien ha fallado (o no ha contestado) la pregunta del intercambio.
  function swapTargets() {
    return online().filter((p) => p.id !== G.board.chooser && p.last && p.last.part && !p.last.correct);
  }
  function doSwap(target) {
    const ch = byId(G.board.chooser), t = byId(target);
    if (ch && t && swapTargets().includes(t)) {
      G.swapInfo = { a: mini(ch), b: mini(t), aBefore: ch.score, bBefore: t.score };
      const s = ch.score; ch.score = t.score; t.score = s;
      setPhase('swapDone', 5000, boardNext);
    } else boardNext();
  }

  // ---------- Ronda del karaoke ----------
  // La tele pone el acompañamiento, la letra y las notas; el móvil del cantante escucha y puntúa.
  const LEAD = 1500; // margen para que el aviso de inicio llegue al móvil
  function karaNext() {
    const K = G.kara;
    A.karaokeStop();
    const next = online().filter((p) => !K.done.includes(p.id)).sort((a, b) => a.score - b.score)[0];
    if (!next) return roundEnd();
    K.done.push(next.id);
    Object.assign(K, { singer: next.id, song: pickSong(K.used), ready: false, nomic: false, score: null, pct: null, trail: [], t0: 0 });
    K.used.push(K.song);
    const sg = QLS_SONGS.get(K.song);
    K.sampleUntil = sg.sp ? Date.now() + 22000 : 0; // muestra de Spotify antes de cantar
    setPhase('karaPrep', sg.sp ? 40000 : 25000, karaStart);
  }
  function karaStart() {
    const K = G.kara, s = QLS_SONGS.get(K.song), p = byId(K.singer);
    if (!p || !p.online) return karaNext();
    K.take++; K.trail = []; K.score = null; K.t0 = Date.now() + LEAD;
    const ms = (s.countIn * s.spb + s.dur) * 1000;
    A.karaoke(s, performance.now() + LEAD);
    setPhase('karaSing', LEAD + ms + 5000, karaFinish);
  }
  function karaFinish() {
    const K = G.kara, p = byId(K.singer);
    A.karaokeStop();
    if (K.score == null) { K.score = 0; K.pct = 0; }
    if (p) p.score += K.score;
    K.results.push({ id: K.singer, song: K.song, score: K.score });
    setPhase('karaResult', 7000, karaNext);
  }
  function karaMessage(m) {
    const K = G.kara;
    if (m.t === 'karaReady' && G.phase === 'karaPrep' && !G.paused) {
      G.onEnd = null;
      if (m.ok && Date.now() < K.sampleUntil) { K.ready = true; G.onEnd = karaStart; G.phaseEnd = K.sampleUntil; G.phaseDur = K.sampleUntil - Date.now(); render(); sync(); }
      else if (m.ok) { K.ready = true; karaStart(); }
      else { K.nomic = true; karaFinish(); }
    } else if (m.t === 'pitch' && G.phase === 'karaSing' && m.take === K.take) {
      K.trail.push({ s: Number(m.s) || 0, m: typeof m.m === 'number' && m.m > 0 ? m.m : null });
      if (K.trail.length > 120) K.trail.shift();
    } else if (m.t === 'karaScore' && G.phase === 'karaSing' && m.take === K.take && K.score == null) {
      K.score = Math.max(0, Math.min(300, Math.round(Number(m.score) || 0)));
      K.pct = Math.max(0, Math.min(1, Number(m.pct) || 0));
      setTimeout(() => { if (G.phase === 'karaSing' && !G.paused) endPhase(); }, 900);
    }
  }

  // ---------- Ronda del botón rojo ----------
  // Una pregunta por nivel; el pulsador se abre antes para los niveles más fáciles.
  const BUZZ_GAP = 2000, BUZZ_READY = 1500;
  const aliveP = () => G.buzz.alive.map(byId).filter((p) => p && p.online);
  function buzzNext() {
    const Z = G.buzz;
    Z.alive = aliveP().map((p) => p.id);
    if (Z.alive.length <= (soloTest() ? 0 : 1) || Z.q >= 15) return buzzEnd();
    Z.q++; G.qIndex = Z.q;
    prepare(deck.take(), Z.alive);
    buzzOpen();
  }
  function buzzOpen() {
    const Z = G.buzz, now = Date.now();
    // Cuentan también los que están reconectando: si no, al volver su pulsador no se abriría nunca.
    const ls = LEVEL_ORDER.filter((l) => G.cur.levels[l] && Z.alive.map(byId).some((p) => p && p.level === l));
    G.cur.open = {};
    // Si todos los que siguen en pie son del mismo nivel, el pulsador se abre al instante, sin retardo.
    const ready = ls.length > 1 ? BUZZ_READY : 0;
    ls.forEach((l, k) => { G.cur.open[l] = now + ready + k * BUZZ_GAP; });
    Z.buzzer = null; G.cur.opened = {};
    setPhase('buzz', ready + (ls.length - 1) * BUZZ_GAP + 12000, buzzNobody);
  }
  function onBuzz(p) {
    const Z = G.buzz;
    if (G.phase !== 'buzz' || G.paused || !Z || !Z.alive.includes(p.id)) return;
    const at = G.cur.open && G.cur.open[p.level];
    if (!at || Date.now() < at) return;
    G.onEnd = null; Z.buzzer = p.id; p.answer = null;
    setPhase('buzzAnswer', 8000, () => buzzJudge(null));
  }
  function buzzJudge(choice) {
    const Z = G.buzz, p = byId(Z.buzzer);
    G.onEnd = null;
    if (!p) return buzzNext();
    const L = G.cur.levels[p.level];
    const ok = typeof choice === 'number' && choice === L.correct;
    Z.last = { id: p.id, level: p.level, choice: typeof choice === 'number' ? choice : null, correct: ok };
    if (ok) p.score += 100;
    else { Z.alive = Z.alive.filter((id) => id !== p.id); Z.out.push(p.id); }
    G.anyRight = ok;
    const rebound = !ok && aliveP().length > 1 && aliveP().some((x) => G.cur.levels[x.level]);
    setPhase('buzzReveal', 5000, rebound ? buzzOpen : buzzNext);
  }
  function buzzNobody() {
    G.buzz.last = { nobody: true }; G.buzz.buzzer = null; G.anyRight = false;
    setPhase('buzzReveal', 5500, buzzNext);
  }
  function buzzEnd() {
    const Z = G.buzz, w = aliveP();
    Z.bonus = w.length === 1 ? 300 : w.length ? 150 : 0;
    w.forEach((p) => { p.score += Z.bonus; });
    Z.winners = w.map((p) => p.id); G.cur = null;
    setPhase('buzzWinner', 8000, roundEnd);
  }

  // ---------- Pruebas con el sensor del móvil: preparación común ----------
  function senseNext() { setPhase('sensePrep', 20000, senseGo); }
  function senseReady(p, ok) {
    diag(pdev(p), 'senseReady', { ok, phase: G.phase });
    if (G.phase !== 'sensePrep' || !G.sense) return;
    if (G.sense.ready[p.id] === 'ok') return;
    G.sense.ready[p.id] = ok ? 'ok' : 'no';
    render(); sync();
    // Igual que con el micrófono: a quien le falla se le deja reintentar hasta el final.
    if (online().every((x) => G.sense.ready[x.id] === 'ok')) setTimeout(() => { if (G.phase === 'sensePrep' && !G.paused) endPhase(); }, 800);
  }
  function senseGo() {
    G.onEnd = null;
    const ready = online().filter((p) => G.sense.ready[p.id] === 'ok').map((p) => p.id);
    if (G.sense.kind === 8) statStart(ready); else pulsoStart(ready);
  }

  // ---------- Las estatuas ----------
  // El móvil envía cada 0,1 s cuánto se ha movido (aceleración sin gravedad, en m/s²).
  const DANCE_T = 1.2, IDLE_WARN = 2000, IDLE_OUT = 3000, FREEZE_HOLD = 3000;
  // Con la música parada hay un margen para frenar en el que el sensor no cuenta. Después elimina un movimiento
  // sostenido (dos avisos por encima de FREEZE_T en medio segundo) o un tirón claro (FREEZE_HARD): un temblor suelto no.
  const FREEZE_T = 2.2, FREEZE_HARD = 5, FREEZE_PAIR = 500, FREEZE_MARGIN = 1000;
  // Duración de la música: corta, media o larga, sin repetir el mismo tramo dos veces seguidas.
  const DANCE_LEN = [[3000, 5000], [6500, 9000], [11000, 15000]];
  function danceMs(S) {
    const opts = DANCE_LEN.map((_, i) => i).filter((i) => i !== S.len);
    S.len = opts[Math.floor(Math.random() * opts.length)];
    const [a, b] = DANCE_LEN[S.len];
    return a + Math.random() * (b - a);
  }
  function statStart(ready) {
    G.stat = { alive: ready.slice(), out: [], stop: 0, len: -1, margin: FREEZE_MARGIN, hot: {}, peak: {}, lastMove: {}, warned: {}, pend: [], flash: null, winners: [], bonus: 0, why: {} };
    online().forEach((p) => { if (!ready.includes(p.id)) { G.stat.out.push(p.id); G.stat.why[p.id] = 'sin sensor'; } });
    // Cuenta atrás 3, 2, 1 antes del primer baile para que todos estén atentos.
    G.stat.count = 3;
    const tick = () => { if (G.stat.count <= 1) { G.stat.count = 0; return statDance(); } G.stat.count--; setPhase('statCount', 1000, tick); };
    setPhase('statCount', 1000, tick);
  }
  const statAlive = () => G.stat.alive.map(byId).filter((p) => p && p.online);
  function statDance() {
    const S = G.stat;
    S.alive = statAlive().map((p) => p.id);
    if (S.alive.length <= (soloTest() ? 0 : 1) || S.stop >= 8) return statEnd();
    const now = Date.now();
    S.alive.forEach((id) => { S.lastMove[id] = now; S.warned[id] = false; });
    S.pend = [];
    setPhase('statDance', danceMs(S), statFreeze);
  }
  function statFreeze() {
    const S = G.stat;
    S.stop++; S.pend = []; S.hot = {}; S.peak = {};
    setPhase('statFreeze', S.margin + FREEZE_HOLD, statJudge);
  }
  function statMotion(p, v) {
    const S = G.stat;
    if (!S || G.paused || !S.alive.includes(p.id)) return;
    const now = Date.now();
    if (G.phase === 'statDance' && v > DANCE_T) { S.lastMove[p.id] = now; S.warned[p.id] = false; }
    // Se mide desde el final de la fase para que una pausa no se coma el margen.
    if (G.phase !== 'statFreeze' || G.phaseEnd - now > FREEZE_HOLD) return;
    S.peak[p.id] = Math.max(S.peak[p.id] || 0, v);
    if (v <= FREEZE_T || S.pend.includes(p.id)) return;
    if (v > FREEZE_HARD || now - (S.hot[p.id] || 0) <= FREEZE_PAIR) { S.pend.push(p.id); render(); }
    S.hot[p.id] = now;
  }
  function statOut(ids, why) {
    const S = G.stat;
    ids.forEach((id) => { S.alive = S.alive.filter((x) => x !== id); S.out.push(id); S.why[id] = why; });
  }
  function statIdleCheck() {
    const S = G.stat; if (!S) return;
    const now = Date.now();
    for (const p of statAlive()) {
      const idle = now - (S.lastMove[p.id] || now);
      if (idle > IDLE_WARN && !S.warned[p.id]) { S.warned[p.id] = true; if (p.cid) room.send(p.cid, { t: 'warn' }); }
      if (idle > IDLE_OUT && (statAlive().length > 1 || soloTest())) {
        statOut([p.id], 'dejó de bailar');
        S.flash = { name: p.name, color: p.color, text: 'ha dejado de bailar', until: now + 2500 };
        A.sfx('wrong'); render(); sync();
        if (statAlive().length <= 1) { G.onEnd = null; return statEnd(); }
      }
    }
  }
  function statJudge() {
    const S = G.stat;
    diag('tele', 'estatuas', { parada: S.stop, margen: S.margin, picos: S.alive.map((id) => (byId(id) || {}).name + ': ' + (S.peak[id] || 0)), movidos: S.pend.length });
    let moved = S.pend.filter((id) => S.alive.includes(id));
    if (moved.length && moved.length >= S.alive.length && !soloTest()) { S.lastAllMoved = true; moved = []; } else S.lastAllMoved = false;
    statOut(moved, 'se movió');
    S.lastMoved = moved;
    setPhase('statResult', 3000, statDance);
  }
  function statEnd() {
    const S = G.stat, w = statAlive();
    S.bonus = w.length === 1 ? 300 : w.length ? 150 : 0;
    w.forEach((p) => { p.score += S.bonus; });
    S.winners = w.map((p) => p.id);
    setPhase('statWinner', 8000, roundEnd);
  }

  // ---------- Pulso de cirujano ----------
  const PULSO_MS = 30000;
  function pulsoStart(ready) {
    G.pulso = { players: ready.slice(), pos: {}, scores: {}, quakes: 0 };
    if (!ready.length) return roundEnd();
    setPhase('pulsoCal', 4000, () => {
      setPhase('pulsoPlay', PULSO_MS, () => setPhase('pulsoEnd', 2500, pulsoResult));
      pulsoQuake();
    });
  }
  function pulsoQuake() {
    const delay = 3000 + Math.random() * 3000;
    setTimeout(() => {
      if (G.phase !== 'pulsoPlay') return;
      if (!G.paused && remaining() > 1500) {
        const ang = Math.random() * Math.PI * 2, f = 0.9 + Math.random() * 0.5;
        const q = { t: 'quake', x: Math.cos(ang) * f, y: Math.sin(ang) * f };
        G.pulso.quakes++; G.pulso.shake = Date.now();
        A.sfx('quake');
        online().forEach((p) => { if (p.cid && G.pulso.players.includes(p.id)) room.send(p.cid, q); });
      }
      pulsoQuake();
    }, delay);
  }
  function pulsoScore(p, m) {
    const P = G.pulso;
    if (!P || !P.players.includes(p.id) || P.scores[p.id] || !['pulsoPlay', 'pulsoEnd'].includes(G.phase)) return;
    P.scores[p.id] = { score: Math.max(0, Math.min(300, Math.round(+m.score || 0))), pct: Math.max(0, Math.min(1, +m.pct || 0)) };
    if (G.phase === 'pulsoEnd' && P.players.every((id) => P.scores[id] || !(byId(id) || {}).online)) { G.onEnd = null; pulsoResult(); }
  }
  function pulsoResult() {
    const P = G.pulso;
    P.players.forEach((id) => { const p = byId(id), r = P.scores[id]; if (p && r) p.score += r.score; });
    setPhase('pulsoResult', 9000, roundEnd);
  }

  // ---------- Retos de voz: preparación del micrófono ----------
  // El tono se mide en cada móvil; a la tele solo llegan resultados (nunca audio).
  const VOICE = [11, 12, 13];
  function micNext() { G.mic = { kind: G.round, ready: {} }; setPhase('micPrep', 25000, micGo); }
  function micReady(p, ok) {
    diag(pdev(p), 'micReady', { ok, phase: G.phase });
    if (G.phase !== 'micPrep') { if (ok) voiceLate(p); return; }
    if (!G.mic || G.mic.ready[p.id] === 'ok') return;
    G.mic.ready[p.id] = ok ? 'ok' : 'no';
    render(); sync();
    // Solo se adelanta si TODOS lo tienen activado: a quien le ha fallado se le deja reintentar hasta el final.
    if (online().every((x) => G.mic.ready[x.id] === 'ok')) setTimeout(() => { if (G.phase === 'micPrep' && !G.paused) endPhase(); }, 800);
  }
  // Reto de voz ya empezado: quien active el micrófono tarde (o vuelva tras perder la conexión
  // y saltarse su turno) entra al final de la cola, en vez de quedarse sin jugar.
  const VOICE_END = { 11: 'ecoWinner', 12: 'notaResult', 13: 'ascResult' }, VOICE_PRE = { 11: 'eco', 12: 'nota', 13: 'asc' };
  function voiceLate(p) {
    const X = G.round === 11 ? G.eco : G.round === 12 ? G.nota : G.round === 13 ? G.asc : null;
    if (!X || !G.phase.startsWith(VOICE_PRE[G.round]) || G.phase === VOICE_END[G.round]) return;
    const done = G.round === 11 ? X.done.includes(p.id) : X.res[p.id] != null;
    if (done || X.cur === p.id || X.order.slice(X.i + 1).includes(p.id)) return;
    if (!X.players.includes(p.id)) X.players.push(p.id);
    X.order.push(p.id);
    render(); sync();
  }
  function micGo() {
    G.onEnd = null;
    const ready = online().filter((p) => G.mic.ready[p.id] === 'ok').map((p) => p.id);
    if (!ready.length) return roundEnd();
    if (G.round === 11) ecoStart(ready); else if (G.round === 12) notaStart(ready); else ascStart(ready);
  }

  // ---------- Tararéalo ----------
  const HUM_MS = 30000;
  function humStart() {
    // Tararean todos, del último del marcador al primero.
    const ids = G.players.slice().sort((a, b) => a.score - b.score).map((p) => p.id);
    G.hum = { order: ids, late: [], i: -1, used: [], hummer: null, song: null, opts: [], correct: 0, answers: {}, last: null };
    humNext();
  }
  // Manda quien tararea, que es quien tiene que saberse la canción: infantil y medio comparten lista; los expertos, la suya.
  const humPool = (level) => QLS_HUMS.filter((s) => s.g === (level === 'e' ? 'a' : 'k'));
  // Elige canción para quien tararea: primero las que no han salido; si han salido todas, las más antiguas.
  function humDeal(p) {
    const H = G.hum, pool = humPool(p.level);
    let h = [];
    try { h = JSON.parse(localStorage.getItem('qls-hummed2') || '[]'); } catch (e) {}
    const free = pool.filter((s) => !H.used.includes(s.t));
    const from = free.length ? free : pool;
    let cand = from.filter((s) => !h.includes(s.t));
    if (!cand.length) cand = from.slice().sort((a, b) => h.indexOf(a.t) - h.indexOf(b.t)).slice(0, 8);
    const song = cand[Math.floor(Math.random() * cand.length)];
    H.used.push(song.t); h = h.filter((t) => t !== song.t).concat(song.t);
    try { localStorage.setItem('qls-hummed2', JSON.stringify(h.slice(-250))); } catch (e) {}
    const others = shuffle(pool.filter((s) => s.id !== song.id)).slice(0, 3);
    H.opts = shuffle([song].concat(others)).map((s) => s.id);
    H.correct = H.opts.indexOf(song.id);
    H.song = song.id;
  }
  function humNext() {
    const H = G.hum;
    H.i++;
    if (H.i >= H.order.length) return roundEnd();
    const p = byId(H.order[H.i]);
    if (!p) return humNext();
    if (!p.online) {
      // Sin conexión cuando le toca: pasa al final de la cola, una sola vez.
      if (!H.late.includes(p.id)) { H.late.push(p.id); H.order.splice(H.i, 1); H.order.push(p.id); H.i--; }
      return humNext();
    }
    Object.assign(H, { hummer: p.id, answers: {}, last: null });
    humDeal(p);
    setPhase('humPrep', 9000, humGo);
  }
  function humGo() { setPhase('humPlay', HUM_MS, humReveal); }
  const humGuessers = () => online().filter((p) => p.id !== G.hum.hummer);
  function onHum(p, c) {
    const H = G.hum;
    if (!H || G.phase !== 'humPlay' || G.paused || p.id === H.hummer || H.answers[p.id] || typeof c !== 'number' || c < 0 || c > 3) return;
    H.answers[p.id] = { c, at: HUM_MS - remaining() };
    A.sfx('answer'); render(); sync();
    if (humGuessers().every((x) => H.answers[x.id])) setTimeout(() => { if (G.phase === 'humPlay' && !G.paused) endPhase(); }, 700);
  }
  function humReveal() {
    const H = G.hum, hp = byId(H.hummer), res = {};
    let n = 0;
    humGuessers().forEach((p) => {
      const a = H.answers[p.id];
      if (a && a.c === H.correct) { const pts = 100 + Math.round(50 * Math.max(0, 1 - a.at / HUM_MS)); p.score += pts; res[p.id] = pts; n++; }
      else res[p.id] = a ? 0 : null;
    });
    let hum = 0;
    if (hp) { hum = n ? Math.min(240, 60 * n) : -100; hp.score = Math.max(0, hp.score + hum); }
    H.last = { res, n, hum };
    G.anyRight = n > 0;
    setPhase('humReveal', 7000, humNext);
  }

  // ---------- El eco ----------
  // Por turnos, uno detrás de otro: cada concursante repite melodías inventadas (de 3 notas en adelante)
  // y cada acierto le da una nota más, hasta que desafina. Al final, ranking por notas conseguidas.
  const ECO_SPB = 0.7, ECO_LEAD = 1200, ECO_NOTE_MS = 2500, ECO_MIN = 3, ECO_MAX = 7;
  function ecoMelody(n) {
    const SC = [0, 2, 4, 5, 7, 9, 11, 12], root = 57 + Math.floor(Math.random() * 6);
    let d = [0, 2, 4][Math.floor(Math.random() * 3)];
    const out = [d];
    for (let i = 1; i < n; i++) {
      let nd, k = 0;
      do { nd = Math.max(0, Math.min(7, d + [-2, -1, -1, 1, 1, 2, 3, -3, 0][Math.floor(Math.random() * 9)])); k++; }
      while (k < 12 && nd === d && out.length > 1 && out[out.length - 2] === d);
      d = nd; out.push(d);
    }
    if (n >= 4) out[n - 1] = out[n - 2] >= 4 ? 7 : 0; // termina en la tónica más cercana
    return out.map((k) => root + SC[k]);
  }
  function ecoStart(ready) {
    const order = ready.map(byId).filter(Boolean).sort((a, b) => a.score - b.score).map((p) => p.id);
    G.eco = { players: order.slice(), order, i: -1, cur: null, n: ECO_MIN, take: 0, melody: [], score: null, best: {}, pct: {}, done: [], last: null, rank: [], t0: 0 };
    ecoTurn();
  }
  function ecoTurn() {
    const E = G.eco;
    E.i++;
    if (E.i >= E.order.length) return ecoEnd();
    const p = byId(E.order[E.i]);
    if (!p || !p.online) return ecoTurn();
    Object.assign(E, { cur: p.id, n: ECO_MIN, last: null, melody: [] });
    E.best[p.id] = 0; E.pct[p.id] = 0;
    setPhase('ecoTurn', 4000, ecoNext);
  }
  function ecoNext() {
    const E = G.eco, p = byId(E.cur);
    if (!p || !p.online) return ecoTurn();
    E.melody = ecoMelody(E.n);
    ecoListen();
  }
  function ecoListen() {
    const E = G.eco;
    E.take++; E.score = null; E.marks = [];
    E.cueAt = Date.now() + 900;
    A.melody(E.melody, performance.now() + 900, ECO_SPB);
    setPhase('ecoListen', 900 + E.melody.length * ECO_SPB * 1000 + 700, ecoSing);
  }
  function ecoSing() {
    const E = G.eco;
    E.t0 = Date.now() + ECO_LEAD;
    // Sin claqueta: el móvil detecta cada nota que canta el jugador y la marca bien o mal, una a una.
    setTimeout(() => { if (G.phase === 'ecoSing') A.sfx('open'); }, ECO_LEAD);
    setPhase('ecoSing', ECO_LEAD + E.melody.length * ECO_NOTE_MS + 3000, ecoJudge);
  }
  function ecoNote(p, m) {
    const E = G.eco;
    if (!E || G.phase !== 'ecoSing' || m.take !== E.take || p.id !== E.cur || m.k !== E.marks.length || m.k >= E.melody.length) return;
    E.marks.push(!!m.ok);
    A.sfx(m.ok ? 'right' : 'wrong');
  }
  function ecoScore(p, m) {
    const E = G.eco;
    if (!E || G.phase !== 'ecoSing' || m.take !== E.take || p.id !== E.cur || E.score != null) return;
    if (Array.isArray(m.marks)) E.marks = m.marks.slice(0, E.melody.length).map(Boolean);
    E.score = E.marks.filter(Boolean).length / E.melody.length;
    render();
    setTimeout(() => { if (G.phase === 'ecoSing' && !G.paused) endPhase(); }, 1200);
  }
  function ecoJudge() {
    const E = G.eco, good = E.marks.filter(Boolean).length, pct = good / E.melody.length;
    const ok = good === E.melody.length; // hay que acertar todas las notas
    if (ok) { E.best[E.cur] = E.n; E.pct[E.cur] += pct; }
    const more = ok && E.n < ECO_MAX;
    E.last = { ok, pct, good, n: E.n, more, marks: E.marks.slice() };
    G.anyRight = ok;
    if (more) { E.n++; return setPhase('ecoResult', 3000, ecoNext); }
    E.done.push(E.cur);
    setPhase('ecoResult', 4000, ecoTurn);
  }
  function ecoEnd() {
    const E = G.eco;
    const rows = E.players.map((id) => ({ id, n: E.best[id] || 0, pct: E.pct[id] || 0 })).filter((r) => E.done.includes(r.id));
    rows.sort((a, b) => b.n - a.n || b.pct - a.pct);
    rows.forEach((r, i) => { r.pts = r.n ? (RANK_PTS[i] || 75) : 0; const p = byId(r.id); if (p) p.score += r.pts; });
    E.rank = rows; E.cur = null;
    setPhase('ecoWinner', 9000, roundEnd);
  }

  // ---------- Aguanta la nota ----------
  // Por turnos: cada concursante escucha la nota y la aguanta él solo. Al final, ranking por segundos.
  const NOTA_MAX = 30000, NOTA_LEAD = 1000;
  function notaStart(ready) {
    const order = ready.map(byId).filter(Boolean).sort((a, b) => a.score - b.score).map((p) => p.id);
    G.nota = { players: order.slice(), order, i: -1, cur: null, target: 55 + Math.floor(Math.random() * 10), take: 0, live: {}, res: {}, t0: 0, rank: [] };
    notaTurn();
  }
  function notaTurn() {
    const N = G.nota;
    N.i++;
    if (N.i >= N.order.length) return notaEnd();
    const p = byId(N.order[N.i]);
    if (!p || !p.online) return notaTurn();
    N.cur = p.id;
    setPhase('notaTurn', 4000, notaListen);
  }
  function notaListen() {
    const N = G.nota;
    N.take++; N.live[N.cur] = { secs: 0, on: false };
    N.cueAt = Date.now() + 500;
    A.tone(N.target, performance.now() + 500, 2.6);
    setPhase('notaListen', 3700, notaSing);
  }
  function notaSing() {
    const N = G.nota;
    N.t0 = Date.now() + NOTA_LEAD;
    setTimeout(() => { if (G.phase === 'notaSing') A.sfx('open'); }, NOTA_LEAD);
    setPhase('notaSing', NOTA_LEAD + NOTA_MAX + 2000, notaShow);
  }
  function notaDone(p, m) {
    const N = G.nota;
    if (!N || G.phase !== 'notaSing' || m.take !== N.take || p.id !== N.cur || N.res[p.id] != null) return;
    N.res[p.id] = Math.max(0, Math.min(NOTA_MAX / 1000, +m.secs || 0));
    N.live[p.id] = { secs: N.res[p.id], on: false };
    setTimeout(() => { if (G.phase === 'notaSing' && !G.paused) endPhase(); }, 1200);
  }
  function notaShow() {
    const N = G.nota;
    if (N.res[N.cur] == null) N.res[N.cur] = N.live[N.cur] ? N.live[N.cur].secs : 0;
    G.anyRight = N.res[N.cur] > 0.5;
    setPhase('notaShow', 3500, notaTurn);
  }
  const RANK_PTS = [300, 200, 150];
  function notaEnd() {
    const N = G.nota;
    N.cur = null;
    N.rank = N.players.filter((id) => N.res[id] != null).map((id) => ({ id, secs: N.res[id] }))
      .sort((a, b) => b.secs - a.secs)
      .map((r, i) => Object.assign(r, { pts: r.secs <= 0.5 ? 0 : RANK_PTS[i] || 75 }));
    N.rank.forEach((r) => { const p = byId(r.id); if (p) p.score += r.pts; });
    setPhase('notaResult', 9000, roundEnd);
  }

  // ---------- El ascensor ----------
  // Por turnos: cada concursante calibra su voz y recorre él solo un circuito de 8 muros (túneles)
  // con un agujero a distinta altura. Gana quien llegue antes a la meta; al final, ranking.
  const ASC_L = 14, ASC_MAX = 45000, ASC_LEAD = 2000, ASC_WT = 0.3, ASC_V = 0.8;
  function ascCourse() {
    const w = []; let prev = 0.5;
    for (let i = 0; i < 8; i++) {
      let c, k = 0;
      do { c = 0.2 + Math.random() * 0.6; k++; } while (k < 20 && Math.abs(c - prev) < 0.28);
      prev = c; w.push({ x: 1.8 + i * 1.5, c: Math.round(c * 100) / 100 });
    }
    return w;
  }
  function ascStart(ready) {
    const order = ready.map(byId).filter(Boolean).sort((a, b) => a.score - b.score).map((p) => p.id);
    // El mismo circuito para todos, para que la comparación sea justa.
    G.asc = { players: order.slice(), order, i: -1, cur: null, walls: ascCourse(), hole: 0.34, wt: ASC_WT, v: ASC_V, L: ASC_L, take: 0, pos: {}, res: {}, t0: 0, rank: [] };
    ascTurn();
  }
  function ascTurn() {
    const S = G.asc;
    S.i++;
    if (S.i >= S.order.length) return ascEnd();
    const p = byId(S.order[S.i]);
    if (!p || !p.online) return ascTurn();
    S.cur = p.id; S.take++;
    setPhase('ascTurn', 3500, () => setPhase('ascCal', 6500, ascGo));
  }
  function ascGo() {
    const S = G.asc;
    S.t0 = Date.now() + ASC_LEAD;
    setPhase('ascPlay', ASC_LEAD + ASC_MAX + 1500, ascShow);
  }
  function ascDone(p, m) {
    const S = G.asc;
    if (!S || G.phase !== 'ascPlay' || m.take !== S.take || p.id !== S.cur || S.res[p.id]) return;
    S.res[p.id] = { time: m.time == null ? null : Math.max(0, +m.time || 0), x: Math.max(0, Math.min(ASC_L, +m.x || 0)) };
    A.sfx(m.time != null ? 'right' : 'wrong');
    render();
    setTimeout(() => { if (G.phase === 'ascPlay' && !G.paused) endPhase(); }, 1200);
  }
  function ascShow() {
    const S = G.asc;
    if (!S.res[S.cur]) S.res[S.cur] = { time: null, x: S.pos[S.cur] ? S.pos[S.cur].x : 0 };
    setPhase('ascShow', 3500, ascTurn);
  }
  function ascEnd() {
    const S = G.asc;
    S.cur = null;
    const rows = S.players.filter((id) => S.res[id]).map((id) => ({ id, time: S.res[id].time, x: S.res[id].x }));
    rows.sort((a, b) => (a.time == null) - (b.time == null) || (a.time != null ? a.time - b.time : b.x - a.x));
    let k = 0;
    rows.forEach((r) => { r.pts = r.time != null ? (RANK_PTS[k++] || 100) : Math.round(80 * r.x / ASC_L); const p = byId(r.id); if (p) p.score += r.pts; });
    S.rank = rows;
    setPhase('ascResult', 9000, roundEnd);
  }

  // ---------- Modo ensayo: escuchar cada canción con la melodía guía ----------
  let ensayoFocus = 0;
  function ensayoPlay(id) {
    const s = QLS_SONGS.get(id); if (!s) return;
    ensayoFocus = focusIndex; G.ensayoSp = null; spotify();
    A.preload().then(() => {
      G.kara = { singer: null, song: id, take: 1, trail: [], t0: Date.now() + 600, guide: true };
      A.karaoke(s, performance.now() + 600, { guide: true });
      setPhase('karaSing', 600 + (s.countIn * s.spb + s.dur) * 1000 + 2000, ensayoBack);
    });
  }
  function ensayoBack() { A.karaokeStop(); G.onEnd = null; setPhase('ensayo'); focusIndex = ensayoFocus; applyFocus(); }

  // ---------- Ronda 5: la final ----------
  function setupLadder() {
    const max = Math.max(0, ...online().map((p) => p.score));
    G.ladder = {}; G.ladderWin = null;
    G.players.forEach((p) => { G.ladder[p.id] = max > 0 ? Math.round(3 * p.score / max) : 0; });
    G.ladderStart = Object.assign({}, G.ladder); G.ladderShown = null;
  }
  // Ganar la final suma puntos como los demás retos; el concurso lo gana quien más puntos tenga en total.
  const LADDER_PTS = 300;
  function ladderAward() {
    const on = online(), top = Math.max(0, ...on.map((p) => G.ladder[p.id] || 0));
    if (!top || (top < 10 && G.qIndex < 15)) return false;
    const w = on.filter((p) => G.ladder[p.id] === top);
    w.forEach((p) => { p.score += LADDER_PTS; });
    G.ladderWin = w.map((p) => p.id);
    return true;
  }
  function ladderNext() {
    if (G.ladderWin || G.qIndex >= 15) return roundEnd();
    if (G.qIndex === 0 && G.phase === 'intro') return setPhase('ladder', 6000, ladderNext);
    prepare(deck.take(), null); askQuestion();
  }

  // ---------- No te rías ----------
  // Por parejas: el gracioso apunta la cámara trasera de su móvil a la cara de la víctima.
  // El móvil del gracioso detecta la sonrisa (todo en el propio móvil) y manda a la tele
  // el nivel de sonrisa y fotos pequeñas; ninguna imagen se guarda.
  // Cada concursante es víctima una vez; le intenta hacer reír el siguiente del orden.
  const RISA_PLAY = 25000, RISA_PTS = 200;
  function risaStart() {
    const ids = online().slice().sort((a, b) => a.score - b.score).map((p) => p.id);
    const pairs = ids.map((v, k) => ({ j: ids[(k + 1) % ids.length], v }));
    G.risa = { pairs, i: -1, cur: null, ready: false, lvl: 0, face: false, pic: null, take: 0, last: null };
    risaNext();
  }
  function risaNext() {
    const Rz = G.risa;
    Rz.i++;
    while (Rz.i < Rz.pairs.length) {
      const pr = Rz.pairs[Rz.i], j = byId(pr.j), v = byId(pr.v);
      if (j && j.online && v && v.online) break;
      Rz.i++;
    }
    if (Rz.i >= Rz.pairs.length) { G.risa.cur = null; return roundEnd(); }
    Rz.cur = Rz.pairs[Rz.i]; Rz.ready = false; Rz.lvl = 0; Rz.face = false; Rz.pic = null; Rz.last = null; Rz.take++;
    setPhase('risaTurn', 6000, () => setPhase('risaPrep', 40000, () => risaResult(null)));
  }
  function risaMessage(p, m) {
    const Rz = G.risa;
    if (!Rz || !Rz.cur || p.id !== Rz.cur.j || m.take !== Rz.take) return;
    if (m.pic) { const pic = okPic(m.pic); if (pic) { Rz.pic = pic; const im = document.getElementById('risaImg'); if (im) { im.src = pic; im.hidden = false; } } }
    if (m.t === 'risaReady' && G.phase === 'risaPrep' && !G.paused) {
      Rz.ready = true; G.onEnd = null; A.sfx('select');
      setPhase('risaCount', 3500, () => { Rz.t0 = Date.now(); setPhase('risaPlay', RISA_PLAY, () => risaResult(false)); });
    } else if (m.t === 'risaLvl') {
      Rz.lvl = Math.max(0, Math.min(1, Number(m.v) || 0)); Rz.face = !!m.face;
      const el = document.getElementById('risaMeter'); if (el) el.style.height = Math.round(Rz.lvl * 100) + '%';
      const fe = document.getElementById('risaFace'); if (fe) fe.classList.toggle('lost', !Rz.face);
    } else if (m.t === 'risaLaugh' && G.phase === 'risaPlay' && !G.paused) {
      G.onEnd = null; risaResult(true);
    }
  }
  // Vídeo en directo del móvil del gracioso (fluido). Si no llega, se siguen viendo las fotos.
  const risaVid = document.createElement('video');
  risaVid.muted = true; risaVid.autoplay = true; risaVid.playsInline = true; risaVid.className = 'risa-vid';
  let risaCallNow = null;
  function risaCall(cid, call) {
    const p = byCid(cid), Rz = G.risa;
    if (!p || !Rz || !Rz.cur || p.id !== Rz.cur.j || !/^risa(Prep|Count|Play)$/.test(G.phase)) { try { call.close(); } catch (e) {} return; }
    if (risaCallNow) { try { risaCallNow.close(); } catch (e) {} }
    risaCallNow = call;
    diag(pdev(p), 'videoLlamada', { phase: G.phase });
    call.on('stream', (st) => { diag(pdev(p), 'videoRecibido', { tracks: st.getVideoTracks().length }); if (risaCallNow !== call) return; risaVid.srcObject = st; risaVid.play().catch(() => {}); risaVidPlace(); });
    const end = () => { if (risaCallNow === call) { risaCallNow = null; risaVid.srcObject = null; risaVid.remove(); } };
    call.on('close', end); call.on('error', end);
    call.answer();
  }
  function risaVidPlace() {
    const box = document.getElementById('risaShot');
    const on = box && risaVid.srcObject && /^risa(Count|Play)$/.test(G.phase);
    if (on && risaVid.parentNode !== box) { box.appendChild(risaVid); risaVid.play().catch(() => {}); }
    if (!on && risaVid.parentNode) risaVid.remove();
    if (!/^risa(Prep|Count|Play)$/.test(G.phase) && risaCallNow) { try { risaCallNow.close(); } catch (e) {} risaCallNow = null; risaVid.srcObject = null; }
  }
  // laughed: true = se ha reído (gana el gracioso), false = aguantó (gana la víctima), null = sin cámara.
  function risaResult(laughed) {
    const Rz = G.risa, j = byId(Rz.cur.j), v = byId(Rz.cur.v);
    const win = laughed == null ? null : laughed ? j : v;
    if (win) { win.score += RISA_PTS; win.last = { delta: RISA_PTS }; }
    Rz.last = { laughed, win: win ? win.id : null, secs: laughed ? (Date.now() - Rz.t0) / 1000 : null };
    G.anyRight = !!laughed;
    setPhase('risaResult', 6500, risaNext);
  }
  function renderRisa(ph) {
    const Rz = G.risa, j = byId(Rz.cur.j) || { name: '?', color: '#fff' }, v = byId(Rz.cur.v) || { name: '?', color: '#fff' };
    const nm = (p) => '<span style="color:' + p.color + '">' + esc(p.name) + '</span>';
    const vs = '<div class="risa-vs"><div class="risa-p">' + avatar(j) + '<small>Hace reír</small><b style="color:' + j.color + '">' + esc(j.name) + '</b></div><div class="risa-x">🤡</div>' +
      '<div class="risa-p">' + avatar(v) + '<small>No se ríe</small><b style="color:' + v.color + '">' + esc(v.name) + '</b></div></div>';
    if (ph === 'risaTurn') return topbar() + '<div class="center-stage">' + vs + '<p class="stat-sub">' + nm(j) + ' tiene 25 segundos para hacer reír a ' + nm(v) + '.</p></div>' + atriles(ph);
    if (ph === 'risaPrep') return topbar() + '<div class="center-stage">' + vs + '<p class="stat-sub">' + nm(j) + ': pulsa <b>Activar cámara</b> en tu móvil y apunta a la cara de ' + nm(v) + '.<br>💡 Mejor con buena luz y de frente.</p>' + timerBar() + '</div>' + atriles(ph);
    const shot = '<div id="risaShot" class="risa-shot' + (ph === 'risaResult' && Rz.last && Rz.last.laughed ? ' laughed' : '') + '"><img id="risaImg" alt=""' + (Rz.pic ? ' src="' + Rz.pic + '"' : ' hidden') + '><span class="risa-ph">😐</span>' +
      '<span id="risaFace" class="risa-face' + (Rz.face ? '' : ' lost') + '">No veo la cara</span></div>';
    if (ph === 'risaResult') {
      const L = Rz.last || {}, w = byId(L.win);
      const word = L.laughed == null ? 'Sin cámara' : L.laughed ? '¡Se ha reído!' : '¡Ha aguantado!';
      const sub = L.laughed == null ? 'No se ha podido activar la cámara. Pasamos al siguiente turno.' : (w ? nm(w) + ' gana ' + RISA_PTS + ' puntos' : '') + (L.laughed ? ' · a los ' + L.secs.toFixed(1).replace('.', ',') + ' s' : '');
      return topbar() + '<div class="risa-play res">' + shot + '<div class="risa-side"><div class="stat-word ' + (L.laughed ? 'dance' : 'freeze') + '">' + word + '</div><p class="stat-sub">' + sub + '</p></div></div>' + atriles(ph);
    }
    const head = ph === 'risaCount' ? '¡Cara seria, ' + nm(v) + '!' : nm(j) + ' intenta hacer reír a ' + nm(v);
    return topbar() + '<div class="pulso-head">' + head + '</div><div class="risa-play">' + shot +
      '<div class="risa-side"><div class="risa-meter-lab">Risómetro</div><div class="risa-meter"><i id="risaMeter" style="height:' + Math.round(Rz.lvl * 100) + '%"></i></div>' +
      (ph === 'risaPlay' ? '<div class="risa-time" data-secs="phase"></div>' : '<div class="risa-time">3, 2, 1…</div>') + '</div></div>' + atriles(ph);
  }

  // ---------- Adivina mi dibujo ----------
  // Por turnos, cada uno dibuja en su móvil una palabra secreta. Los trazos llegan a la tele según se
  // dibujan (en coordenadas de 0 a 1000) y los demás eligen entre cuatro opciones.
  // Acertar: 100 + hasta 50 por rapidez. Fallar: -50. Sin respuesta: nada. Si nadie acierta, el
  // dibujante pierde 100; si alguien acierta, ni gana ni pierde. Al final, premio al dibujo más claro.
  const DIB_PREP = 7000, DIB_PLAY = 60000, DIB_FAST = 50, DIB_OK = 100, DIB_MISS = 50, DIB_NONE = 100, DIB_BEST = 150;
  const DIB_MAXPTS = 40000; // números por dibujo (20 000 puntos): de sobra para un dibujo, y la tele no se atasca
  function dibStart() {
    const ids = online().slice().sort((a, b) => a.score - b.score).map((p) => p.id);
    G.dib = { order: ids, i: -1, used: [], cur: null, word: '', opts: [], correct: 0, answers: {}, strokes: [], npts: 0, take: 0, last: null, gallery: [], award: null };
    dibNext();
  }
  function dibNext() {
    const Db = G.dib;
    Db.i++;
    if (Db.i >= Db.order.length) return dibBest();
    const p = byId(Db.order[Db.i]);
    if (!p || !p.online) return dibNext();
    const pool = QLS_DIBUJOS[p.level] || QLS_DIBUJOS.m;
    let h = [];
    try { h = JSON.parse(localStorage.getItem('qls-drawn') || '[]'); } catch (e) {}
    let cand = pool.filter((w) => !Db.used.includes(w) && !h.includes(w));
    if (!cand.length) cand = pool.filter((w) => !Db.used.includes(w));
    if (!cand.length) cand = pool;
    const word = cand[Math.floor(Math.random() * cand.length)];
    Db.used.push(word); h.push(word);
    try { localStorage.setItem('qls-drawn', JSON.stringify(h.slice(-120))); } catch (e) {}
    const opts = shuffle([word].concat(shuffle(pool.filter((w) => w !== word)).slice(0, 3)));
    Object.assign(Db, { cur: p.id, word, opts, correct: opts.indexOf(word), answers: {}, strokes: [], npts: 0, last: null });
    Db.take++;
    setPhase('dibPrep', DIB_PREP, () => setPhase('dibPlay', DIB_PLAY, dibReveal));
  }
  const dibGuessers = () => online().filter((p) => p.id !== G.dib.cur);
  function dibMessage(p, m) {
    const Db = G.dib;
    if (!Db || G.round !== 15) return;
    if (m.t === 'dibA') {
      const c = m.c;
      if (G.phase !== 'dibPlay' || G.paused || p.id === Db.cur || Db.answers[p.id] || typeof c !== 'number' || c < 0 || c >= Db.opts.length) return;
      Db.answers[p.id] = { c, at: DIB_PLAY - remaining() };
      A.sfx('answer'); render(); sync();
      if (dibGuessers().every((x) => Db.answers[x.id])) setTimeout(() => { if (G.phase === 'dibPlay' && !G.paused) endPhase(); }, 900);
      return;
    }
    // Trazos: solo del que dibuja, de este turno y mientras corre el tiempo.
    if (p.id !== Db.cur || m.take !== Db.take || G.phase !== 'dibPlay') return;
    if (m.t === 'dibC') { Db.strokes = []; Db.npts = 0; dibRepaint(); return; }
    if (m.t === 'dibU') { const i = Db.strokes.findIndex((s) => s.k === m.k); if (i >= 0) { Db.npts -= Db.strokes[i].p.length; Db.strokes.splice(i, 1); dibRepaint(); } return; }
    if (m.t !== 'dibS' || !Array.isArray(m.p) || typeof m.k !== 'number') return;
    let s = Db.strokes.find((x) => x.k === m.k);
    if (!s) {
      if (Db.strokes.length >= 600) return;
      s = { k: m.k, c: QLS.DIB.colors[m.c] ? m.c : 0, w: QLS.DIB.widths[m.w] ? m.w : 1, p: [] };
      Db.strokes.push(s);
    }
    const from = s.p.length;
    for (let i = 0; i + 1 < m.p.length && Db.npts < DIB_MAXPTS; i += 2) {
      s.p.push(Math.max(0, Math.min(1000, Math.round(+m.p[i] || 0))), Math.max(0, Math.min(1000, Math.round(+m.p[i + 1] || 0))));
      Db.npts += 2;
    }
    const cv = document.getElementById('dibCv');
    if (cv && s.p.length > from) QLS.dibStroke(cv.getContext('2d'), s, cv.width, from);
  }
  // Pinta el dibujo en curso y la galería después de cada repintado de la pantalla.
  function dibRepaint() {
    const Db = G.dib;
    if (!Db || G.round !== 15) return;
    const cv = document.getElementById('dibCv');
    if (cv) QLS.dibPaint(cv.getContext('2d'), Db.strokes, cv.width);
    stage.querySelectorAll('canvas[data-dibg]').forEach((c) => { const g = Db.gallery[+c.dataset.dibg]; if (g) QLS.dibPaint(c.getContext('2d'), g.strokes, c.width); });
  }
  function dibReveal() {
    const Db = G.dib, dp = byId(Db.cur), res = {}, gs = dibGuessers();
    let n = 0;
    gs.forEach((p) => {
      const a = Db.answers[p.id];
      if (a && a.c === Db.correct) { const pts = DIB_OK + Math.round(DIB_FAST * Math.max(0, 1 - a.at / DIB_PLAY)); p.score += pts; res[p.id] = pts; n++; }
      else if (a) { p.score = Math.max(0, p.score - DIB_MISS); res[p.id] = -DIB_MISS; }
      else res[p.id] = null;
    });
    let pen = 0;
    if (dp && !n && gs.length) { pen = -DIB_NONE; dp.score = Math.max(0, dp.score + pen); }
    const okT = gs.filter((p) => res[p.id] > 0).map((p) => Db.answers[p.id].at);
    if (dp && Db.strokes.length) Db.gallery.push({ id: dp.id, word: Db.word, strokes: Db.strokes.slice(), ok: n, t: okT.length ? okT.reduce((a, b) => a + b, 0) / okT.length : 0 });
    Db.last = { res, n, pen };
    G.anyRight = n > 0;
    if (dp) diag('tele', 'dibujo', { quien: dp.name, trazos: Db.strokes.length, puntos: Db.npts / 2 });
    setPhase('dibReveal', 7500, dibNext);
  }
  // Premio al dibujo más claro, elegido por el propio juego (sin votos, para que nadie pueda hacer trampa):
  // el que más concursantes acertaron y, si empatan, el que se acertó antes de media. Hace falta un acierto.
  function dibBest() {
    const Db = G.dib;
    Db.cur = null;
    const cand = Db.gallery.map((g, i) => ({ i, ok: g.ok, t: g.t })).filter((x) => x.ok > 0);
    if (Db.gallery.length < 2 || !cand.length) return roundEnd();
    cand.sort((a, b) => b.ok - a.ok || a.t - b.t);
    const w = cand[0], p = byId(Db.gallery[w.i].id);
    if (p) p.score += DIB_BEST;
    Db.award = { wins: [w.i] };
    G.anyRight = true;
    setPhase('dibAward', 9000, roundEnd);
  }
  function renderDib(ph) {
    const Db = G.dib, dp = byId(Db.cur);
    const nm = (p) => p ? '<span style="color:' + p.color + '">' + esc(p.name) + '</span>' : '';
    if (ph === 'dibPrep') {
      return topbar() + '<div class="center-stage"><div class="cat-label">Le toca dibujar a</div><div class="cat-big" style="color:' + (dp ? dp.color : '#fff') + '">' + esc(dp ? dp.name : '') + '</div>' +
        '<p>Mira tu palabra secreta en el móvil sin que la vean los demás. Ni letras ni números: solo dibujo.</p>' + timerBar() + '</div>' + atriles(ph);
    }
    if (ph === 'dibAward') {
      const W = Db.award || { wins: [] };
      const list = W.wins.concat(Db.gallery.map((_, i) => i).filter((i) => !W.wins.includes(i)));
      const secs = (ms) => (ms / 1000).toFixed(1).replace('.', ',') + ' s';
      const cards = list.map((i) => {
        const g = Db.gallery[i], p = byId(g.id) || { name: '?', color: '#fff' }, win = W.wins.includes(i);
        return '<figure class="dib-card' + (win ? ' win' : '') + '" style="--pc:' + p.color + '">' + (win ? '<i class="dib-crown">👑</i>' : '') +
          '<canvas data-dibg="' + i + '" width="' + (win ? 460 : 240) + '" height="' + (win ? 460 : 240) + '"></canvas>' +
          '<figcaption><b>' + esc(p.name) + '</b><small>' + esc(g.word) + ' · ' + (g.ok ? (g.ok === 1 ? '1 acierto' : g.ok + ' aciertos') + (win ? ' en ' + secs(g.t) + (g.ok > 1 ? ' de media' : '') : '') : 'sin aciertos') + '</small></figcaption></figure>';
      }).join('');
      return topbar() + '<div class="pulso-head">Premio al dibujo más claro: +' + DIB_BEST + '</div>' +
        '<div class="dib-gallery award' + (list.length > 6 ? ' many' : '') + '">' + cards + '</div>' + atriles(ph);
    }
    const opts = '<ul class="opts">' + Db.opts.map((w, i) => {
      const st = ph === 'dibReveal' ? (i === Db.correct ? ' right' : ' wrong') : '';
      return '<li class="opt' + st + '" style="--oc:' + OPT_COLORS[i] + '"><b>' + LETTERS[i] + '</b><span>' + esc(w) + '</span></li>';
    }).join('') + '</ul>';
    let banner = '';
    if (ph === 'dibReveal') {
      const L = Db.last;
      banner = '<div class="dib-res ' + (L.n ? 'ok' : 'bad') + '" style="--pc:' + (dp ? dp.color : '#fff') + '">' +
        (L.n ? (L.n === 1 ? 'Un acierto' : L.n + ' aciertos') + ' · era «' + esc(Db.word) + '»' : 'Nadie lo adivina · <b>' + esc(dp ? dp.name : '') + '</b> ' + L.pen) + '</div>';
    }
    return topbar() + '<div class="dib-play"><div class="dib-paper"><canvas id="dibCv" width="1000" height="1000"></canvas><span class="dib-who">' + (dp ? avatar(dp, 'sm') : '') + nm(dp) + (ph === 'dibPlay' ? ' dibuja…' : '') + '</span></div>' +
      '<article class="panel dib-side" style="--lc:#ffd23f">' + (banner || '<div class="dib-q">¿Qué es?</div>') + opts +
      (ph === 'dibPlay' ? '<div class="bar"><i data-timer="phase"></i></div>' : '') + '</article></div>' + atriles(ph);
  }

  // ---------- La Imagen Misteriosa ----------
  // La misma imagen y las mismas opciones para todos. Se desvela de cuatro formas distintas y cada uno tiene
  // un solo intento: el acierto vale de 200 (al empezar) a 50 (al final). Fallar no resta, pero deja fuera.
  // Las imágenes están en imagenes.js (todas de dominio público o CC0; procedencia en img/misterio/FUENTES.md).
  const IMG_N = 6, IMG_PREP = 4000, IMG_PLAY = 25000, IMG_MAX = 200, IMG_MIN = 50, IMG_MODES = ['zoom', 'pixel', 'blur', 'tiles'];
  const IMG_TXT = { zoom: 'Se aleja poco a poco', pixel: 'Cada vez con más detalle', blur: 'De borrosa a nítida', tiles: 'Casilla a casilla' };
  const imgWorth = (ms) => Math.round(IMG_MAX - (IMG_MAX - IMG_MIN) * Math.max(0, Math.min(1, ms / IMG_PLAY)));
  function imgStart() {
    let h = [];
    try { h = JSON.parse(localStorage.getItem('qls-imgs') || '[]'); } catch (e) {}
    // Primero las que no han salido en esta tele; después, las que hace más tiempo que salieron.
    const fresh = shuffle(QLS_IMAGENES.filter((x) => !h.includes(x.id)));
    const old = h.map((id) => QLS_IMAGENES.find((x) => x.id === id)).filter(Boolean);
    const I = G.img = { queue: [], spare: fresh.concat(old), i: -1, cur: null, mode: '', opts: [], correct: 0, answers: {}, last: null, pics: {}, modes: [], tiles: [] };
    while (I.modes.length < IMG_N) I.modes = I.modes.concat(shuffle(IMG_MODES.slice()));
    // Dos de reserva, por si alguna no se descarga.
    for (let k = 0; k < IMG_N + 2; k++) imgQueue();
    imgNext();
  }
  // Pide la siguiente imagen de la lista, para que esté descargada antes de que le toque.
  function imgQueue() {
    const I = G.img, x = I.spare.shift();
    if (!x) return;
    const im = new Image();
    im.onload = () => { I.pics[x.id] = im; };
    im.onerror = () => { I.queue = I.queue.filter((y) => y !== x); if (G.img === I) { diag('tele', 'imagenNoCarga', { id: x.id }); imgQueue(); } };
    im.src = 'img/misterio/' + x.id + '.jpg';
    I.queue.push(x);
  }
  function imgNext() {
    const I = G.img;
    I.i++;
    if (I.i >= IMG_N) return roundEnd();
    Object.assign(I, { cur: null, answers: {}, last: null, mode: I.modes[I.i], tries: 0 });
    setPhase('imgPrep', IMG_PREP, imgPlay);
  }
  function imgPlay() {
    const I = G.img, x = I.queue.find((y) => I.pics[y.id]);
    // Con internet lento se espera un poco más; si no llega ninguna imagen, el reto acaba y la partida sigue.
    if (!x) { if (I.tries++ < 5) return setPhase('imgPrep', 3000, imgPlay); return roundEnd(); }
    I.queue = I.queue.filter((y) => y !== x);
    const same = QLS_IMAGENES.filter((y) => y.g === x.g && y.t !== x.t && !(x.no || []).includes(y.t) && !(y.no || []).includes(x.t));
    const opts = shuffle([x.t].concat(shuffle(Array.from(new Set(same.map((y) => y.t)))).slice(0, 3)));
    Object.assign(I, { cur: x, opts, correct: opts.indexOf(x.t), tiles: shuffle(Array.from({ length: 24 }, (_, k) => k)) });
    try {
      const h = JSON.parse(localStorage.getItem('qls-imgs') || '[]').filter((id) => id !== x.id);
      h.push(x.id); localStorage.setItem('qls-imgs', JSON.stringify(h));
    } catch (e) {}
    setPhase('imgPlay', IMG_PLAY, imgReveal);
  }
  function imgAnswer(p, m) {
    const I = G.img, c = m.c;
    if (!I || G.phase !== 'imgPlay' || G.paused || I.answers[p.id] || typeof c !== 'number' || !I.opts[c]) return;
    I.answers[p.id] = { c, at: IMG_PLAY - remaining() };
    A.sfx('answer'); render(); sync(); imgAllDone();
  }
  function imgAllDone() {
    const I = G.img, on = online();
    if (on.length && on.every((x) => I.answers[x.id])) setTimeout(() => { if (G.img === I && G.phase === 'imgPlay' && !G.paused && online().every((x) => I.answers[x.id])) endPhase(); }, 900);
  }
  function imgReveal() {
    const I = G.img, res = {};
    let n = 0, first = null;
    online().forEach((p) => {
      const a = I.answers[p.id];
      if (!a) { res[p.id] = null; return; }
      if (a.c !== I.correct) { res[p.id] = 0; return; }
      const pts = imgWorth(a.at);
      p.score += pts; res[p.id] = pts; n++;
      if (!first || a.at < first.at) first = { id: p.id, at: a.at };
    });
    I.last = { res, n, first: first && first.id };
    G.anyRight = n > 0;
    setPhase('imgReveal', 6500, imgNext);
  }
  // Pinta la imagen tal como toca en este instante. Todo con drawImage a tamaños pequeños: los filtros
  // de CSS (blur) van a tirones en el navegador de muchas teles.
  const imgTmp = document.createElement('canvas');
  function imgPaint() {
    const I = G.img, cv = document.getElementById('imgCv');
    if (!I || !cv || !I.cur) return;
    const pic = I.pics[I.cur.id], cx = cv.getContext('2d'), W = cv.width, H = cv.height;
    const f = G.phase === 'imgReveal' ? 1 : Math.max(0, Math.min(1, 1 - remaining() / IMG_PLAY)), iw = pic.naturalWidth, ih = pic.naturalHeight;
    cx.imageSmoothingEnabled = true;
    const small = (w) => {
      const h = Math.max(1, Math.round(w * H / W));
      imgTmp.width = w; imgTmp.height = h;
      const t = imgTmp.getContext('2d'); t.imageSmoothingEnabled = true; t.imageSmoothingQuality = 'high';
      t.drawImage(pic, 0, 0, w, h);
      return h;
    };
    if (f >= 1) cx.drawImage(pic, 0, 0, W, H);
    else if (I.mode === 'zoom') {
      const z = Math.pow(9, 1 - f), w = iw / z, h = ih / z, c = I.cur.f || [50, 50];
      const at = (c0, full, part) => Math.max(0, Math.min(full - part, c0 / 100 * full - part / 2));
      cx.drawImage(pic, at(c[0], iw, w), at(c[1], ih, h), w, h, 0, 0, W, H);
    } else if (I.mode === 'pixel') {
      const w = Math.round(6 * Math.pow(18, f)), h = small(w);
      cx.imageSmoothingEnabled = false; cx.drawImage(imgTmp, 0, 0, w, h, 0, 0, W, H);
    } else if (I.mode === 'blur') {
      const w = Math.round(5 * Math.pow(18, f)), h = small(w);
      cx.drawImage(imgTmp, 0, 0, w, h, 0, 0, W, H);
    } else {
      cx.drawImage(pic, 0, 0, W, H);
      const shown = f * 24, tw = W / 6, th = H / 4;
      I.tiles.forEach((k, i) => {
        const a = Math.max(0, Math.min(1, 1 - (shown - i) * 2.5));
        if (!a) return;
        cx.globalAlpha = a; cx.fillStyle = (k + Math.floor(k / 6)) % 2 ? '#1b2466' : '#26318a';
        cx.fillRect((k % 6) * tw, Math.floor(k / 6) * th, tw + 1, th + 1);
      });
      cx.globalAlpha = 1;
    }
    const w = document.getElementById('imgWorth');
    if (w) w.textContent = imgWorth(IMG_PLAY - remaining());
  }
  // 20 imágenes por segundo bastan y no ahogan a las teles modestas.
  setInterval(() => { if (G.phase === 'imgPlay' && !G.paused) imgPaint(); }, 50);
  function renderImg(ph) {
    const I = G.img;
    if (ph === 'imgPrep') {
      return topbar() + '<div class="center-stage"><div class="cat-label">Imagen ' + (I.i + 1) + ' de ' + IMG_N + '</div><div class="cat-big small">¡Atentos a la pantalla!</div>' +
        '<p>' + (I.tries ? 'Cargando la imagen…' : IMG_TXT[I.mode] + '. Solo tienes un intento.') + '</p>' + timerBar() + '</div>' + atriles(ph);
    }
    const opts = '<ul class="opts">' + I.opts.map((w, i) => {
      const st = ph === 'imgReveal' ? (i === I.correct ? ' right' : ' wrong') : '';
      return '<li class="opt' + st + '" style="--oc:' + OPT_COLORS[i] + '"><b>' + LETTERS[i] + '</b><span>' + esc(w) + '</span></li>';
    }).join('') + '</ul>';
    let top = '<div class="img-worth">Ahora vale <b id="imgWorth">' + imgWorth(IMG_PLAY - remaining()) + '</b></div>';
    if (ph === 'imgReveal') {
      const fp = I.last.first && byId(I.last.first);
      top = '<div class="dib-res ' + (fp ? 'ok' : 'bad') + '"' + (fp ? ' style="--pc:' + fp.color + '"' : '') + '>' +
        (fp ? (I.last.n > 1 ? 'El más rápido: ' : 'La adivina ') + '<b>' + esc(fp.name) + '</b> +' + I.last.res[fp.id] : 'Nadie la ha adivinado') + '</div>';
    }
    return topbar() + '<div class="dib-play"><div class="img-frame"><canvas id="imgCv" width="960" height="640"></canvas></div>' +
      '<article class="panel dib-side img-side" style="--lc:#ffd23f">' + top + opts +
      (ph === 'imgPlay' ? '<div class="bar"><i data-timer="phase"></i></div>' : '') + '</article></div>' + atriles(ph);
  }

  // ---------- Lo que ve cada móvil ----------
  function ranking() {
    const L = G.ladder;
    return G.players.slice()
      .sort((a, b) => (L ? (L[b.id] || 0) - (L[a.id] || 0) : 0) || b.score - a.score)
      .map((p) => ({ id: p.id, name: p.name, color: p.color, score: p.score, online: p.online, step: L ? L[p.id] || 0 : null }));
  }

  // Melodía o nota para el móvil de quien canta: la toca él si la tele no tiene sonido o si ha pulsado
  // «No la oigo». «on: false» solo ofrece el botón.
  function cueFor(p, notes, at, spb) {
    return !A.unlocked || p.cueOn ? { on: true, notes, spb, startIn: at - Date.now() } : { on: false };
  }
  function cueAsk(p) {
    const V = G.phase === 'ecoListen' ? G.eco : G.phase === 'notaListen' ? G.nota : null;
    if (!V || G.paused || V.cur !== p.id || p.cueOn) return;
    diag(pdev(p), 'noLaOigo', { phase: G.phase });
    p.cueOn = true; G.onEnd = null; // se repite desde el principio, ya también en su móvil
    if (V === G.eco) ecoListen(); else notaListen();
  }

  function view(p) {
    const D = G.duel, B = G.board;
    const v = {
      t: 'state', pk: G.pk, phase: G.phase, round: G.round, paused: G.paused, code,
      isHost: p === host(), me: { id: p.id, name: p.name, color: p.color, level: p.level, score: p.score, step: G.ladder ? G.ladder[p.id] || 0 : null },
      players: G.players.map((x) => ({ id: x.id, name: x.name, color: x.color, online: x.online, score: x.score }))
    };
    v.roundNo = roundNo(); v.roundsTotal = order().length;
    v.needSound = !!G.needSound;
    if (G.sense && (G.round === 8 || G.round === 9)) {
      v.sense = { kind: G.sense.kind, ready: G.sense.ready[p.id] || null, remain: remaining() };
      const S = G.stat, P = G.pulso;
      if (S && G.round === 8) v.stat = { count: S.count, alive: S.alive.includes(p.id), why: S.why[p.id] || null, stop: S.stop, winners: S.winners.map((id) => mini(byId(id))), bonus: S.bonus, moved: (S.lastMoved || []).map((id) => (byId(id) || {}).name) };
      if (P && G.round === 9) v.pulso = { playing: P.players.includes(p.id), remain: remaining(), res: P.scores[p.id] || null };
    }
    const Z = G.buzz;
    if (Z && G.round === 7) {
      const bz = byId(Z.buzzer);
      v.bz = { alive: Z.alive.includes(p.id), level: p.level, buzzer: mini(bz), isBuzzer: p.id === Z.buzzer, remain: remaining() };
      if (G.cur && G.cur.open && G.cur.open[p.level]) v.bz.openIn = G.paused ? null : G.cur.open[p.level] - Date.now();
      if (G.phase === 'buzzAnswer' && p.id === Z.buzzer && G.cur) v.bz.n = G.cur.levels[p.level].options.length;
      if (G.phase === 'buzzReveal' && Z.last) { const lp = byId(Z.last.id); v.bz.last = Object.assign({}, Z.last, { name: lp ? lp.name : '' }); }
      if (G.phase === 'buzzWinner') { v.bz.winners = Z.winners.map((id) => mini(byId(id))); v.bz.bonus = Z.bonus; }
    }
    if (G.phase === 'intro') { v.roundName = ROUNDS[G.round].name; v.rule = ROUNDS[G.round].rule; }
    if (G.mic && G.phase === 'micPrep') v.mic = { kind: G.mic.kind, ready: G.mic.ready[p.id] || null, remain: remaining() };
    const H = G.hum;
    if (H && G.round === 10 && H.hummer) {
      const isH = p.id === H.hummer, sg = QLS_HUMS[H.song];
      v.hum = { hummer: mini(byId(H.hummer)), isHummer: isH, remain: remaining(), n: H.opts.length, answer: H.answers[p.id] ? H.answers[p.id].c : null };
      if (isH && G.phase !== 'humReveal') v.hum.song = { t: sg.t, a: sg.a };
      if (G.phase === 'humReveal' && H.last) Object.assign(v.hum, { correct: H.correct, correctText: sg.t, mine: H.last.res[p.id], hum: H.last.hum, nOk: H.last.n });
    }
    const E = G.eco;
    if (E && G.round === 11) {
      const mine = p.id === E.cur, cp = byId(E.cur);
      v.eco = { mine, turn: cp ? cp.name : '', n: E.melody.length || E.n, take: E.take, remain: remaining(), best: E.best[p.id], played: E.done.includes(p.id), inGame: E.players.includes(p.id) };
      if (G.phase === 'ecoSing' && mine && !G.paused) Object.assign(v.eco, { melody: E.melody, startIn: E.t0 - Date.now(), noteMs: ECO_NOTE_MS, sent: E.score != null });
      if (G.phase === 'ecoListen' && mine && !G.paused) v.eco.cue = cueFor(p, E.melody, E.cueAt, ECO_SPB);
      if (G.phase === 'ecoResult' && E.last) Object.assign(v.eco, E.last);
      if (G.phase === 'ecoWinner') { const i = E.rank.findIndex((r) => r.id === p.id); v.eco.res = i >= 0 ? Object.assign({ pos: i + 1 }, E.rank[i]) : null; }
    }
    const N = G.nota;
    if (N && G.round === 12) {
      const cp = byId(N.cur);
      v.nota = { playing: p.id === N.cur, inGame: N.players.includes(p.id), turn: cp ? cp.name : '', mySecs: N.res[p.id], take: N.take, target: N.target, remain: remaining() };
      if (G.phase === 'notaListen' && p.id === N.cur && !G.paused) v.nota.cue = cueFor(p, [N.target], N.cueAt, 2.6);
      if (G.phase === 'notaSing' && !G.paused) Object.assign(v.nota, { startIn: N.t0 - Date.now(), max: NOTA_MAX, done: N.res[p.id] != null });
      if (G.phase === 'notaResult') { const i = N.rank.findIndex((r) => r.id === p.id); v.nota.res = i >= 0 ? Object.assign({ pos: i + 1 }, N.rank[i]) : null; }
    }
    const Rz = G.risa;
    if (Rz && G.round === 14 && Rz.cur) {
      const j = byId(Rz.cur.j), vv = byId(Rz.cur.v);
      v.risa = { role: p.id === Rz.cur.j ? 'joker' : p.id === Rz.cur.v ? 'victim' : 'watch', joker: mini(j), victim: mini(vv), take: Rz.take, remain: remaining(), self: Rz.cur.j === Rz.cur.v };
      if (G.phase === 'risaResult' && Rz.last) v.risa.last = { laughed: Rz.last.laughed, win: Rz.last.win, pts: RISA_PTS };
    }
    const Db = G.dib;
    if (Db && G.round === 15) {
      const cp = byId(Db.cur);
      v.dib = { drawer: mini(cp), isDrawer: !!cp && p.id === Db.cur, take: Db.take, remain: remaining(), n: Db.opts.length, answer: Db.answers[p.id] ? Db.answers[p.id].c : null };
      if (v.dib.isDrawer && G.phase !== 'dibReveal') v.dib.word = Db.word;
      if (G.phase === 'dibReveal' && Db.last) Object.assign(v.dib, { correct: Db.correct, word: Db.word, mine: Db.last.res[p.id], pen: Db.last.pen, nOk: Db.last.n });
      if (G.phase === 'dibAward' && Db.award) v.dib.award = { pts: DIB_BEST, wins: Db.award.wins.map((i) => mini(byId(Db.gallery[i].id))).filter(Boolean), mine: Db.award.wins.some((i) => Db.gallery[i].id === p.id) };
    }
    const I = G.img;
    if (I && G.round === 16) {
      v.img = { no: I.i + 1, total: IMG_N, n: I.opts.length, remain: remaining(), dur: IMG_PLAY, answer: I.answers[p.id] ? I.answers[p.id].c : null };
      if (G.phase === 'imgReveal' && I.last) Object.assign(v.img, { correct: I.correct, word: I.cur.t, mine: I.last.res[p.id], first: I.last.first === p.id });
    }
    const S2 = G.asc;
    if (S2 && G.round === 13) {
      const cp = byId(S2.cur);
      v.asc = { playing: p.id === S2.cur, inGame: S2.players.includes(p.id), turn: cp ? cp.name : '', mine: S2.res[p.id] || null, take: S2.take, remain: remaining() };
      if (G.phase === 'ascCal') v.asc.calEnd = remaining();
      if (G.phase === 'ascPlay' && !G.paused) Object.assign(v.asc, { walls: S2.walls, hole: S2.hole, wt: S2.wt, v: S2.v, L: S2.L, startIn: S2.t0 - Date.now(), max: ASC_MAX, done: !!S2.res[p.id] });
      if (G.phase === 'ascResult') { const i = S2.rank.findIndex((r) => r.id === p.id); v.asc.res = i >= 0 ? Object.assign({ pos: i + 1 }, S2.rank[i]) : null; }
    }
    const K = G.kara;
    if (K && G.round === 6 && K.singer) {
      const sg = QLS_SONGS.get(K.song);
      v.kara = { singer: mini(byId(K.singer)), isSinger: p.id === K.singer, song: K.song, title: sg.t, take: K.take, remain: remaining(),
        startIn: G.phase === 'karaSing' && !G.paused ? K.t0 - Date.now() : null, score: K.score, pct: K.pct, nomic: K.nomic };
    }
    const l = levelFor(p);
    if ((G.phase === 'question' || G.phase === 'reveal') && G.cur) {
      v.cat = G.cur.cat;
      if (l) {
        const L = G.cur.levels[l];
        v.q = { n: L.options.length, level: l, choice: p.answer,
          remain: G.paused ? Math.max(0, L.deadline - G.cur.pausedAt) : Math.max(0, L.deadline - Date.now()), total: L.total };
        if (G.phase === 'reveal') { v.q.correct = L.correct; v.q.correctText = L.options[L.correct]; }
      }
    }
    if (G.phase === 'vote' && G.cur) {
      v.cat = G.cur.cat;
      v.vote = { chosen: p.vote, remain: remaining(), options: online().filter((x) => x !== p).map(mini) };
    }
    if (G.phase === 'reveal' && p.last) {
      const t = p.last.vote && byId(p.last.vote);
      v.result = Object.assign({}, p.last, { voteName: t ? t.name : null });
    }
    if (D && G.round === 3 && D.challenger) {
      v.duel = { a: mini(byId(D.challenger)), b: mini(byId(D.rival)), cat: D.cat, bet: D.bets[p.id] || null,
        isDuelist: p.id === D.challenger || p.id === D.rival, remain: remaining() };
      if (G.phase === 'duelPick') {
        v.duel.isChallenger = p.id === D.challenger;
        v.duel.rivals = online().filter((x) => x.id !== D.challenger).map(mini);
        v.duel.cats = D.cats;
      }
      if (G.phase === 'duelResult') {
        const w = byId(D.winner);
        Object.assign(v.duel, { okA: D.stats[D.challenger].ok, okB: D.stats[D.rival].ok, winner: w ? w.name : null });
      }
    }
    if (B && G.round === 4) {
      const ch = byId(B.chooser);
      v.board = { chooser: mini(ch), isChooser: p.id === B.chooser, remain: remaining(),
        cells: B.cells.map((c, i) => ({ i, cat: short(c.cat), value: c.value, used: c.used })), cats: B.cats.map(short) };
      if (B.cell != null) { const c = B.cells[B.cell]; v.board.cell = { cat: c.cat, value: c.value, surprise: c.surprise }; }
      if (G.phase === 'swapPick') v.board.swapOptions = swapTargets().map((x) => Object.assign(mini(x), { score: x.score }));
      if (G.phase === 'swapDone') v.swapInfo = G.swapInfo;
    }
    if (G.phase === 'scores' || G.phase === 'final' || G.phase === 'ladder') v.ranking = ranking();
    if (G.phase === 'final') v.champion = G.champion;
    return v;
  }

  function sync() { for (const p of G.players) if (p.online && p.cid) room.send(p.cid, view(p)); }
  setInterval(() => { if (G.onEnd) sync(); }, 3000);

  // ---------- Dibujo ----------
  function atriles(mode) {
    const ps = G.players.filter((p) => p.online || G.phase !== 'lobby');
    if (!ps.length) return '<div class="atriles empty">Aún no hay concursantes. Escanea el código con el móvil para entrar.</div>';
    const D = G.duel, B = G.board;
    return '<div class="atriles' + (ps.length > 8 ? ' many' : '') + '">' + ps.map((p) => {
      let status = '', dim = false;
      const inQ = G.cur && G.cur.parts.includes(p.id);
      if (mode === 'question') {
        if (!inQ) { dim = true; status = D && D.bets[p.id] ? '<span>Apuesta ' + D.bets[p.id].amt + '</span>' : '<span>Mirando</span>'; }
        else status = p.answer !== null ? '<b class="ok">Respondido</b>' : '<span>Pensando…</span>';
      } else if (mode === 'vote') status = p.vote ? '<b class="ok">Ha votado</b>' : '<span>Votando…</span>';
      else if (mode === 'duelBet') {
        if (p.id === D.challenger || p.id === D.rival) status = '<b class="gold">En duelo</b>';
        else status = D.bets[p.id] ? '<b class="ok">Ha apostado</b>' : '<span>Apostando…</span>';
      } else if (mode === 'reveal' && p.last) {
        if (!p.last.part) { dim = true; status = '<span>Mirando</span>'; }
        else if (G.round === 5) status = p.last.correct ? '<b class="ok">¡Sube!</b>' : '<b class="bad">' + (p.last.choice === null ? 'Sin respuesta' : 'Falla') + '</b>';
        else status = p.last.correct ? '<b class="ok">+' + p.last.pts + '</b>' : '<b class="bad">' + (p.last.choice === null ? 'Sin respuesta' : 'Falla') + '</b>';
        if (G.round === 2 && p.last.vote) {
          const t = byId(p.last.vote);
          status += '<small class="' + (p.last.voteOk ? 'ok' : 'bad') + '">Votó a ' + esc(t ? t.name : '?') + (p.last.voteOk ? ' · +75' : '') + '</small>';
        }
      } else if (mode === 'lobby') status = '<span class="lvl" style="--lc:' + LEVELS[p.level].color + '">' + LEVELS[p.level].name + '</span>';
      else if (mode === 'boardPick' && B && p.id === B.chooser) status = '<b class="gold">Elige casilla</b>';
      else if ((G.round === 8 || G.round === 9) && mode === 'sensePrep' && G.sense) {
        const r = G.sense.ready[p.id];
        status = r === 'ok' ? '<b class="ok">Listo</b>' : r === 'no' ? '<b class="bad">Sin sensor</b>' : '<span>Preparando…</span>';
      }
      else if (G.round === 8 && G.stat && mode.startsWith('stat')) {
        const S = G.stat;
        if (S.out.includes(p.id)) { dim = true; status = '<b class="bad">' + (S.why[p.id] === 'sin sensor' ? 'Sin sensor' : 'Eliminado') + '</b>'; }
        else if (mode === 'statFreeze' && S.pend.includes(p.id)) status = '<b class="bad">¡Se ha movido!</b>';
        else if (mode === 'statWinner') status = '<b class="ok">+' + S.bonus + '</b>';
        else status = '<b class="ok">En pie</b>';
      }
      else if (G.round === 7 && G.buzz && ['buzz', 'buzzAnswer', 'buzzReveal', 'buzzWinner'].includes(mode)) {
        const Z = G.buzz;
        if (Z.out.includes(p.id)) { dim = true; status = '<b class="bad">Eliminado</b>'; }
        else if (p.id === Z.buzzer && mode === 'buzzAnswer') status = '<b class="gold">Responde</b>';
        else if (mode === 'buzzWinner') status = Z.winners.includes(p.id) ? '<b class="ok">+' + Z.bonus + '</b>' : '';
        else status = '<span>' + (LEVELS[p.level] ? LEVELS[p.level].name : '') + '</span>';
      }
      else if (mode === 'micPrep' && G.mic) {
        const r = G.mic.ready[p.id];
        status = r === 'ok' ? '<b class="ok">Micro listo</b>' : r === 'no' ? '<b class="bad">Sin micro</b>' : '<span>Preparando…</span>';
      }
      else if (G.round === 10 && G.hum && ['humPrep', 'humPlay', 'humReveal'].includes(mode)) {
        const H = G.hum;
        if (p.id === H.hummer) status = mode === 'humReveal' ? '<b class="' + (H.last.hum > 0 ? 'ok' : 'bad') + '">' + (H.last.hum > 0 ? '+' : '') + H.last.hum + '</b>' : '<b class="gold">Tararea</b>';
        else if (mode === 'humPlay') status = H.answers[p.id] ? '<b class="ok">Respondido</b>' : '<span>Pensando…</span>';
        else if (mode === 'humReveal') { const r = H.last.res[p.id]; status = r ? '<b class="ok">+' + r + '</b>' : '<b class="bad">' + (r === 0 ? 'Falla' : 'Sin respuesta') + '</b>'; }
        else status = '<span>Atento</span>';
      }
      else if (G.round === 15 && G.dib && mode.startsWith('dib')) {
        const Db = G.dib;
        if (mode === 'dibAward') status = Db.award && Db.award.wins.some((i) => Db.gallery[i].id === p.id) ? '<b class="ok">+' + DIB_BEST + '</b>' : '';
        else if (p.id === Db.cur) status = mode === 'dibReveal' ? (Db.last.pen ? '<b class="bad">' + Db.last.pen + '</b>' : '<b class="ok">Salvado</b>') : '<b class="gold">Dibuja</b>';
        else if (mode === 'dibPlay') status = Db.answers[p.id] ? '<b class="ok">Respondido</b>' : '<span>Pensando…</span>';
        else if (mode === 'dibReveal') { const r = Db.last.res[p.id]; status = r > 0 ? '<b class="ok">+' + r + '</b>' : r ? '<b class="bad">' + r + '</b>' : '<b class="bad">Sin respuesta</b>'; }
        else status = '<span>Atento</span>';
      }
      else if (G.round === 16 && G.img && mode.startsWith('img')) {
        const I = G.img, r = mode === 'imgReveal' ? I.last.res[p.id] : null;
        if (mode === 'imgPlay') status = I.answers[p.id] ? '<b class="ok">Respondido</b>' : '<span>Mirando…</span>';
        else if (mode === 'imgReveal') status = r ? '<b class="ok">+' + r + '</b>' : '<b class="bad">' + (r === 0 ? 'Falla' : 'Sin respuesta') + '</b>';
        else status = '<span>Atento</span>';
      }
      else if (G.round === 11 && G.eco && mode.startsWith('eco')) {
        const E = G.eco;
        if (!E.players.includes(p.id)) { dim = true; status = '<b class="bad">Sin micro</b>'; }
        else if (p.id === E.cur) status = '<b class="gold">' + (mode === 'ecoListen' ? 'Escuchando' : mode === 'ecoSing' ? 'Cantando' : 'Su turno') + '</b>';
        else if (E.done.includes(p.id)) status = '<b class="ok">' + (E.best[p.id] || 0) + ' notas</b>';
        else { dim = true; status = '<span>Espera turno</span>'; }
      }
      else if ((G.round === 12 && G.nota && mode.startsWith('nota')) || (G.round === 13 && G.asc && mode.startsWith('asc'))) {
        const pl = (G.round === 12 ? G.nota : G.asc).players;
        if (!pl.includes(p.id)) { dim = true; status = '<b class="bad">Sin micro</b>'; }
        else if (G.round === 12) {
          const N = G.nota;
          if (p.id === N.cur) status = '<b class="gold">' + (mode === 'notaSing' ? 'Cantando' : 'Su turno') + '</b>';
          else if (N.res[p.id] != null) status = '<b class="ok">' + N.res[p.id].toFixed(1).replace('.', ',') + ' s</b>';
          else { dim = true; status = '<span>Espera turno</span>'; }
        } else {
          const Q = G.asc, r = Q.res[p.id];
          if (p.id === Q.cur && !(mode === 'ascShow')) status = '<b class="gold">' + (mode === 'ascPlay' ? 'En marcha' : mode === 'ascCal' ? 'Calibrando' : 'Su turno') + '</b>';
          else if (r) status = '<b class="ok">' + (r.time != null ? r.time.toFixed(1).replace('.', ',') + ' s' : 'No llega') + '</b>';
          else { dim = true; status = '<span>Espera turno</span>'; }
        }
      }
      else if (mode === 'karaPrep' && G.kara) {
        const r = G.kara.results.find((x) => x.id === p.id);
        status = p.id === G.kara.singer ? '<b class="gold">Al micro</b>' : r ? '<b class="ok">+' + r.score + '</b>' : '<span>Espera turno</span>';
      }
      const isHost = p === host() ? '<i class="crown">👑 Anfitrión</i>' : '';
      const steps = G.ladder ? '<div class="mini-ladder">' + Array.from({ length: 10 }, (_, k) => '<i' + (k < (G.ladder[p.id] || 0) ? ' class="on"' : '') + '></i>').join('') + '</div>' : '';
      return '<div class="atril' + (p.online ? '' : ' off') + (dim ? ' dim' : '') + (mode === 'lobby' ? ' pick' : '') + '" style="--pc:' + p.color + '"' + (mode === 'lobby' ? ' data-act="host:' + esc(p.id) + '"' : '') + '>' + avatar(p) + isHost +
        '<div class="atril-name">' + esc(p.name) + '</div>' +
        (mode === 'lobby' ? '' : '<div class="atril-score">' + (G.ladder ? (G.ladder[p.id] || 0) + '<small>/10</small>' : p.score) + '</div>') + steps +
        '<div class="atril-status">' + status + '</div></div>';
    }).join('') + '</div>';
  }

  function topbar() {
    const R = ROUNDS[G.round];
    let info = '';
    if (G.round === 1 || G.round === 2) info = 'Pregunta ' + Math.min(G.qIndex + (G.phase === 'reveal' ? 0 : 1), G.round === 1 ? 8 : 6) + ' de ' + (G.round === 1 ? 8 : 6);
    else if (G.round === 3 && G.duel) info = 'Duelo ' + Math.min(G.duel.n + (G.phase === 'duelResult' ? 0 : 1), G.duel.total) + ' de ' + G.duel.total + (G.phase === 'question' || G.phase === 'reveal' ? ' · Pregunta ' + Math.min(G.duel.q + 1, 3) + ' de 3' : '');
    else if (G.round === 4 && G.board) info = 'Quedan ' + G.board.cells.filter((c) => !c.used).length + ' casillas';
    else if (G.round === 5) info = 'Pregunta ' + Math.max(1, G.qIndex + (G.phase === 'question' ? 1 : 0));
    else if (G.round === 8 && G.stat) info = 'Quedan ' + G.stat.alive.length + ' · Parada ' + Math.max(1, G.stat.stop);
    else if (G.round === 7 && G.buzz) info = 'Quedan ' + G.buzz.alive.length + ' · Pregunta ' + Math.max(1, G.buzz.q);
    else if (G.round === 10 && G.hum) info = 'Turno ' + Math.min(G.hum.i + 1, G.hum.order.length) + ' de ' + G.hum.order.length;
    else if (G.round === 11 && G.eco) info = 'Turno ' + Math.min(G.eco.i + 1, G.eco.order.length) + ' de ' + G.eco.order.length + (G.eco.cur ? ' · Melodía de ' + G.eco.n + ' notas' : '');
    else if (G.round === 15 && G.dib) info = G.phase === 'dibAward' ? 'Premio al dibujo más claro' : 'Turno ' + Math.min(G.dib.i + 1, G.dib.order.length) + ' de ' + G.dib.order.length;
    else if (G.round === 16 && G.img) info = 'Imagen ' + Math.min(G.img.i + 1, IMG_N) + ' de ' + IMG_N;
    else if (G.round === 14 && G.risa) info = 'Turno ' + Math.min(G.risa.i + 1, G.risa.pairs.length) + ' de ' + G.risa.pairs.length;
    else if (G.round === 13 && G.asc) info = 'Turno ' + Math.min(G.asc.i + 1, G.asc.order.length) + ' de ' + G.asc.order.length;
    else if (G.round === 12 && G.nota) info = 'Turno ' + Math.min(G.nota.i + 1, G.nota.order.length) + ' de ' + G.nota.order.length;
    else if (G.round === 6 && G.kara) info = 'Cantante ' + G.kara.done.length + ' de ' + (G.kara.done.length + online().filter((p) => !G.kara.done.includes(p.id)).length);
    if (G.ensayo) return '<header class="topbar"><div class="brand">¿Quién lo sabe?</div><div class="round">Ensayo de canciones</div></header>';
    return '<header class="topbar"><div class="brand">¿Quién lo sabe?</div><div class="round">Ronda ' + roundNo() + ' · ' + R.name +
      (info ? ' <span>' + info + '</span>' : '') + '</div></header>';
  }

  function qrSvg(text) { const qr = qrcode(0, 'M'); qr.addData(text); qr.make(); return qr.createSvgTag({ cellSize: 10, margin: 2, scalable: true }); }
  function buttons(list) {
    return '<div class="tv-buttons">' + list.map((b) => '<button class="focusable' + (b.primary ? ' primary' : '') + '" data-act="' + b.act + '"' + (b.disabled ? ' disabled' : '') + '>' + b.label + '</button>').join('') + '</div>';
  }
  const nameTag = (p) => p ? '<span class="tag" style="--pc:' + p.color + '">' + esc(p.name) + '</span>' : '';
  const timerBar = () => '<div class="bar big"><i data-timer="phase"></i></div>';

  function renderQuestion(ph) {
    const ls = Object.keys(G.cur.levels);
    let chip = esc(G.cur.cat);
    if (G.round === 4) chip += ' · ' + G.cur.value + (G.cur.double ? ' × 2' : '');
    if (G.round === 3) chip = esc(G.duel && byId(G.duel.challenger) ? byId(G.duel.challenger).name : '') + ' vs ' + esc(G.duel && byId(G.duel.rival) ? byId(G.duel.rival).name : '') + ' · ' + esc(G.cur.cat);
    return topbar() + '<div class="cat-chip' + (G.cur.double ? ' hot' : '') + '">' + chip + '</div><div class="panels n' + ls.length + '">' + ls.map((l) => {
      const L = G.cur.levels[l];
      return '<article class="panel" style="--lc:' + LEVELS[l].color + '"><div class="panel-head"><span class="lvl">' + LEVELS[l].name + '</span>' +
        (ph === 'question' ? '<span class="secs" data-secs="' + l + '"></span>' : '') + '</div>' +
        '<h2 class="qtext">' + esc(L.text) + '</h2><ul class="opts">' + L.options.map((o, i) => {
          const st = ph === 'reveal' ? (i === L.correct ? ' right' : ' wrong') : '';
          return '<li class="opt' + st + '" style="--oc:' + OPT_COLORS[i] + '"><b>' + LETTERS[i] + '</b><span>' + esc(o) + '</span></li>';
        }).join('') + '</ul>' + (ph === 'question' ? '<div class="bar"><i data-timer="' + l + '"></i></div>' : '') + '</article>';
    }).join('') + '</div>' + atriles(ph);
  }

  function renderBuzz(ph) {
    const Z = G.buzz, ls = Object.keys(G.cur.levels), bz = byId(Z.buzzer), last = Z.last || {};
    let banner = '';
    if (ph === 'buzzAnswer' && bz) banner = '<div class="buzz-banner" style="--pc:' + bz.color + '">Responde <b>' + esc(bz.name) + '</b></div>';
    if (ph === 'buzzReveal') {
      const lp = byId(last.id);
      banner = last.nobody ? '<div class="buzz-banner">Nadie ha pulsado</div>' :
        '<div class="buzz-banner ' + (last.correct ? 'ok' : 'bad') + '" style="--pc:' + (lp ? lp.color : '#fff') + '"><b>' + esc(lp ? lp.name : '') + '</b> ' + (last.correct ? 'acierta · +100' : (last.choice === null ? 'no responde' : 'falla') + ' · eliminado') + '</div>';
    }
    return topbar() + (banner ? '' : '<div class="cat-chip">' + esc(G.cur.cat) + '</div>') + '<div class="panels n' + ls.length + ' buzzp">' + ls.map((l) => {
      const L = G.cur.levels[l];
      const active = ph === 'buzzAnswer' ? (bz && bz.level === l) : ph === 'buzzReveal' && !last.nobody ? last.level === l : true;
      const showRight = ph === 'buzzReveal' && (last.nobody || (last.correct && last.level === l));
      return '<article class="panel' + (active ? '' : ' faded') + '" style="--lc:' + LEVELS[l].color + '"><div class="panel-head"><span class="lvl">' + LEVELS[l].name + '</span>' +
        (ph === 'buzz' ? '<span class="lock" data-open="' + l + '"></span>' : '') + '</div>' +
        '<h2 class="qtext">' + esc(L.text) + '</h2><ul class="opts">' + L.options.map((o, i) => {
          let st = '';
          if (showRight) st = i === L.correct ? ' right' : ' wrong';
          else if (ph === 'buzzReveal' && last.level === l && last.choice === i) st = ' picked-bad';
          return '<li class="opt' + st + '" style="--oc:' + OPT_COLORS[i] + '"><b>' + LETTERS[i] + '</b><span>' + esc(o) + '</span></li>';
        }).join('') + '</ul></article>';
    }).join('') + '</div>' + banner + '<div class="buzz-timer">' + (ph !== 'buzzReveal' ? timerBar() : '') + '</div>' + atriles(ph);
  }


  function renderHum(ph) {
    const H = G.hum, hp = byId(H.hummer);
    if (ph === 'humPrep') {
      return topbar() + '<div class="center-stage"><div class="cat-label">Le toca tararear a</div><div class="cat-big" style="color:' + (hp ? hp.color : '#fff') + '">' + esc(hp ? hp.name : '') + '</div>' +
        '<p>Mira tu móvil sin que lo vean los demás. Solo vale «na, na, na»: nada de letra, de gestos ni de pistas.</p>' + timerBar() + '</div>' + atriles(ph);
    }
    const opts = H.opts.map((id) => QLS_HUMS[id]);
    let banner = '';
    if (ph === 'humReveal') {
      const L = H.last;
      banner = '<div class="buzz-banner ' + (L.n ? 'ok' : 'bad') + '" style="--pc:' + (hp ? hp.color : '#fff') + '">' +
        (L.n ? (L.n === 1 ? 'Un acierto' : L.n + ' aciertos') + ' · <b>' + esc(hp ? hp.name : '') + '</b> +' + L.hum : 'Nadie la adivina · <b>' + esc(hp ? hp.name : '') + '</b> ' + L.hum) + '</div>';
    }
    return topbar() + '<div class="hum-head">' + nameTag(hp) + (ph === 'humPlay' ? ' está tarareando… ¿qué canción es?' : ' tarareaba…') + '</div>' +
      '<div class="panels n1 hum-panel"><article class="panel" style="--lc:#ffd23f"><ul class="opts">' + opts.map((s, i) => {
        const st = ph === 'humReveal' ? (i === H.correct ? ' right' : ' wrong') : '';
        return '<li class="opt' + st + '" style="--oc:' + OPT_COLORS[i] + '"><b>' + LETTERS[i] + '</b><span>' + esc(s.t) + ' <small>' + esc(s.a) + '</small></span></li>';
      }).join('') + '</ul>' + (ph === 'humPlay' ? '<div class="bar"><i data-timer="phase"></i></div>' : '') + '</article></div>' + banner + atriles(ph);
  }

  // Pantalla «le toca a…» para los retos por turnos.
  function turnCard(p, kicker, sub) {
    return '<div class="cat-label">' + kicker + '</div><div class="cat-big" style="color:' + p.color + '">' + esc(p.name) + '</div><p class="stat-sub">' + sub + '</p>';
  }
  function rankList(title, rows, cell) {
    return topbar() + '<div class="scores pulso-res"><h1>' + title + '</h1><ol class="rank' + (rows.length > 8 ? ' many' : '') + '">' + rows.map((r, i) => {
      const p = byId(r.id) || { name: '?', color: '#fff' };
      return '<li style="--pc:' + p.color + '"><span class="pos">' + (i + 1) + '</span><span class="nm">' + avatar(p, 'sm') + esc(p.name) + '</span>' + cell(r) + '</li>';
    }).join('') + '</ol></div>';
  }
  function renderEco(ph) {
    const E = G.eco, cp = byId(E.cur) || { name: '?', color: '#fff' };
    if (ph === 'ecoWinner') return rankList('El eco', E.rank, (r) => '<span class="track eco-track">' + Array.from({ length: ECO_MAX }, (_, k) => '<i class="' + (k < r.n ? 'on' : '') + '"></i>').join('') + '</span><span class="pts">' + r.n + ' notas · +' + r.pts + '</span>');
    let mid = '';
    const who = '<span style="color:' + cp.color + '">' + esc(cp.name) + '</span>';
    if (ph === 'ecoTurn') mid = turnCard(cp, 'Le toca a', 'Escucha la melodía y repítela cantando. Empezamos con ' + ECO_MIN + ' notas.');
    else if (ph === 'ecoListen') mid = '<div class="stat-word dance">¡Escucha!</div><div class="eco-dots">' + E.melody.map(() => '<i></i>').join('') + '</div><p class="stat-sub">Melodía de ' + E.melody.length + ' notas para ' + who + '</p>';
    else if (ph === 'ecoSing') mid = '<div class="stat-word freeze" id="ecoWord">Preparados…</div><div class="eco-dots sing">' + E.melody.map((_, i) => '<i class="' + (i < E.marks.length ? (E.marks[i] ? 'good' : 'bad') : i === E.marks.length && Date.now() >= E.t0 ? 'cur' : '') + '"></i>').join('') + '</div><p class="stat-sub">Canta, ' + who + ', nota a nota: «la… la… la…»</p>';
    else if (ph === 'ecoResult') {
      const L = E.last;
      const dots = '<div class="eco-dots">' + L.marks.concat(Array(Math.max(0, L.n - L.marks.length)).fill(false)).map((x) => '<i class="' + (x ? 'good' : 'bad') + '"></i>').join('') + '</div>';
      mid = L.ok ? '<div class="stat-word small">¡Perfecto! ' + L.good + ' de ' + L.n + '</div>' + dots + '<p class="stat-sub">' + (L.more ? who + ' pasa a ' + (L.n + 1) + ' notas' : who + ' completa la melodía más larga') + '</p>'
        : '<div class="stat-word small">' + L.good + ' de ' + L.n + ' notas</div>' + dots + '<p class="stat-sub">' + who + ' se queda en ' + (E.best[E.cur] || 0) + ' notas</p>';
    }
    return topbar() + '<div class="center-stage stat ' + ph + '">' + mid + '</div>' + atriles(ph);
  }

  function renderNota(ph) {
    const N = G.nota, cp = byId(N.cur) || { name: '?', color: '#fff' };
    if (ph === 'notaResult') return rankList('Aguanta la nota', N.rank, (r) => '<span class="track"><i style="width:' + Math.max(3, Math.round(100 * r.secs / (NOTA_MAX / 1000))) + '%"></i></span><span class="pts">' + r.secs.toFixed(1).replace('.', ',') + ' s · +' + r.pts + '</span>');
    if (ph === 'notaTurn') return topbar() + '<div class="center-stage stat">' + turnCard(cp, 'Le toca a', 'Escucha la nota y aguántala todo lo que puedas.') + '</div>' + atriles(ph);
    if (ph === 'notaShow') {
      const s = N.res[N.cur] || 0;
      return topbar() + '<div class="center-stage stat"><div class="cat-label" style="color:' + cp.color + '">' + esc(cp.name) + '</div><div class="kara-score">' + s.toFixed(1).replace('.', ',') + ' s</div></div>' + atriles(ph);
    }
    const head = ph === 'notaListen' ? '¡Escucha la nota!' : '¡Cántala y aguanta!';
    return topbar() + '<div class="pulso-head">' + head + '</div><div class="nota-bars solo"><div class="nbar" style="--pc:' + cp.color + '"><span class="nm">' + esc(cp.name) +
      '</span><span class="track"><i data-nota="' + esc(cp.id) + '"></i></span><span class="secs" data-notas="' + esc(cp.id) + '">0,0 s</span></div></div>' + atriles(ph);
  }

  function renderAsc(ph) {
    const S = G.asc, cp = byId(S.cur) || { name: '?', color: '#fff' };
    if (ph === 'ascResult') return rankList('El ascensor', S.rank, (r) => '<span class="track"><i style="width:' + Math.max(3, Math.round(100 * r.x / S.L)) + '%"></i></span><span class="pts">' + (r.time != null ? r.time.toFixed(1).replace('.', ',') + ' s' : 'No llega') + ' · +' + r.pts + '</span>');
    if (ph === 'ascTurn') return topbar() + '<div class="center-stage stat">' + turnCard(cp, 'Le toca a', 'Primero calibra tu voz y luego cruza los túneles. Gana el tiempo más bajo.') + '</div>' + atriles(ph);
    if (ph === 'ascShow') {
      const r = S.res[S.cur] || {};
      return topbar() + '<div class="center-stage stat"><div class="cat-label" style="color:' + cp.color + '">' + esc(cp.name) + '</div><div class="kara-score">' + (r.time != null ? r.time.toFixed(1).replace('.', ',') + ' s' : 'No llega') + '</div></div>' + atriles(ph);
    }
    const head = ph === 'ascCal' ? esc(cp.name) + ': canta grave y luego agudo, como te diga tu móvil' : 'Sube con la voz aguda, baja con la grave… ¡y cruza los túneles!';
    return topbar() + '<div class="pulso-head">' + head + '</div><canvas id="ascCv" width="1760" height="560"></canvas>' + atriles(ph);
  }


  // Pantalla «Configura tu concurso» (desde la sala): incluir, quitar y ordenar los retos.
  // Cada fila lleva data-row y data-col para moverse con las flechas del mando como en una tabla.
  function renderCfg() {
    const n = online().length, list = planFor(n);
    const tag = (t, cls) => '<span class="cfg-tag' + (cls ? ' ' + cls : '') + '">' + t + '</span>';
    const rows = G.plan.map((x, i) => {
      const R = ROUNDS[x.n], K = QLS.KINDS[R.kind] || QLS.KINDS.q;
      const skip = x.on && n > 0 && R.min > n;
      const pos = x.on && !skip ? list.indexOf(x.n) + 1 : '';
      return '<li class="cfg-row' + (x.on ? ' on' : ' off') + (skip ? ' skip' : '') + '">' +
        '<span class="cfg-pos">' + (pos || (x.on ? '—' : '✕')) + '</span><span class="cfg-ico">' + (R.how ? R.how[0][0] : K.ico) + '</span>' +
        '<span class="cfg-txt"><b>' + esc(R.name) + '</b><span class="cfg-tags">' + tag(K.ico + ' ' + K.name, 'k-' + R.kind) +
        (R.min >= 3 ? tag('👥 3 o más', 'min3') : '') + (skip ? tag('Se salta: sois ' + n, 'skipt') : '') + '</span></span>' +
        '<button class="focusable cfg-tog" data-act="cfgon:' + i + '" data-row="' + i + '" data-col="0">' + (x.on ? '✓ Dentro' : 'Fuera') + '</button>' +
        '<button class="focusable cfg-mv" data-act="cfgmv:' + i + ':-1" data-row="' + i + '" data-col="1" aria-label="Subir"' + (i === 0 ? ' disabled' : '') + '>▲</button>' +
        '<button class="focusable cfg-mv" data-act="cfgmv:' + i + ':1" data-row="' + i + '" data-col="2" aria-label="Bajar"' + (i === G.plan.length - 1 ? ' disabled' : '') + '>▼</button></li>';
    }).join('');
    const nb = G.plan.length;
    const btn = (act, label, col, primary) => '<button class="focusable' + (primary ? ' primary' : '') + '" data-act="' + act + '" data-row="' + nb + '" data-col="' + col + '">' + label + '</button>';
    const sum = n ? 'Con <b>' + n + '</b> concursante' + (n === 1 ? '' : 's') + ' se jugarán <b>' + list.length + '</b> retos.' :
      'Se jugarán <b>' + G.plan.filter((x) => x.on).length + '</b> retos (los marcados «3 o más» se saltan si jugáis 2).';
    return '<div class="cfg"><header class="cfg-head"><h1>Configura tu concurso</h1><p>Elige qué retos entran y en qué orden. La partida seguirá exactamente esta lista.</p></header>' +
      '<ol class="cfg-list" style="grid-template-rows:repeat(' + Math.ceil(G.plan.length / 2) + ',1fr)">' + rows + '</ol>' +
      '<footer class="cfg-foot"><p class="cfg-sum">' + sum + '</p><div class="tv-buttons">' + btn('cfgdone', 'Listo', 0, true) + btn('cfgall', 'Todos dentro', 1) +
      btn('cfgq', 'Solo preguntas', 2) + btn('cfgreset', 'Orden original', 3) + '</div></footer></div>';
  }
  function cfgAct(a) {
    const [cmd, i, d] = a.split(':'), k = +i;
    let focus = null;
    if (cmd === 'cfg') { G.cfg = true; focusIndex = 0; render(); return; }
    if (cmd === 'cfgdone') { G.cfg = false; focusIndex = 0; render(); return; }
    if (cmd === 'cfgon' && G.plan[k]) { G.plan[k].on = !G.plan[k].on; focus = [k, 0]; }
    else if (cmd === 'cfgmv') {
      const j = k + (+d);
      if (!G.plan[k] || !G.plan[j]) return;
      [G.plan[k], G.plan[j]] = [G.plan[j], G.plan[k]];
      focus = [j, j === 0 || j === G.plan.length - 1 ? (+d < 0 ? 2 : 1) : (+d < 0 ? 1 : 2)];
    }
    else if (cmd === 'cfgall') { G.plan.forEach((x) => { x.on = true; }); focus = [G.plan.length, 1]; }
    else if (cmd === 'cfgq') { G.plan.forEach((x) => { x.on = ROUNDS[x.n].kind === 'q'; }); focus = [G.plan.length, 2]; }
    else if (cmd === 'cfgreset') { G.plan = QLS.DEFAULT_PLAN.map((n) => ({ n, on: true })); focus = [G.plan.length, 3]; }
    savePlan(); render(); sync();
    if (focus) focusRC(focus[0], focus[1]);
  }
  function focusRC(r, c) {
    const f = focusables();
    let el = null, best = 99;
    f.forEach((x) => { if (+x.dataset.row === r) { const dc = Math.abs(+x.dataset.col - c); if (dc < best) { best = dc; el = x; } } });
    if (!el) return false;
    focusIndex = f.indexOf(el); applyFocus(); return true;
  }

  function render() {
    let h = '';
    const ph = G.phase, D = G.duel, B = G.board;
    if (ph === 'lobby' && G.cfg && !G.test) {
      h = renderCfg();
    } else if (ph === 'lobby') {
      const url = joinUrl(), n = online().length, nr = planFor(n).length, on = G.plan.filter((x) => x.on).length;
      h = '<div class="lobby"><section class="lobby-left"><h1 class="logo">¿Quién lo sabe?</h1>' +
        (G.test ? '<div class="test-banner"><small>Modo pruebas</small><b>' + esc(ROUNDS[G.test].name) + '</b>' + (G.testMsg ? '<em>' + esc(G.testMsg) + '</em>' : '') + '</div>'
          : '<p class="tagline">El concurso de casa. La tele hace de plató y cada móvil es un pulsador.</p>') +
        (G.test ? '' : '<ol class="steps"><li><span>Escanea el código con el móvil.</span></li><li><span>Elige nombre, color y nivel.</span></li><li><span>El anfitrión pulsa <b>Empezar</b>.</span></li></ol>') +
        buttons([{ act: 'start', label: n ? (G.test ? 'Jugar el reto (' + n + ')' : nr ? 'Empezar partida (' + n + ')' : 'Elige algún reto') : 'Esperando concursantes', primary: true, disabled: !n || (!G.test && !nr) }].concat(G.test ? [{ act: 'tests', label: 'Cambiar de reto' }] : [{ act: 'cfg', label: '⚙️ Retos: ' + (n ? nr : on) + ' de ' + G.plan.length }]).concat([ { act: 'host', label: 'Anfitrión: ' + (host() ? esc(host().name) : '—'), disabled: n < 2 }, { act: 'how', label: 'Explicar cada reto: ' + (G.howOn ? 'sí' : 'no') }, { act: 'music', label: 'Música: ' + (A.musicOn ? 'sí' : 'no') }, { act: 'full', label: 'Pantalla completa' }])) +
        '</section><section class="lobby-right"><div class="qr">' + (G.ready ? qrSvg(url) : '<div class="qr-wait">Preparando la sala…</div>') + '</div>' +
        '<div class="code">Código <b>' + code + '</b></div>' +
        (A.unlocked ? '' : '<div class="sound-hint">🔊 Pulsa OK en el mando o toca la pantalla para activar la música</div>') +
        '<div class="url">' + esc(url.replace(/^https?:\/\//, '').replace(/\?.*$/, '')) + '</div></section></div>' + atriles('lobby');
    } else if (ph === 'intro') {
      const R = ROUNDS[G.round];
      const how = G.howOn && R.how;
      h = '<div class="intro' + (how ? ' with-how' : '') + '"><div class="intro-n">' + (G.test ? 'Modo pruebas' : 'Ronda ' + roundNo() + ' de ' + order().length) + '</div><h1>' + R.name + '</h1>' +
        (how ? '<ol class="how">' + R.how.map((s, i) => '<li style="--d:' + (1.3 + i * 0.9) + 's"><b>' + (i + 1) + '</b><i>' + s[0] + '</i><span>' + esc(s[1]) + '</span></li>').join('') + '</ol>' : '') +
        '</div>' + atriles('intro');
    } else if (ph === 'vote') {
      h = topbar() + '<div class="center-stage"><div class="cat-label">Categoría</div><div class="cat-big">' + esc(G.cur.cat) + '</div>' +
        '<p>¿Quién crees que acertará? Vota en secreto en tu móvil.</p>' + timerBar() + '</div>' + atriles('vote');
    } else if (ph === 'question' || ph === 'reveal') {
      h = renderQuestion(ph);
    } else if (ph === 'duelPick') {
      const ch = byId(D.challenger);
      h = topbar() + '<div class="center-stage"><div class="cat-label">El último del marcador lanza el reto</div><div class="cat-big" style="color:' + ch.color + '">' + esc(ch.name) + '</div>' +
        '<p>Elige en su móvil a qué rival desafía y en qué categoría.</p><div class="chips">' + D.cats.map((c) => '<span>' + esc(c) + '</span>').join('') + '</div>' + timerBar() + '</div>' + atriles('duelPick');
    } else if (ph === 'duelBet') {
      const a = byId(D.challenger), b = byId(D.rival);
      h = topbar() + '<div class="versus"><div class="vs-card" style="--pc:' + a.color + '">' + avatar(a, 'lg') + '<span>Retador</span><b>' + esc(a.name) + '</b></div>' +
        '<div class="vs">VS</div><div class="vs-card" style="--pc:' + b.color + '">' + avatar(b, 'lg') + '<span>Rival</span><b>' + esc(b.name) + '</b></div></div>' +
        '<div class="center-low"><div class="cat-chip static">' + esc(D.cat) + '</div><p>' + (online().length > 2 ? 'El resto apuesta en su móvil: ¿quién ganará el duelo?' : 'Tres preguntas cara a cara.') + '</p>' + timerBar() + '</div>' + atriles('duelBet');
    } else if (ph === 'duelResult') {
      const a = byId(D.challenger), b = byId(D.rival), w = byId(D.winner);
      const bets = Object.keys(D.bets).map((id) => { const p = byId(id), bt = D.bets[id]; return p ? '<li style="--pc:' + p.color + '">' + esc(p.name) + ' <b class="' + (bt.delta > 0 ? 'ok' : bt.delta < 0 ? 'bad' : '') + '">' + (bt.delta > 0 ? '+' : '') + bt.delta + '</b></li>' : ''; }).join('');
      h = topbar() + '<div class="center-stage"><div class="duel-score"><span style="color:' + a.color + '">' + esc(a.name) + '</span><b>' + D.stats[a.id].ok + ' – ' + D.stats[b.id].ok + '</b><span style="color:' + b.color + '">' + esc(b.name) + '</span></div>' +
        '<div class="cat-big small">' + (w ? 'Gana ' + '<span style="color:' + w.color + '">' + esc(w.name) + '</span>' : 'Empate') + '</div>' +
        '<p>' + (D.tieBreak ? 'Empate a aciertos: gana quien respondió más rápido.' : w ? '' : 'Las apuestas se devuelven.') + '</p>' + (bets ? '<ul class="bets">' + bets + '</ul>' : '') + '</div>';
    } else if (ph === 'boardPick' || ph === 'surprise' || ph === 'swapPick' || ph === 'swapDone') {
      const ch = byId(B.chooser);
      let head = '';
      if (ph === 'boardPick') head = '<div class="board-head">Turno de ' + nameTag(ch) + ' · elige casilla en su móvil</div>';
      else if (ph === 'surprise') {
        const c = B.cells[B.cell];
        h = topbar() + '<div class="center-stage surprise"><div class="cat-label">¡Casilla sorpresa!</div><div class="cat-big">' + (c.surprise === 'double' ? '¡Puntos dobles!' : '¡Intercambio!') + '</div><p>' +
          (c.surprise === 'double' ? 'Esta pregunta vale ' + c.value * 2 + ' puntos para todos los que acierten.' : 'Si ' + esc(ch.name) + ' acierta, podrá cambiar sus puntos por los de un rival que falle.') + '</p></div>';
      } else if (ph === 'swapPick') head = '<div class="board-head">' + nameTag(ch) + ' ha acertado: ¿con quién de los que han fallado cambia sus puntos?</div>';
      else if (ph === 'swapDone') {
        const s = G.swapInfo;
        h = topbar() + '<div class="center-stage surprise"><div class="cat-label">Intercambio</div><div class="cat-big small"><span style="color:' + s.a.color + '">' + esc(s.a.name) + '</span> ⇄ <span style="color:' + s.b.color + '">' + esc(s.b.name) + '</span></div>' +
          '<p>' + esc(s.a.name) + ' pasa de ' + s.aBefore + ' a ' + s.bBefore + ' puntos, y ' + esc(s.b.name) + ' de ' + s.bBefore + ' a ' + s.aBefore + '.</p></div>' + atriles('scores');
      }
      if (ph === 'boardPick' || ph === 'swapPick') {
        h = topbar() + head + '<div class="board">' + B.cats.map((c) => '<div class="bh">' + esc(short(c)) + '</div>').join('') +
          B.cells.map((c, i) => '<div class="cell' + (c.used ? ' used' : '') + (i === B.cell ? ' last' : '') + '">' + (c.used ? '' : c.value) + '</div>').join('') + '</div>' +
          '<div class="board-timer">' + timerBar() + '</div>' + atriles(ph);
      }
    } else if (ph === 'sensePrep') {
      const R = ROUNDS[G.round];
      h = topbar() + '<div class="center-stage"><div class="cat-label">' + R.name + '</div><div class="cat-big small">' + (G.round === 8 ? '¡A bailar!' : 'Pulso firme') + '</div>' +
        '<p>Pulsa <b>Activar sensor</b> en tu móvil y sujétalo bien con la mano.</p>' + timerBar() + '</div>' + atriles('sensePrep');
    } else if (ph === 'statCount' || ph === 'statDance' || ph === 'statFreeze' || ph === 'statResult' || ph === 'statWinner') {
      const S = G.stat;
      let mid = '';
      if (ph === 'statCount') mid = '<div class="cat-label">¡Preparados!</div><div class="stat-count">' + S.count + '</div><p class="stat-sub">Con música, a bailar. Sin música, ¡quietos!</p>';
      else if (ph === 'statDance') mid = '<div class="stat-word dance">¡A bailar!</div><p class="stat-sub">Si te quedas quieto con música, quedas eliminado</p>';
      else if (ph === 'statFreeze') mid = '<div class="stat-word freeze">¡Quietos!</div>' + timerBar();
      else if (ph === 'statResult') {
        const m = (S.lastMoved || []).map(byId).filter(Boolean);
        mid = m.length ? '<div class="stat-word small">Se ' + (m.length > 1 ? 'han' : 'ha') + ' movido</div><div class="stat-names">' + m.map((p) => '<span style="color:' + p.color + '">' + esc(p.name) + '</span>').join(' · ') + '</div>'
          : '<div class="stat-word small">' + (S.lastAllMoved ? '¡Os habéis movido todos! Nadie queda fuera' : '¡Nadie se ha movido!') + '</div>';
      } else {
        const w = S.winners.map(byId).filter(Boolean);
        mid = '<div class="cat-label">' + (w.length === 1 ? 'Última estatua en pie' : 'Siguen en pie') + '</div><div class="cat-big' + (w.length > 6 ? ' small many' : w.length > 1 ? ' small' : '') + '">' +
          (w.length ? w.map((p) => '<span style="color:' + p.color + '">' + esc(p.name) + '</span>').join(' · ') : 'Nadie') + '</div>' + (S.bonus ? '<div class="kara-score">+' + S.bonus + '</div>' : '');
      }
      const fl = S.flash && S.flash.until > Date.now() ? '<div class="buzz-banner bad" style="--pc:' + S.flash.color + '"><b>' + esc(S.flash.name) + '</b> ' + S.flash.text + '</div>' : '';
      h = topbar() + '<div class="center-stage stat ' + ph + '">' + mid + '</div>' + fl + atriles(ph);
    } else if (ph === 'pulsoCal' || ph === 'pulsoPlay' || ph === 'pulsoEnd' || ph === 'pulsoResult') {
      const P = G.pulso, ps = P.players.map(byId).filter(Boolean);
      if (ph === 'pulsoResult') {
        const r = ps.map((p) => ({ p, r: P.scores[p.id] || { score: 0, pct: 0 } })).sort((a, b) => b.r.score - a.r.score);
        h = topbar() + '<div class="scores pulso-res"><h1>Pulso de cirujano</h1><ol class="rank' + (r.length > 8 ? ' many' : '') + '">' + r.map((x, i) =>
          '<li style="--pc:' + x.p.color + '"><span class="pos">' + (i + 1) + '</span><span class="nm">' + avatar(x.p, 'sm') + esc(x.p.name) + '</span><span class="track"><i style="width:' + Math.max(4, Math.round(100 * x.r.pct)) + '%"></i></span><span class="pts">+' + x.r.score + '</span></li>').join('') + '</ol></div>';
      } else {
        h = topbar() + '<div class="pulso-head">' + (ph === 'pulsoCal' ? 'Sujeta el móvil plano, como una bandeja… ¡ya casi!' : ph === 'pulsoEnd' ? '¡Tiempo!' : 'Mantén la bola en el centro') + '</div>' +
          (ph === 'pulsoPlay' ? '<div class="pulso-timer">' + timerBar() + '</div>' : '') +
          '<div class="arenas n' + ps.length + '">' + ps.map((p) => '<div class="arena" style="--pc:' + p.color + '"><canvas data-arena="' + esc(p.id) + '" width="300" height="300"></canvas><b>' + esc(p.name) + '</b></div>').join('') + '</div>';
      }
    } else if (ph === 'micPrep') {
      const R = ROUNDS[G.round];
      h = topbar() + '<div class="center-stage"><div class="cat-label">' + R.name + '</div><div class="cat-big small">¡Afinad la voz!</div>' +
        '<p>Pulsa <b>Activar micrófono</b> en tu móvil y tenlo cerca de la boca. Tu voz no sale del móvil.</p>' + timerBar() + '</div>' + atriles('micPrep');
    } else if (ph === 'humPrep' || ph === 'humPlay' || ph === 'humReveal') {
      h = renderHum(ph);
    } else if (ph.startsWith('eco')) {
      h = renderEco(ph);
    } else if (ph.startsWith('nota')) {
      h = renderNota(ph);
    } else if (ph.startsWith('asc')) {
      h = renderAsc(ph);
    } else if (ph.startsWith('risa')) {
      h = renderRisa(ph);
    } else if (ph.startsWith('dib') && G.dib) {
      h = renderDib(ph);
    } else if (ph.startsWith('img') && G.img) {
      h = renderImg(ph);
    } else if (ph === 'buzz' || ph === 'buzzAnswer' || ph === 'buzzReveal') {
      h = renderBuzz(ph);
    } else if (ph === 'buzzWinner') {
      const Z = G.buzz, w = Z.winners.map(byId).filter(Boolean);
      h = topbar() + '<div class="center-stage"><div class="cat-label">' + (w.length === 1 ? 'Último en pie' : 'Siguen en pie') + '</div><div class="cat-big' + (w.length > 6 ? ' small many' : w.length > 1 ? ' small' : '') + '">' +
        (w.length ? w.map((p) => '<span style="color:' + p.color + '">' + esc(p.name) + '</span>').join(' · ') : 'Nadie') + '</div>' +
        (Z.bonus ? '<div class="kara-score">+' + Z.bonus + '</div>' : '') + '</div>' + atriles('buzzWinner');
    } else if (ph === 'ensayo') {
      h = topbar() + '<div class="ensayo"><p class="ensayo-note">Escucha cada canción con la melodía guía. Las marcadas «por revisar» se transcribieron de memoria: actívalas solo si suenan bien.</p><div class="song-grid">' +
        QLS_SONGS.list.map((s) => '<div class="song-row' + (songOn(s) ? ' on' : '') + '"><div class="song-t"><b>' + esc(s.t) + '</b><small>' + esc(s.a) + (s.rev ? ' · <em>por revisar</em>' : '') + '</small></div>' +
          (s.sp ? '<button class="focusable" data-act="sp:' + s.id + '">Original</button>' : '') + '<button class="focusable" data-act="play:' + s.id + '">Base</button><button class="focusable tog" data-act="tog:' + s.id + '">' + (songOn(s) ? 'En el juego' : 'Fuera') + '</button></div>').join('') +
        '</div></div>';
    } else if (ph === 'karaPrep') {
      const K = G.kara, p = byId(K.singer), sg = QLS_SONGS.get(K.song);
      h = topbar() + '<div class="center-stage"><div class="cat-label">Le toca cantar a</div><div class="cat-big" style="color:' + p.color + '">' + esc(p.name) + '</div>' +
        '<div class="song-card"><b>' + esc(sg.t) + '</b><small>' + esc(sg.a) + '</small></div>' +
        (sg.sp ? '<div class="spot-slot"></div>' : '') +
        '<p>' + (K.ready ? '¡Micrófono listo! Empieza al terminar la muestra.' : 'Coge el móvil, pulsa <b>Activar micrófono</b> y acércatelo a la boca.') + '</p>' + timerBar() + '</div>' + atriles('karaPrep');
    } else if (ph === 'karaSing') {
      const K = G.kara, p = byId(K.singer), sg = QLS_SONGS.get(K.song);
      h = topbar() + '<div class="kara"><div class="kara-head">' + (p ? nameTag(p) + ' canta ' : (K.guide ? 'Ensayo · ' : '')) + '<b>' + esc(sg.t) + '</b></div>' +
        '<canvas id="roll" width="1728" height="430"></canvas><div class="lyrics"><div class="ly-now" id="lyNow"></div><div class="ly-next" id="lyNext"></div></div></div>';
    } else if (ph === 'karaResult') {
      const K = G.kara, p = byId(K.singer), sg = QLS_SONGS.get(K.song);
      const stars = Math.round(5 * K.score / 300);
      const word = K.nomic ? 'Sin micrófono' : K.score >= 270 ? '¡Estrella del plató!' : K.score >= 200 ? '¡Qué voz!' : K.score >= 120 ? '¡Muy bien!' : K.score > 0 ? 'Valiente actuación' : 'Hoy no era tu canción';
      h = topbar() + '<div class="center-stage"><div class="cat-label">' + esc(sg.t) + '</div><div class="cat-big small" style="color:' + p.color + '">' + esc(p.name) + '</div>' +
        '<div class="kara-stars">' + Array.from({ length: 5 }, (_, k) => '<i' + (k < stars ? ' class="on"' : '') + '>★</i>').join('') + '</div>' +
        '<div class="kara-score">+' + K.score + '</div><p>' + word + (K.pct != null && !K.nomic ? ' · afinación ' + Math.round(K.pct * 100) + ' %' : '') + '</p></div>' + atriles('scores');
    } else if (ph === 'ladder') {
      // La final: una torre de luz por concursante. Cada acierto enciende un bloque y su avatar sube.
      const ps = G.players.filter((p) => p.online || (G.ladder[p.id] || 0) > 0);
      const prev = G.ladderShown || G.ladderStart || {}, top = Math.max(0, ...ps.map((p) => G.ladder[p.id] || 0));
      h = topbar() + '<div class="tower-stage"><div class="tw-goal"><span>🏆</span><b>Meta</b><span>🏆</span></div><div class="tw-scale">' +
        Array.from({ length: 10 }, (_, k) => '<i>' + (10 - k) + '</i>').join('') + '</div><div class="towers n' + ps.length + '">' + ps.map((p) => {
          const st = G.ladder[p.id] || 0, was = Math.min(st, prev[p.id] != null ? prev[p.id] : st), lead = st > 0 && st === top;
          return '<div class="tower' + (lead ? ' lead' : '') + '" style="--pc:' + p.color + ';--s:' + st + ';--from:' + was + '">' +
            '<div class="tw-col">' + Array.from({ length: 10 }, (_, k) => '<i class="' + (k < st ? 'on' : '') + (k >= was && k < st ? ' new' : '') + '" style="--k:' + k + '"></i>').join('') +
            '<div class="tw-ava">' + (lead ? '<span class="tw-crown">👑</span>' : '') + avatar(p) + '<span class="tw-step">' + st + '</span></div></div>' +
            '<div class="tw-name">' + esc(p.name) + '</div></div>';
        }).join('') + '</div></div>' +
        (G.qIndex === 0 ? '<div class="ladder-note">Salida según los puntos: el líder empieza en el bloque 3.</div>' : '') +
        (G.ladderWin ? '<div class="ladder-win">' + G.ladderWin.map(byId).filter(Boolean).map(nameTag).join(' y ') + (G.ladderWin.length > 1 ? ' ganan' : ' gana') + ' la final: <b>+' + LADDER_PTS + ' puntos</b></div>' : '');
      G.ladderShown = Object.assign({}, G.ladder);
    } else if (ph === 'final') {
      h = ceremony();
    } else if (ph === 'scores') {
      const r = ranking();
      const max = Math.max(1, ...r.map((p) => p.score));
      const champ = byId(G.champion);
      const title = ph === 'final' && champ ? '<h1 class="winner">' + (champ.pic ? avatar(champ, 'champ') : '') + 'Gana <span style="color:' + champ.color + '">' + esc(champ.name) + '</span></h1>' : '<h1>Marcador tras la ronda ' + roundNo() + ' de ' + order().length + '</h1>';
      h = '<div class="scores">' + title + '<ol class="rank' + (r.length > 8 ? ' many' : '') + '">' + r.map((p, i) =>
        '<li style="--pc:' + p.color + '"><span class="pos">' + (i + 1) + '</span><span class="nm">' + avatar(p, 'sm') + esc(p.name) + '</span>' +
        '<span class="track"><i style="width:' + Math.max(4, Math.round(100 * p.score / max)) + '%"></i></span><span class="pts">' + p.score + '</span></li>').join('') + '</ol>' +
        (ph === 'final' ? buttons([{ act: 'again', label: 'Otra partida', primary: true }, { act: 'end', label: 'Volver a la sala' }]) : '') + '</div>';
    }
    if (G.paused) {
      h += '<div class="overlay"><div class="pause-box"><h1>Pausa</h1>' +
        buttons([{ act: 'resume', label: 'Continuar', primary: true }, { act: 'skip', label: 'Saltar' }, { act: 'end', label: 'Terminar partida' }]) + '</div></div>';
    }
    if (G.needSound) h += '<div class="overlay sound-ask"><div class="pause-box"><h1>¡Falta el sonido!</h1><p>Pulsa <b>OK</b> en el mando o haz clic en esta pantalla.<br>La partida empezará sola.</p></div></div>';
    else if (!A.unlocked && ph !== 'lobby' && !G.netError) h += '<div class="net-banner sound-off">🔇 Sin sonido: pulsa OK en el mando o haz clic en esta pantalla</div>';
    if (G.netError) h += '<div class="net-banner">Sin conexión con el servidor de la sala. Reintentando…</div>';
    const hint = G.ensayo ? (ph === 'karaSing' ? 'Atrás: parar' : '') : 'Atrás: pausa';
    if (ph !== 'lobby' && ph !== 'final' && !G.paused && hint) h += '<div class="hint">' + hint + '</div>';
    const key = ph + '|' + G.round + '|' + G.qIndex + '|' + (D ? D.n : '') + '|' + (B ? B.turn : '') + '|' + (G.kara ? G.kara.take + G.kara.song : '') + '|' + (G.buzz ? G.buzz.q + '.' + G.buzz.out.length : '') + '|' + (G.stat ? G.stat.stop + '.' + (G.stat.count || 0) : '') + '|' + (G.hum ? G.hum.i : '') + '|' + (G.eco ? G.eco.take : '') + '|' + (G.nota ? G.nota.take : '') + '|' + (G.asc ? G.asc.take : '') + '|' + (G.dib ? G.dib.take : '') + '|' + (G.img ? G.img.i : '');
    const fresh = key !== lastKey;
    lastKey = key; lastPh = ph;
    stage.className = 'screen ph-' + ph + ' r' + G.round + (fresh ? ' fresh' : '') + (G.paused ? ' paused' : '');
    if (ph === 'final') h += confetti(fresh ? POD_T[0] : 0);
    stage.innerHTML = h;
    dibRepaint();
    imgPaint();
    risaVidPlace();
    applyFocus();
    paintTimers();
    spotify();
  }

  // ---------- Muestra de Spotify (reproductor oficial incrustado) ----------
  // Vive fuera de la pantalla que se redibuja, para que no se reinicie con cada cambio.
  let spApi = null, spCtl = null, spFor = null, spLoading = false;
  const spBox = document.createElement('div'); spBox.id = 'spotify-box'; frame.appendChild(spBox);
  const spInner = document.createElement('div'); spBox.appendChild(spInner);
  function spotify() {
    const ens = G.phase === 'ensayo' && G.ensayoSp;
    const sg = ens ? QLS_SONGS.get(G.ensayoSp) : G.phase === 'karaPrep' && G.kara && QLS_SONGS.get(G.kara.song);
    const want = sg && sg.sp ? sg.sp + '#' + (ens ? 'e' : G.kara.done.length) : null;
    spBox.classList.toggle('on', !!want); spBox.classList.toggle('ens', !!ens);
    if (!want) { if (spCtl && spFor) { try { spCtl.pause(); } catch (e) {} } spFor = null; return; }
    if (want === spFor) return;
    if (!spApi) {
      if (!spLoading) {
        spLoading = true;
        window.onSpotifyIframeApiReady = (api) => { spApi = api; spotify(); };
        const s = document.createElement('script'); s.src = 'https://open.spotify.com/embed/iframe-api/v1'; s.async = true; document.head.appendChild(s);
      }
      return;
    }
    spFor = want;
    const uri = 'spotify:track:' + sg.sp;
    if (spCtl) { spCtl.loadUri(uri); setTimeout(() => { try { spCtl.play(); } catch (e) {} }, 400); return; }
    spApi.createController(spInner, { uri, width: 640, height: 152 }, (ctl) => {
      spCtl = ctl;
      ctl.addListener('ready', () => { if (spFor) try { ctl.play(); } catch (e) {} });
    });
  }

  // ---------- Ceremonia final: podio de oro, plata y bronce ----------
  // Tiempos (s) en que sube cada escalón: bronce, plata y oro; después, el resto y los botones.
  const POD_T = [7.4, 1.6, 3.8], POD_REST = 9.6;
  function ceremony() {
    const r = ranking(), top = r.slice(0, 3);
    const meta = (p) => p.score + ' pts';
    const MED = [['oro', '🥇', '1º'], ['plata', '🥈', '2º'], ['bronce', '🥉', '3º']];
    const step = (i) => {
      const p = top[i]; if (!p) return '<div class="pstep empty"></div>';
      return '<div class="pstep ' + MED[i][0] + '" style="--pc:' + p.color + ';--d:' + POD_T[i] + 's">' +
        '<div class="pwho">' + (i === 0 ? '<i class="pcrown">👑</i>' : '') + avatar(p, 'xl') + '<b>' + esc(p.name) + '</b><small>' + meta(p) + '</small></div>' +
        '<div class="pblock"><span class="pmed">' + MED[i][1] + '</span><span class="pnum">' + MED[i][2] + '</span><em>' + MED[i][0] + '</em></div></div>';
    };
    const fw = [[18, 30, 0], [82, 26, .5], [50, 14, 1.1], [30, 52, 1.6], [70, 50, .8]].map(([x, y, d]) =>
      '<div class="fw" style="left:' + x + '%;top:' + y + '%;--fd:' + (POD_T[0] + d) + 's">' + Array.from({ length: 18 }, (_, k) => '<i style="--a:' + k * 20 + 'deg;background:' + QLS.COLORS[(k + x) % 7] + '"></i>').join('') + '</div>').join('');
    const champ = top[0];
    return '<div class="ceremony" style="--t1:' + POD_T[0] + 's;--rest:' + POD_REST + 's">' +
      '<div class="rays"></div>' + fw +
      '<h1 class="cer-t cer-a">Y el podio es…</h1>' +
      (champ ? '<h1 class="cer-t cer-b">¡<span style="color:' + champ.color + '">' + esc(champ.name) + '</span> gana el concurso!</h1>' : '') +
      '<div class="podium">' + step(1) + step(0) + step(2) + '</div>' +
      (r.length > 3 ? '<ol class="others" start="4">' + r.slice(3).map((p, i) => '<li style="--pc:' + p.color + '"><span class="pos">' + (i + 4) + 'º</span>' + avatar(p, 'sm') + '<span class="onm">' + esc(p.name) + '</span><b>' + p.score + '</b></li>').join('') + '</ol>' : '') +
      '<div class="cer-btns">' + buttons([{ act: 'again', label: 'Otra partida', primary: true }, { act: 'end', label: 'Volver a la sala' }]) + '</div></div>';
  }
  function confetti(after) {
    let c = '<div class="confetti">';
    for (let i = 0; i < 110; i++) {
      c += '<i style="left:' + (Math.random() * 100).toFixed(1) + '%;background:' + QLS.COLORS[i % 7] + ';animation-delay:' + ((after || 0) + Math.random() * 3).toFixed(2) + 's;animation-duration:' + (3 + Math.random() * 3).toFixed(2) + 's;transform:rotate(' + Math.round(Math.random() * 360) + 'deg)"></i>';
    }
    return c + '</div>';
  }

  function paintTimers() {
    const now = G.paused && G.cur && G.cur.pausedAt ? G.cur.pausedAt : Date.now();
    stage.querySelectorAll('[data-timer]').forEach((el) => {
      const k = el.dataset.timer;
      let frac;
      if (k === 'phase') frac = G.phaseDur ? remaining() / G.phaseDur : 0;
      else { const L = G.cur && G.cur.levels[k]; frac = L && L.total ? Math.max(0, L.deadline - now) / L.total : 0; }
      frac = Math.max(0, Math.min(1, frac));
      el.style.width = (frac * 100).toFixed(1) + '%';
      el.parentElement.classList.toggle('hurry', frac < 0.3);
    });
    stage.querySelectorAll('[data-secs]').forEach((el) => { el.textContent = Math.ceil(remaining() / 1000); el.classList.toggle('hurry', remaining() < 6000); });
    stage.querySelectorAll('[data-open]').forEach((el) => {
      const at = G.cur && G.cur.open && G.cur.open[el.dataset.open];
      const left = at ? at - (G.paused && G.cur.pausedAt ? G.cur.pausedAt : Date.now()) : 0;
      el.textContent = left > 0 ? 'Se abre en ' + Math.ceil(left / 1000) : '¡Pulsador abierto!';
      el.classList.toggle('opened', left <= 0);
      if (left <= 0 && G.cur.opened && !G.cur.opened[el.dataset.open] && !G.paused) { G.cur.opened[el.dataset.open] = 1; A.sfx('open'); }
    });
    stage.querySelectorAll('[data-secs]').forEach((el) => {
      const L = G.cur && G.cur.levels[el.dataset.secs];
      if (L) el.textContent = Math.ceil(Math.max(0, L.deadline - now) / 1000);
    });
  }

  // ---------- Karaoke: rollo de notas, letra y voz del cantante en directo ----------
  let lyIdx = -2;
  function drawArenas() {
    if (!G.pulso || !['pulsoCal', 'pulsoPlay', 'pulsoEnd'].includes(G.phase)) return;
    const shake = G.pulso.shake && Date.now() - G.pulso.shake < 600 ? (Math.random() - 0.5) * 14 : 0;
    stage.querySelectorAll('canvas[data-arena]').forEach((cv) => {
      const x = cv.getContext('2d'), W = cv.width, c = W / 2, p = byId(cv.dataset.arena), pos = G.pulso.pos[cv.dataset.arena] || { x: 0, y: 0, in: true };
      x.clearRect(0, 0, W, W);
      x.save(); x.translate(shake, shake * 0.6);
      x.fillStyle = 'rgba(10,16,52,.9)'; x.beginPath(); x.arc(c, c, c - 6, 0, 7); x.fill();
      x.strokeStyle = 'rgba(255,255,255,.15)'; x.lineWidth = 3; x.stroke();
      x.beginPath(); x.arc(c, c, (c - 6) * 0.3, 0, 7); x.fillStyle = pos.in ? 'rgba(125,255,154,.25)' : 'rgba(255,210,63,.12)'; x.fill();
      x.strokeStyle = pos.in ? '#7dff9a' : '#ffd23f'; x.lineWidth = 4; x.stroke();
      const bx = c + pos.x * (c - 26), by = c + pos.y * (c - 26);
      x.beginPath(); x.arc(bx, by, 18, 0, 7); x.fillStyle = p ? p.color : '#fff'; x.shadowColor = x.fillStyle; x.shadowBlur = 20; x.fill(); x.shadowBlur = 0;
      x.restore();
    });
  }
  const ascSmooth = {};
  function drawVoice() {
    const ph = G.phase;
    if (ph === 'notaSing' && G.nota) {
      stage.querySelectorAll('[data-nota]').forEach((el) => {
        const l = G.nota.live[el.dataset.nota] || { secs: 0, on: false };
        el.style.width = Math.min(100, 100 * l.secs / (NOTA_MAX / 1000)).toFixed(1) + '%';
        el.classList.toggle('on', l.on);
        const t = stage.querySelector('[data-notas="' + el.dataset.nota + '"]'); if (t) t.textContent = l.secs.toFixed(1).replace('.', ',') + ' s';
      });
    }
    if (ph === 'ecoListen' || ph === 'ecoSing') {
      const E = G.eco, dots = stage.querySelectorAll('.eco-dots i');
      if (ph === 'ecoListen') {
        const k = Math.floor((Date.now() - (G.phaseEnd - G.phaseDur + 900)) / (ECO_SPB * 1000));
        dots.forEach((d, i) => d.classList.toggle('on', !G.paused && i === k));
      } else {
        const k = E.marks.length, go = Date.now() >= E.t0;
        dots.forEach((d, i) => { d.className = i < k ? (E.marks[i] ? 'good' : 'bad') : i === k && go ? 'cur' : ''; });
        const w = document.getElementById('ecoWord');
        if (w) w.textContent = G.paused ? 'Pausa' : !go ? 'Preparados…' : k < E.melody.length ? 'Nota ' + (k + 1) : E.marks.every(Boolean) ? '¡Muy bien!' : '¡Hecho!';
      }
    }
    const cv = ph === 'ascPlay' || ph === 'ascCal' ? document.getElementById('ascCv') : null;
    if (cv && G.asc) {
      const S = G.asc, x = cv.getContext('2d'), W = cv.width, H = cv.height, p = byId(S.cur) || { id: '?', color: '#fff', name: '' };
      const D = window.QLSAsc, view = 4.2, ppu = W / view;
      // Posición suavizada: x se predice con la velocidad de la bola; y se acerca poco a poco a la recibida.
      const pos = S.pos[p.id] || { x: 0, y: 0.3, at: performance.now() }, r = S.res[p.id], sm = ascSmooth;
      const nowP = performance.now();
      if (sm.take !== S.take) Object.assign(sm, { take: S.take, x: 0, y: 0.3, last: nowP, trail: [] });
      const dtp = Math.min(0.05, (nowP - sm.last) / 1000); sm.last = nowP;
      const tx = r && r.time != null ? S.L : Math.min(S.L, pos.x + (pos.b || ph !== 'ascPlay' || Date.now() < S.t0 ? 0 : S.v * Math.min(0.25, (nowP - (pos.at || nowP)) / 1000)));
      sm.x += (tx - sm.x) * Math.min(1, dtp * 10); sm.y += (pos.y - sm.y) * Math.min(1, dtp * 10);
      const ox = sm.x - 1, X = (u) => (u - ox) * ppu, Y = (v) => H - 16 - v * (H - 32);
      x.clearRect(0, 0, W, H);
      x.save(); D.rr(x, 0, 0, W, H, 22); x.clip(); D.bg(x, 0, 0, W, H, sm.x, ppu);
      S.walls.forEach((w) => { const wx = X(w.x); if (wx < -S.wt * ppu - 40 || wx > W + S.wt * ppu + 40) return; D.wall(x, wx, 2 * S.wt * ppu, 0, Y(Math.min(1, w.c + S.hole / 2)), Y(Math.max(0, w.c - S.hole / 2)), H, sm.x > w.x + S.wt); });
      const fx = X(S.L); if (fx < W + 30) D.finish(x, fx, 0, H, 20);
      sm.trail = sm.trail.concat([[sm.x, sm.y]]).slice(-12);
      D.ball(x, X(sm.x), Y(Math.max(0.05, Math.min(0.95, sm.y))), 0.13 * ppu, p.color, pos.b, sm.trail.slice(0, -1).map((q) => [X(q[0]), Y(Math.max(0.05, Math.min(0.95, q[1])))]));
      x.restore();
      x.strokeStyle = p.color; x.lineWidth = 4; D.rr(x, 2, 2, W - 4, H - 4, 22); x.stroke();
      if (ph === 'ascPlay' && Date.now() >= S.t0) { const el = Math.min(ASC_MAX, (r && r.time != null ? r.time * 1000 : Date.now() - S.t0)); x.font = '54px "Lilita One"'; x.textAlign = 'right'; x.textBaseline = 'top'; x.fillStyle = '#fff'; x.shadowColor = 'rgba(0,0,0,.6)'; x.shadowBlur = 12; x.fillText((el / 1000).toFixed(1).replace('.', ',') + ' s', W - 30, 22); x.shadowBlur = 0; }
      if (ph === 'ascPlay' && !G.paused && Date.now() < S.t0) { x.font = '200px "Lilita One"'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = '#ffd23f'; x.fillText(Math.ceil((S.t0 - Date.now()) / 1000), W / 2, H / 2); }
    }
  }
  function drawKara() {
    requestAnimationFrame(drawKara);
    drawArenas();
    drawVoice();
    const cv = G.phase === 'karaSing' && G.kara && document.getElementById('roll');
    if (!cv) { lyIdx = -2; return; }
    const K = G.kara, s = QLS_SONGS.get(K.song), x = cv.getContext('2d');
    const W = cv.width, H = cv.height, PX = 330, PPS = 250;
    const t = G.paused ? -99 : (Date.now() - K.t0) / 1000 - s.countIn * s.spb;
    const lo = s.lo - 3, hi = s.hi + 3;
    const y = (m) => H - 24 - (m - lo) / (hi - lo) * (H - 48);
    const nh = Math.max(16, (H - 48) / (hi - lo) * 0.9);
    x.clearRect(0, 0, W, H);
    // Pentagrama de fondo
    for (let m = Math.ceil(lo); m <= hi; m++) {
      x.fillStyle = m % 12 === 0 ? 'rgba(255,255,255,.10)' : 'rgba(255,255,255,.035)';
      x.fillRect(0, y(m) - 1, W, 2);
    }
    // Notas
    let cur = null;
    for (const n of s.notes) {
      const x0 = PX + (n.t - t) * PPS, w = Math.max(10, n.d * PPS - 6);
      if (x0 > W || x0 + w < 0) continue;
      const now = n.t <= t && t < n.t + n.d;
      if (now) cur = n;
      x.fillStyle = now ? '#ffd23f' : n.t + n.d < t ? 'rgba(34,224,208,.28)' : '#22e0d0';
      if (now) { x.shadowColor = '#ffd23f'; x.shadowBlur = 28; }
      rr(x, x0, y(n.m) - nh / 2, w, nh, nh / 2); x.fill();
      x.shadowBlur = 0;
    }
    // Línea de lectura
    x.fillStyle = 'rgba(255,77,94,.9)'; x.fillRect(PX - 2, 10, 4, H - 20);
    // Voz del cantante (llega del móvil con su tiempo de canción)
    const p = byId(K.singer);
    if (p && K.trail.length) {
      const near = (m, ref) => m + 12 * Math.round((ref - m) / 12);
      let last = null;
      x.lineWidth = 6; x.lineCap = 'round'; x.strokeStyle = p.color; x.globalAlpha = 0.85;
      x.beginPath();
      for (const q of K.trail) {
        if (q.s < t - 1.4 || q.s > t + 0.2) { last = null; continue; }
        if (q.m == null) { last = null; continue; }
        const ref = (s.notes.find((n) => n.t <= q.s && q.s < n.t + n.d) || cur || s.notes[0]).m;
        const px = PX + (q.s - t) * PPS, py = y(Math.max(lo, Math.min(hi, near(q.m, ref))));
        if (last) x.lineTo(px, py); else x.moveTo(px, py);
        last = { px, py, m: near(q.m, ref), ref };
      }
      x.stroke(); x.globalAlpha = 1;
      if (last && last.px > PX - 40) {
        const ok = Math.abs(last.m - last.ref) <= 0.7;
        x.beginPath(); x.arc(last.px, last.py, 15, 0, 7);
        x.fillStyle = ok ? '#7dff9a' : p.color; x.shadowColor = ok ? '#7dff9a' : p.color; x.shadowBlur = ok ? 36 : 12; x.fill(); x.shadowBlur = 0;
      }
    }
    // Cuenta atrás
    if (t < 0 && t > -s.countIn * s.spb - 0.5) {
      const left = Math.ceil(-t / s.spb);
      x.font = '160px "Lilita One"'; x.textAlign = 'center'; x.textBaseline = 'middle';
      x.fillStyle = '#ffd23f'; x.shadowColor = 'rgba(0,0,0,.5)'; x.shadowBlur = 20;
      x.fillText(left > s.countIn ? '' : left, W / 2, H / 2); x.shadowBlur = 0;
    } else if (G.paused) {
      x.font = '64px "Lilita One"'; x.textAlign = 'center'; x.fillStyle = '#fff'; x.fillText('En pausa: al continuar se empieza de nuevo', W / 2, H / 2);
    }
    // Letra: línea actual con barrido y la siguiente
    const tl = t + 0.35;
    let i = s.lines.findIndex((l) => tl >= l.t0 && tl < l.t1);
    if (i < 0) i = tl < 0 ? 0 : -1;
    const nowEl = document.getElementById('lyNow'), nextEl = document.getElementById('lyNext');
    if (i !== lyIdx && nowEl) {
      lyIdx = i;
      nowEl.textContent = i >= 0 ? s.lines[i].text : '';
      nextEl.textContent = i >= 0 && s.lines[i + 1] ? s.lines[i + 1].text : '';
      nowEl.classList.remove('in'); void nowEl.offsetWidth; nowEl.classList.add('in');
    }
    if (nowEl && i >= 0) {
      const L = s.lines[i], f = Math.max(0, Math.min(1, (t - L.t0) / (L.t1 - L.t0)));
      nowEl.style.setProperty('--p', (f * 100).toFixed(1) + '%');
    }
  }
  function rr(x, a, b, w, h, r) { x.beginPath(); x.moveTo(a + r, b); x.arcTo(a + w, b, a + w, b + h, r); x.arcTo(a + w, b + h, a, b + h, r); x.arcTo(a, b + h, a, b, r); x.arcTo(a, b, a + w, b, r); x.closePath(); }

  // ---------- Mando a distancia ----------
  let focusIndex = 0;
  function focusables() { return Array.from(stage.querySelectorAll('.focusable:not([disabled])')); }
  function applyFocus() {
    const f = focusables();
    if (!f.length) return;
    focusIndex = Math.max(0, Math.min(focusIndex, f.length - 1));
    f[focusIndex].focus({ preventScroll: true });
  }
  // En pantallas táctiles el navegador solo da permiso de sonido al levantar el dedo, no al apoyarlo.
  ['pointerdown', 'pointerup', 'touchend', 'click', 'keyup'].forEach((ev) => document.addEventListener(ev, unlockAudio));
  stage.addEventListener('click', (e) => {
    if (G.needSound) { soundGesture(); return; }
    const b = e.target.closest('[data-act]');
    if (!b || b.disabled) return;
    act(b.dataset.act);
  });
  function act(a) {
    if (a === 'start' || a === 'again') startGame();
    else if (a === 'full') { const d = document.documentElement; (d.requestFullscreen || d.webkitRequestFullscreen || function () {}).call(d); }
    else if (a === 'music') { A.setMusicOn(!A.musicOn); render(); }
    else if (a === 'tests') location.href = 'pruebas.html';
    else if (a === 'host' || a.startsWith('host:')) { pickHost(a === 'host' ? null : a.slice(5)); return; }
    else if (a === 'how') { G.howOn = !G.howOn; try { localStorage.setItem('qls-how', G.howOn ? 'on' : 'off'); } catch (e) {} render(); }
    else if (a === 'cfg' || a.startsWith('cfg')) cfgAct(a);
    else if (a === 'kara') { G.karaOn = !G.karaOn; try { localStorage.setItem('qls-kara', G.karaOn ? 'on' : 'off'); } catch (e) {} render(); }
    else if (a.startsWith('play:')) { unlockAudio(); ensayoPlay(a.slice(5)); }
    else if (a.startsWith('sp:')) { G.ensayoSp = G.ensayoSp === a.slice(3) ? null : a.slice(3); A.music(null); render(); }
    else if (a.startsWith('tog:')) { toggleSong(a.slice(4)); render(); }
    else if (a === 'resume') setPaused(false);
    else if (a === 'skip') { G.paused = false; endPhase(); }
    else if (a === 'end') toLobby();
  }
  // Elegir anfitrión en la sala: el botón pasa al siguiente jugador; tocar un atril lo elige directamente.
  function pickHost(id) {
    if (G.phase !== 'lobby') return;
    const on = online().filter((p) => !p.bot);
    if (!on.length) return;
    let next = id && byId(id);
    if (!next) { const i = on.indexOf(host()); next = on[(i + 1) % on.length]; }
    if (!next || !next.online) return;
    G.hostId = next.id; A.sfx('select'); render(); sync(); applyFocus();
  }
  // Teclas: flechas, OK/Enter, Atrás (Escape, Retroceso, Tizen 10009, webOS 461).
  const BACK = [27, 8, 10009, 461];
  document.addEventListener('keydown', (e) => {
    const k = e.keyCode;
    unlockAudio();
    if (G.needSound) {
      e.preventDefault();
      if (BACK.includes(k)) { G.needSound = false; render(); sync(); } else soundGesture();
      return;
    }
    const f = focusables();
    const cur = f[focusIndex];
    if ((k === 38 || k === 40) && cur && cur.dataset.row != null) {
      // En el configurador, arriba y abajo saltan de fila manteniendo la columna.
      e.preventDefault(); A.sfx('select');
      const step = k === 38 ? -1 : 1, rows = G.plan.length + 1;
      for (let r = +cur.dataset.row + step, t = 0; t < rows; r += step, t++) { if (focusRC((r + rows) % rows, +cur.dataset.col)) break; }
      return;
    }
    if (k === 37 || k === 38) { focusIndex = (focusIndex - 1 + f.length) % Math.max(1, f.length); applyFocus(); A.sfx('select'); e.preventDefault(); }
    else if (k === 39 || k === 40) { focusIndex = (focusIndex + 1) % Math.max(1, f.length); applyFocus(); A.sfx('select'); e.preventDefault(); }
    else if (k === 13 || k === 32) {
      A.sfx('select');
      const el = f[focusIndex];
      if (el) { act(el.dataset.act); e.preventDefault(); }
    } else if (BACK.includes(k)) {
      if (G.ensayo) { if (G.phase === 'karaSing') { e.preventDefault(); ensayoBack(); } return; }
      if (G.phase === 'lobby') { if (G.cfg) { e.preventDefault(); cfgAct('cfgdone'); } return; }
      e.preventDefault();
      if (G.phase === 'final') toLobby(); else setPaused(!G.paused);
    }
  });
  history.pushState({ qls: 1 }, '');
  addEventListener('popstate', () => {
    if (G.ensayo) { history.pushState({ qls: 1 }, ''); if (G.phase === 'karaSing') ensayoBack(); return; }
    if (G.phase === 'lobby' && G.cfg) { history.pushState({ qls: 1 }, ''); cfgAct('cfgdone'); return; }
    if (G.phase !== 'lobby') { history.pushState({ qls: 1 }, ''); if (G.phase === 'final') toLobby(); else setPaused(!G.paused); }
  });

  // ---------- Escala 1920x1080 ----------
  // Se mide el body (fijo a la pantalla en style.css), no innerWidth: en Android y Google TV innerWidth crece
  // con el lienzo de 1920 y el plató salía ampliado y cortado.
  function fit() {
    const W = document.body.clientWidth || innerWidth, H = document.body.clientHeight || innerHeight;
    frame.style.transform = 'translate(-50%,-50%) scale(' + Math.min(W / 1920, H / 1080) + ')';
  }
  addEventListener('resize', fit); document.addEventListener('fullscreenchange', fit);
  if (window.ResizeObserver) new ResizeObserver(fit).observe(document.body);
  fit();

  QLS.wakeLock();
  if (G.ensayo) G.phase = 'ensayo'; else openRoom();
  try { A.init(); startSoundWhenReady(0); } catch (e) {}
  render();
  requestAnimationFrame(drawKara);
  window.__qls = G; window.__qlsRender = render; window.__qlsRound = startRound; window.__qlsFinish = finish; window.__qlsMsg = onMessage; // para pruebas
})();
