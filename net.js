// Conexión tele <-> móviles.
// Producción: WebRTC con PeerJS (servidor de señalización público de PeerJS).
// Pruebas: ?local=1 usa BroadcastChannel entre pestañas del mismo navegador.
(function () {
  const PREFIX = 'quienlosabe-v1-';
  const LOCAL = new URLSearchParams(location.search).has('local');

  // Servidores STUN para la conexión directa. (Los TURN que PeerJS trae por defecto ya no existen.)
  const STUN = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];
  const peerOpts = (extra) => ({ debug: 0, config: { iceServers: STUN.concat(extra || []), sdpSemantics: 'unified-plan' } });

  // Servidor puente (TURN) para los móviles que no pueden hablar directamente con la tele: datos móviles,
  // wifi de invitados… Las claves son temporales y el servidor solo las da para una sala abierta.
  // Si no está disponible devuelve null y se sigue intentando la conexión directa; { limit } = cupo gratuito agotado.
  function fetchRelay(code) {
    const T = window.TVS;
    if (!T || !T.on) return Promise.resolve(null);
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const t = setTimeout(() => ctl && ctl.abort(), 6000);
    return fetch(T.C.supabaseUrl.replace(/\/$/, '') + '/functions/v1/puente', {
      method: 'POST', headers: { 'Content-Type': 'application/json', apikey: T.C.supabaseKey },
      body: JSON.stringify({ sala: code }), signal: ctl ? ctl.signal : undefined
    }).then((r) => (r.status === 429 ? { limit: true } : r.ok ? r.json() : null))
      .then((d) => (d && d.limit ? d : d && Array.isArray(d.iceServers) && d.iceServers.length ? { servers: d.iceServers, until: Date.now() + (d.ttl || 3600) * 800 } : null))
      .catch(() => null)
      .then((v) => { clearTimeout(t); return v; });
  }

  // ---------- Tele (anfitrión de la sala) ----------
  function createRoom(code, handlers) {
    return LOCAL ? localRoom(code, handlers) : peerRoom(code, handlers);
  }

  function peerRoom(code, h) {
    const conns = new Map(); // connId -> conn
    const seen = new Set();  // acuses ya procesados (evita duplicados al reenviar)
    let peer, n = 0;
    function open() {
      peer = new Peer(PREFIX + code, peerOpts());
      peer.on('open', () => h.onReady && h.onReady());
      peer.on('connection', (conn) => {
        const cid = 'c' + (++n);
        let gone = false;
        conn.on('open', () => { conns.set(cid, conn); });
        conn.on('data', (d) => {
          // Se dio por perdida pero sigue hablando: vuelve a contar.
          if (gone && conn.open) { gone = false; conns.set(cid, conn); }
          // Un móvil que la tele no tiene apuntado (cruce de conexiones al volver de segundo plano) creía seguir
          // dentro y sus pulsaciones se tiraban: se le pide que entre otra vez y no se confirma nada hasta entonces.
          const who = () => { if (conn.open && h.knows && !h.knows(cid)) { conn.send({ __who: 1 }); return true; } return false; };
          if (d && d.__ping) { if (conn.open) conn.send({ __pong: 1 }); who(); return; }
          if (d && d.__k) {
            if (who()) return;
            // Mensaje con acuse: confirmar siempre y procesarlo una sola vez aunque llegue repetido.
            if (conn.open) conn.send({ __ack: d.__k });
            if (seen.has(d.__k)) return;
            seen.add(d.__k); if (seen.size > 2000) seen.delete(seen.values().next().value);
            h.onMessage(cid, d.m); return;
          }
          h.onMessage(cid, d);
        });
        const leave = () => { if (gone) return; gone = true; conns.delete(cid); h.onLeave(cid); };
        conn.on('close', leave);
        conn.on('error', leave);
      });
      // Vídeo en directo de un móvil (reto «No te rías»): se asocia a la conexión de datos de ese móvil.
      peer.on('call', (call) => {
        let cid = null;
        conns.forEach((c, id) => { if (c.peer === call.peer) cid = id; });
        if (!cid || !h.onCall) { try { call.close(); } catch (e) {} return; }
        h.onCall(cid, call);
      });
      peer.on('disconnected', () => { try { peer.reconnect(); } catch (e) {} });
      peer.on('error', (err) => {
        if (err.type === 'unavailable-id') { h.onError && h.onError('taken'); }
        else if (err.type === 'network' || err.type === 'server-error' || err.type === 'socket-error') {
          h.onError && h.onError('network');
          setTimeout(() => { if (peer.disconnected && !peer.destroyed) try { peer.reconnect(); } catch (e) {} }, 3000);
        }
      });
    }
    open();
    return {
      send(cid, msg) { const c = conns.get(cid); if (c && c.open) c.send(msg); },
      close() { try { peer.destroy(); } catch (e) {} }
    };
  }

  function localRoom(code, h) {
    const bc = new BroadcastChannel(PREFIX + code);
    const alive = new Map();
    bc.onmessage = (ev) => {
      const m = ev.data;
      if (m.to !== 'tv') return;
      if (m.kind === 'hello') { alive.set(m.from, Date.now()); bc.postMessage({ to: m.from, kind: 'welcome' }); return; }
      if (m.kind === 'bye') { alive.delete(m.from); h.onLeave(m.from); return; }
      if (m.kind === 'data') { alive.set(m.from, Date.now()); const d = m.data; if (d && d.__k) bc.postMessage({ to: m.from, kind: 'data', data: { __ack: d.__k } }); h.onMessage(m.from, d && d.__k ? d.m : d); }
    };
    setTimeout(() => h.onReady && h.onReady(), 50);
    return {
      send(cid, msg) { bc.postMessage({ to: cid, kind: 'data', data: msg }); },
      close() { bc.close(); }
    };
  }

  // ---------- Móvil (se une a una sala) ----------
  function joinRoom(code, handlers) {
    return LOCAL ? localJoin(code, handlers) : peerJoin(code, handlers);
  }

  function peerJoin(code, h) {
    let peer = null, conn = null, closed = false, timer = null, lastIn = 0;
    const me = Math.random().toString(36).slice(2, 8);
    let seq = 0;
    const pending = new Map(); // k -> { m, at, sent }: mensajes importantes hasta que la tele confirma
    const isOpen = () => conn && conn.open;
    // Si la conexión no se abre a tiempo no se espera para siempre: se pide el servidor puente y se repite.
    let watch = null, fails = 0, relay = null, asking = false, noRelay = false;
    const trying = () => h.onStatus && h.onStatus(noRelay ? 'wifi' : fails > 1 ? 'blocked' : 'connecting');
    function retry() { if (!closed) { clearTimeout(timer); timer = setTimeout(connect, 1500); } }
    function calm() { clearTimeout(watch); watch = null; }
    function stalled() {
      calm();
      if (closed || asking || isOpen()) return;
      fails++; asking = true;
      trying();
      clearTimeout(timer);
      const fresh = relay && Date.now() < relay.until;
      (fresh ? Promise.resolve(relay) : fetchRelay(code)).then((v) => {
        asking = false;
        if (closed || isOpen()) return;
        noRelay = !!(v && v.limit);
        relay = noRelay ? null : v;
        // Los servidores se fijan al crear el Peer: hay que empezar con uno nuevo.
        const old = peer; peer = null; conn = null;
        if (old) try { old.destroy(); } catch (e) {}
        trying();
        if (fails > 1) retry(); else connect();
      });
    }
    function connect() {
      if (closed || asking) return;
      trying();
      if (!watch) watch = setTimeout(stalled, relay ? 15000 : 6000);
      if (!peer || peer.destroyed) {
        const p = peer = new Peer(peerOpts(relay && relay.servers));
        p.on('open', () => { if (p === peer) dial(); });
        p.on('disconnected', () => { if (p === peer) try { p.reconnect(); } catch (e) {} });
        p.on('error', (err) => {
          if (p !== peer) return;
          if (err.type === 'peer-unavailable') { calm(); fails = 0; h.onStatus && h.onStatus('noroom'); }
          retry();
        });
      } else if (peer.open) dial();
      else { try { peer.reconnect(); } catch (e) {} retry(); }
    }
    function dial() {
      clearTimeout(timer);
      const old = conn;
      conn = null;
      if (old) { try { old.close(); } catch (e) {} }
      const c = peer.connect(PREFIX + code, { reliable: true });
      conn = c;
      let opened = false;
      // Los eventos de una conexión antigua ya no cuentan: antes podían lanzar otra
      // reconexión justo cuando la nueva estaba abriéndose y se perdían pulsaciones.
      c.on('open', () => {
        if (c !== conn) return;
        opened = true; calm(); fails = 0; noRelay = false;
        lastIn = Date.now();
        h.onStatus && h.onStatus('open');
        h.onOpen && h.onOpen();
        flush(true);
      });
      c.on('data', (d) => {
        if (c !== conn) return;
        lastIn = Date.now();
        if (d && d.__pong) return;
        if (d && d.__ack) { const p = pending.get(d.__ack); pending.delete(d.__ack); if (p && p.done) p.done(true); return; }
        if (d && d.__who) { h.onWho && h.onWho(); return; }
        h.onMessage(d);
      });
      const lost = () => { if (c !== conn) return; conn = null; if (!opened) { stalled(); return; } h.onStatus && h.onStatus('lost'); retry(); };
      c.on('close', lost);
      c.on('error', lost);
    }
    // Reenvía lo que la tele aún no ha confirmado. Lo que caduca sin confirmar (12 s, salvo que se diga otra cosa) se descarta.
    function flush(all) {
      const now = Date.now();
      for (const [k, p] of pending) {
        if (now - p.at > p.ttl) { pending.delete(k); if (p.done) p.done(false); continue; }
        if (isOpen() && (all || now - p.sent > 700)) { p.sent = now; try { conn.send({ __k: k, m: p.m }); } catch (e) {} }
      }
    }
    // Latido: si la tele deja de contestar (wifi de la tablet dormida, canal muerto sin aviso),
    // se reconecta en unos segundos en lugar de seguir enviando al vacío.
    function redial() { const c = conn; conn = null; try { c && c.close(); } catch (e) {} h.onStatus && h.onStatus('lost'); connect(); }
    const beat = setInterval(() => {
      if (closed) return;
      if (isOpen()) {
        try { conn.send({ __ping: 1 }); } catch (e) {}
        if (Date.now() - lastIn > 6000) { redial(); return; }
      }
      flush(false);
    }, 1500);
    const resend = setInterval(() => {
      if (closed || !pending.size) return;
      flush(false);
      // Con una pulsación esperando y la tele callada no se agota el latido: se reconecta antes.
      const now = Date.now();
      if (isOpen() && now - lastIn > 3500) for (const p of pending.values()) if (now - p.at > 3500) { redial(); break; }
    }, 350);
    connect();
    const wake = () => { if (!closed && document.visibilityState === 'visible' && (!isOpen() || Date.now() - lastIn > 3000)) connect(); };
    document.addEventListener('visibilitychange', wake);
    addEventListener('online', wake);
    addEventListener('pageshow', wake);
    return {
      send(msg) { if (isOpen()) try { conn.send(msg); } catch (e) {} },
      // Manda a la tele el vídeo de la cámara. Devuelve la llamada (para cerrarla) o null.
      call(stream) { try { return peer && peer.open ? peer.call(PREFIX + code, stream) : null; } catch (e) { return null; } },
      // Pulsaciones y decisiones: se guardan y se reenvían hasta que la tele las confirma.
      // done(true) al confirmarse; done(false) si caduca (ttl, en ms) sin que la tele la haya recibido.
      sendSure(msg, done, ttl) {
        const k = me + (++seq);
        pending.set(k, { m: msg, at: Date.now(), sent: 0, done, ttl: ttl || 12000 });
        flush(false);
      },
      close() {
        closed = true; clearTimeout(timer); calm(); clearInterval(beat); clearInterval(resend);
        document.removeEventListener('visibilitychange', wake); removeEventListener('online', wake); removeEventListener('pageshow', wake);
        try { peer.destroy(); } catch (e) {}
      }
    };
  }

  function localJoin(code, h) {
    const bc = new BroadcastChannel(PREFIX + code);
    const me = 'l' + Math.random().toString(36).slice(2, 8);
    bc.onmessage = (ev) => {
      const m = ev.data;
      if (m.to !== me) return;
      if (m.kind === 'welcome') { h.onStatus && h.onStatus('open'); h.onOpen && h.onOpen(); }
      if (m.kind === 'data') { const a = m.data && m.data.__ack; if (a) { const f = waiting.get(a); waiting.delete(a); if (f) f(true); } else h.onMessage(m.data); }
    };
    let seq = 0;
    const waiting = new Map();
    h.onStatus && h.onStatus('connecting');
    bc.postMessage({ to: 'tv', from: me, kind: 'hello' });
    addEventListener('pagehide', () => bc.postMessage({ to: 'tv', from: me, kind: 'bye' }));
    return {
      send(msg) { bc.postMessage({ to: 'tv', from: me, kind: 'data', data: msg }); },
      call() { return null; },
      sendSure(msg, done) { const k = me + (++seq); if (done) waiting.set(k, done); bc.postMessage({ to: 'tv', from: me, kind: 'data', data: { __k: k, m: msg } }); },
      close() { bc.postMessage({ to: 'tv', from: me, kind: 'bye' }); bc.close(); }
    };
  }

  window.QLSNet = { createRoom, joinRoom, LOCAL };
})();
