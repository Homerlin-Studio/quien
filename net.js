// Conexión tele <-> móviles.
// Producción: WebRTC con PeerJS (servidor de señalización público de PeerJS).
// Pruebas: ?local=1 usa BroadcastChannel entre pestañas del mismo navegador.
(function () {
  const PREFIX = 'quienlosabe-v1-';
  const LOCAL = new URLSearchParams(location.search).has('local');

  // ---------- Tele (anfitrión de la sala) ----------
  function createRoom(code, handlers) {
    return LOCAL ? localRoom(code, handlers) : peerRoom(code, handlers);
  }

  function peerRoom(code, h) {
    const conns = new Map(); // connId -> conn
    const seen = new Set();  // acuses ya procesados (evita duplicados al reenviar)
    let peer, n = 0;
    function open() {
      peer = new Peer(PREFIX + code, { debug: 0 });
      peer.on('open', () => h.onReady && h.onReady());
      peer.on('connection', (conn) => {
        const cid = 'c' + (++n);
        conn.on('open', () => { conns.set(cid, conn); });
        conn.on('data', (d) => {
          if (d && d.__ping) { if (conn.open) conn.send({ __pong: 1 }); return; }
          if (d && d.__k) {
            // Mensaje con acuse: confirmar siempre y procesarlo una sola vez aunque llegue repetido.
            if (conn.open) conn.send({ __ack: d.__k });
            if (seen.has(d.__k)) return;
            seen.add(d.__k); if (seen.size > 2000) seen.delete(seen.values().next().value);
            h.onMessage(cid, d.m); return;
          }
          h.onMessage(cid, d);
        });
        let gone = false;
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
      if (m.kind === 'data') { alive.set(m.from, Date.now()); const d = m.data; h.onMessage(m.from, d && d.__k ? d.m : d); }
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
    function retry() { if (!closed) { clearTimeout(timer); timer = setTimeout(connect, 1500); } }
    function connect() {
      if (closed) return;
      h.onStatus && h.onStatus('connecting');
      if (!peer || peer.destroyed) {
        peer = new Peer({ debug: 0 });
        peer.on('open', dial);
        peer.on('disconnected', () => { try { peer.reconnect(); } catch (e) {} });
        peer.on('error', (err) => {
          if (err.type === 'peer-unavailable') h.onStatus && h.onStatus('noroom');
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
      // Los eventos de una conexión antigua ya no cuentan: antes podían lanzar otra
      // reconexión justo cuando la nueva estaba abriéndose y se perdían pulsaciones.
      c.on('open', () => {
        if (c !== conn) return;
        lastIn = Date.now();
        h.onStatus && h.onStatus('open');
        h.onOpen && h.onOpen();
        flush(true);
      });
      c.on('data', (d) => {
        if (c !== conn) return;
        lastIn = Date.now();
        if (d && d.__pong) return;
        if (d && d.__ack) { pending.delete(d.__ack); return; }
        h.onMessage(d);
      });
      const lost = () => { if (c !== conn) return; conn = null; h.onStatus && h.onStatus('lost'); retry(); };
      c.on('close', lost);
      c.on('error', lost);
    }
    // Reenvía lo que la tele aún no ha confirmado. Lo que lleva más de 12 s sin confirmar se descarta.
    function flush(all) {
      const now = Date.now();
      for (const [k, p] of pending) {
        if (now - p.at > 12000) { pending.delete(k); continue; }
        if (isOpen() && (all || now - p.sent > 700)) { p.sent = now; try { conn.send({ __k: k, m: p.m }); } catch (e) {} }
      }
    }
    // Latido: si la tele deja de contestar (wifi de la tablet dormida, canal muerto sin aviso),
    // se reconecta en unos segundos en lugar de seguir enviando al vacío.
    const beat = setInterval(() => {
      if (closed) return;
      if (isOpen()) {
        try { conn.send({ __ping: 1 }); } catch (e) {}
        if (Date.now() - lastIn > 6000) { conn = null; h.onStatus && h.onStatus('lost'); connect(); return; }
      }
      flush(false);
    }, 1500);
    const resend = setInterval(() => { if (!closed && pending.size) flush(false); }, 350);
    connect();
    const wake = () => { if (!closed && document.visibilityState === 'visible' && (!isOpen() || Date.now() - lastIn > 3000)) connect(); };
    document.addEventListener('visibilitychange', wake);
    addEventListener('online', wake);
    addEventListener('pageshow', wake);
    return {
      send(msg) { if (isOpen()) try { conn.send(msg); } catch (e) {} },
      // Pulsaciones y decisiones: se guardan y se reenvían hasta que la tele las confirma.
      // Manda a la tele el vídeo de la cámara. Devuelve la llamada (para cerrarla) o null.
      call(stream) { try { return peer && peer.open ? peer.call(PREFIX + code, stream) : null; } catch (e) { return null; } },
      sendSure(msg) {
        const k = me + (++seq);
        pending.set(k, { m: msg, at: Date.now(), sent: 0 });
        flush(false);
      },
      close() {
        closed = true; clearTimeout(timer); clearInterval(beat); clearInterval(resend);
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
      if (m.kind === 'data') h.onMessage(m.data);
    };
    h.onStatus && h.onStatus('connecting');
    bc.postMessage({ to: 'tv', from: me, kind: 'hello' });
    addEventListener('pagehide', () => bc.postMessage({ to: 'tv', from: me, kind: 'bye' }));
    return {
      send(msg) { bc.postMessage({ to: 'tv', from: me, kind: 'data', data: msg }); },
      call() { return null; },
      sendSure(msg) { bc.postMessage({ to: 'tv', from: me, kind: 'data', data: msg }); },
      close() { bc.postMessage({ to: 'tv', from: me, kind: 'bye' }); bc.close(); }
    };
  }

  window.QLSNet = { createRoom, joinRoom, LOCAL };
})();
