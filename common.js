// Datos y utilidades compartidas por la tele y el móvil.
window.QLS = {
  LEVELS: {
    i: { name: 'Infantil', time: 25, color: '#2ad1bf' },
    m: { name: 'Medio', time: 20, color: '#ff9a3c' },
    e: { name: 'Experto', time: 15, color: '#f0568f' }
  },
  LEVEL_ORDER: ['i', 'm', 'e'],
  MAX_PLAYERS: 10,
  COLORS: ['#ff5a3c', '#ffd23f', '#2ad1bf', '#5b8cff', '#b46cff', '#ff7ab6', '#9be15d', '#f2f2f2', '#c89060', '#1faa4a'],
  LETTERS: ['A', 'B', 'C', 'D'],
  // Colores de los botones de respuesta (iguales en la tele y en el móvil).
  OPT_COLORS: ['#ff4d5e', '#3d8bff', '#ffc531', '#2ad1bf'],
  SHORT_CAT: { 'Ciencia y naturaleza': 'Ciencia', 'Cine y series': 'Cine', 'Arte y letras': 'Arte' },
  // Al añadir o cambiar un reto, vuelve a generar instrucciones.pdf (el enlace va en el correo de compra):
  // node /mnt/project-files/quien-lo-sabe/instrucciones/fuente/generar.js <repo> y copia el PDF a la raíz.
  ROUNDS: {
    1: { kind: 'q', min: 1, name: 'Todos a una', rule: 'Ocho preguntas rápidas. Acertar vale 100 puntos y la velocidad suma hasta 50 más.', how: [['❓', 'Lee la pregunta en la tele'], ['👆', 'Pulsa A, B, C o D'], ['⚡', 'Más rápido, más puntos']] },
    2: { kind: 'q', min: 3, name: '¿Quién lo sabe?', rule: 'Antes de cada pregunta, vota en secreto qué rival acertará. Tu pronóstico vale 75 puntos.', how: [['🤫', 'Vota quién acertará'], ['👆', 'Responde la pregunta'], ['🎯', 'Si aciertas el voto: +75']] },
    3: { kind: 'q', min: 3, name: 'El duelo', rule: 'El último del marcador reta a un rival y elige categoría. Tres preguntas cara a cara. El resto apuesta por uno de los dos.', how: [['🥊', 'El último reta a un rival'], ['⚔️', '3 preguntas cara a cara'], ['💰', 'Los demás apuestan']] },
    4: { kind: 'q', min: 1, name: 'El panel', rule: 'Doce casillas de 100, 200 y 300 puntos. Por turnos, cada uno elige una y todos responden. Dos esconden sorpresas.', how: [['🔢', 'Elige una casilla'], ['👥', 'Todos responden'], ['🎁', 'Dos esconden sorpresa']] },
    6: { kind: 'voz', min: 1, name: 'El karaoke', rule: 'Cada concursante canta un trozo de una canción con el móvil cerca de la boca. El móvil escucha la afinación y da hasta 300 puntos.', how: [['🎤', 'Canta el trozo'], ['📈', 'Afina bien'], ['🏆', 'Hasta 300 puntos']] },
    7: { kind: 'q', min: 2, name: 'El botón rojo', rule: 'Un solo pulsador. Se abre primero para Infantil, luego para Medio y luego para Experto. Quien pulsa responde: si acierta suma 100 y si falla queda eliminado. El último en pie gana 300.', how: [['🔴', 'Pulsa el primero'], ['🗣️', 'Responde tú solo'], ['❌', 'Si fallas, eliminado']] },
    8: { kind: 'mov', min: 2, name: 'Las estatuas', rule: 'Baila con el móvil en la mano mientras suena la música. Cuando se pare, ¡quieto como una estatua! Quien se mueva, o deje de bailar con música, queda eliminado. El último en pie gana 300.', how: [['💃', 'Con música: ¡baila!'], ['🗿', 'Sin música: ¡quieto!'], ['🏆', 'Último en pie: +300']] },
    9: { kind: 'mov', min: 1, name: 'Pulso de cirujano', rule: 'Mantén la bola en el centro de la pantalla del móvil inclinándolo con cuidado. Cuidado con los terremotos. Cuanto más tiempo en el centro, más puntos: hasta 300.', how: [['📱', 'Inclina el móvil'], ['🎯', 'Bola en el centro'], ['⏱️', 'Más tiempo, más puntos']] },
    10: { kind: 'voz', min: 2, name: 'Tararéalo', rule: 'Por turnos, uno recibe una canción secreta en el móvil y la tararea sin letra. Los demás eligen cuál es: acertar vale hasta 150. El que tararea gana 60 por cada acierto, pero si nadie la adivina pierde 100.', how: [['🤫', 'Uno recibe una canción'], ['🎵', 'La tararea sin letra'], ['👆', 'Los demás la adivinan']] },
    11: { kind: 'voz', min: 1, name: 'El eco', rule: 'Por turnos. La tele toca una melodía de 3 notas y la repites cantando nota a nota, con el móvil cerca de la boca: cada nota se marca en verde o en rojo. Si las aciertas todas, una nota más; si fallas alguna, se acaba tu turno. Ranking final: quien llegue más lejos gana 300.', how: [['👂', 'Escucha la melodía'], ['🎤', 'Cántala nota a nota'], ['🟢', 'Todas verdes: una más']] },
    12: { kind: 'voz', min: 1, name: 'Aguanta la nota', rule: 'Por turnos. Suena una nota: cántala y mantenla sin desafinar todo lo que puedas. Da igual la octava. Ranking final: quien más aguante gana 300.', how: [['👂', 'Escucha la nota'], ['🎤', 'Cántala, uno a uno'], ['⏱️', 'Quien más aguante gana']] },
    13: { kind: 'voz', min: 1, name: 'El ascensor', rule: 'Por turnos. Tu voz mueve la bola: más aguda, sube; más grave, baja; en silencio, se queda a la misma altura. Cruza los túneles sin chocar. Ranking final: quien llegue antes a la meta gana 300.', how: [['⬆️', 'Voz aguda: sube'], ['⬇️', 'Voz grave: baja'], ['🧱', 'Cruza los túneles']] },
    14: { kind: 'cam', min: 2, name: 'No te rías', rule: 'Por parejas. El gracioso apunta la cámara trasera de su móvil a la cara de su rival y tiene 25 segundos para hacerle reír. Si el móvil detecta una sonrisa, el gracioso gana 200 puntos; si el rival aguanta serio, se los lleva él. Jugad con buena luz y la cara de frente.', how: [['📷', 'Apunta la cámara a la cara del rival'], ['🤡', '25 s para hacerle reír'], ['💡', 'Con buena luz y de frente']] },
    15: { kind: 'dib', min: 2, name: 'Adivina mi dibujo', rule: 'Por turnos, cada uno dibuja en su móvil una palabra secreta y el dibujo sale en la tele en directo. Los demás eligen qué es: acertar vale hasta 150 y fallar resta 50. Si nadie lo adivina, el dibujante pierde 100. Al final, el dibujo que más gente acertó y más rápido gana 150.', how: [['✏️', 'Dibuja la palabra secreta'], ['📺', 'Los demás la adivinan en la tele'], ['🏆', 'Premio al dibujo más claro']] },
    16: { kind: 'img', min: 1, name: 'La Imagen Misteriosa', rule: 'Muy atentos a la pantalla: la imagen se va desvelando poco a poco. Son seis imágenes, las mismas para todos. Responde cuando la reconozcas: empieza valiendo 200 puntos y va bajando hasta 50. Solo hay un intento por imagen.', how: [['🖼️', 'La imagen se va desvelando'], ['👆', 'Pulsa A, B, C o D cuando la sepas'], ['⚡', 'Cuanto antes, más puntos']] },
    5: { kind: 'q', min: 1, name: 'La final', rule: 'Escalera de diez peldaños. Tus puntos te dan ventaja de salida y cada acierto te sube uno. Quien llegue arriba primero suma 300 puntos. El concurso lo gana quien tenga más puntos en total.', how: [['🪜', 'Escalera de 10 peldaños'], ['✅', 'Cada acierto, un peldaño'], ['🏆', 'Primero arriba: +300']] }
  },
  // Concurso por defecto: todos los retos en este orden (el karaoke, 6, está aparcado).
  // kind: q = preguntas, voz = reto de voz (micrófono), mov = prueba de movimiento (sensores), cam = cámara, dib = dibujo, img = imágenes.
  // min: concursantes necesarios; los de 3 se saltan solos cuando juegan 2.
  DEFAULT_PLAN: [1, 10, 2, 11, 3, 8, 16, 12, 4, 15, 14, 9, 13, 7, 5],
  KINDS: { q: { name: 'Preguntas', ico: '❓' }, voz: { name: 'Voz', ico: '🎤' }, mov: { name: 'Movimiento', ico: '💃' }, cam: { name: 'Cámara', ico: '📷' }, dib: { name: 'Dibujo', ico: '✏️' }, img: { name: 'Imágenes', ico: '🖼️' } },
  // «Adivina mi dibujo»: colores y grosores del lápiz (el último color es la goma) y el trazo común
  // a la tele y al móvil. Los puntos van en coordenadas de 0 a 1000 como lista plana [x, y, x, y…].
  DIB: { colors: ['#1d1d35', '#ff3b30', '#2f6bff', '#1fae55', '#ffc400', '#8a5a2b', '#ff6fb1', '#ffffff'], widths: [7, 18, 42] },
  dibStroke(cx, s, W, from) {
    const f = W / 1000, p = s.p, D = QLS.DIB;
    if (!p || p.length < 2) return;
    cx.strokeStyle = cx.fillStyle = D.colors[s.c] || D.colors[0];
    const lw = (D.widths[s.w] || D.widths[1]) * f * (s.c === D.colors.length - 1 ? 1.6 : 1);
    cx.lineWidth = lw; cx.lineCap = 'round'; cx.lineJoin = 'round';
    if (p.length === 2) { cx.beginPath(); cx.arc(p[0] * f, p[1] * f, lw / 2, 0, Math.PI * 2); cx.fill(); return; }
    const i0 = Math.max(0, (from || 0) - 2);
    cx.beginPath(); cx.moveTo(p[i0] * f, p[i0 + 1] * f);
    for (let i = i0 + 2; i < p.length; i += 2) cx.lineTo(p[i] * f, p[i + 1] * f);
    cx.stroke();
  },
  dibPaint(cx, strokes, W) {
    cx.fillStyle = '#fff'; cx.fillRect(0, 0, W, W);
    (strokes || []).forEach((s) => QLS.dibStroke(cx, s, W, 0));
  },
  esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  },
  wakeLock() {
    const req = () => { try { navigator.wakeLock && navigator.wakeLock.request('screen').catch(() => {}); } catch (e) {} };
    req();
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') req(); });
  }
};
