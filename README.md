# ¿Quién lo sabe? (prototipo)

Concurso para jugar en casa: la tele hace de plató y cada móvil es un pulsador.

- Tele: abre la web (o `?tv=1`). Muestra un QR y un código de 4 letras.
- Móvil: escanea el QR (abre `?s=CODIGO`), elige nombre, color y nivel.
- El primero en entrar es el anfitrión: empieza, pausa y salta preguntas.
- Mando de la tele: flechas, OK y Atrás (pausa).
- Rondas: 1 «Todos a una», 2 «¿Quién lo sabe?» (votos), 3 «El duelo» (reto y apuestas), 4 «El panel» (12 casillas, dos sorpresas) y 5 «La final» (escalera).
- Configurador de retos (sala → «Retos»): incluir, quitar y ordenar los retos; se guarda en la tele (`qls-plan`) y la partida sigue exactamente esa lista. Los retos con `min: 3` en `common.js` (¿Quién lo sabe? y El duelo) se saltan solos con 2 concursantes.
- Tienda y licencias (Supabase): `cuenta.html` (registro con código por email, compra con Stripe o PayPal, canjear códigos, autorizar la tele), `admin.html` (panel), `gate.js` (la tele pide un QR que autoriza el móvil del dueño; una pantalla activa por licencia). Servidor en `supabase/`; puesta en marcha en `supabase/README-tienda.md`. Sin `supabaseUrl` en `config.js`, todo queda apagado y el juego funciona como antes.
- Portada comercial: `inicio.html` (la raíz sin parámetros redirige allí; la tele entra con `?tv=1` y los móviles con `?s=CODIGO`). El precio sale solo de `config.js`.
- Retos de voz (sustituyen al karaoke; el juego no reproduce ninguna canción, solo voces y melodías generadas): «Tararéalo» (uno tararea una canción muy conocida que solo ve en su móvil y los demás la adivinan; si nadie acierta pierde 100), «El eco» (repetir melodías cada vez más largas, eliminatoria), «Aguanta la nota» (mantener afinada una nota el máximo tiempo) y «El ascensor» (la voz sube y baja una bola que debe cruzar los agujeros de los muros; gana el más rápido). Lista de canciones en `hums.js` (una para infantil y medio, otra para expertos; manda el nivel de quien tararea); el tono se mide en el móvil (`pitch.js`), sin grabaciones.
- El botón rojo (antes de la final): una pregunta por nivel; el pulsador se abre primero para Infantil, 2 s después para Medio y 4 s después para Experto. Quien pulsa responde: acierto +100, fallo = eliminado (rebote para el resto). El último en pie gana 300.
- Pruebas físicas (se quitan en la sala con «Pruebas físicas: no»): retos de voz, «Las estatuas» (eliminatoria con el acelerómetro: moverse con la música parada o quedarse quieto con música elimina; margen 1 s que baja a 0,6 s, igual para todos) y «Pulso de cirujano» (bola en el centro inclinando el móvil, con terremotos; hasta 300 puntos).
- «No te rías» (cámara): por parejas, el gracioso apunta la cámara trasera de su móvil a la cara del rival y tiene 25 s para hacerle reír. La sonrisa se detecta en el propio móvil con MediaPipe Face Landmarker (`risa.js`, archivos en `vendor/mediapipe/`, licencia Apache 2.0; `vendor/mediapipe/legacy/` es la 0.10.21 sin SIMD, para iPhone con iOS anterior al 16.4). Si el detector no arranca, el gracioso marca la risa con un botón; a la tele solo viajan el nivel de sonrisa y fotos pequeñas, que no se guardan.
- «Adivina mi dibujo» (`dibujos.js`): por turnos, cada uno dibuja con el dedo una palabra secreta (según su nivel) y los trazos llegan a la tele en directo; los demás eligen entre A/B/C/D. Acertar 100 + hasta 50 por rapidez, fallar −50, sin respuesta 0; si nadie acierta, el dibujante −100. Al final, premio automático al dibujo más claro (sin votos, para que no haya trampas): el que más concursantes acertaron y, si empatan, el que se acertó antes de media; +150. Si ningún dibujo tuvo aciertos, no hay premio.
- «La Imagen Misteriosa» (`imagenes.js`, fotos en `img/misterio/`): seis imágenes por partida, las mismas y con las mismas opciones para todos. Se desvelan de cuatro formas (alejándose, pixelada, borrosa o por casillas) en 25 s; un solo intento, el acierto vale de 200 a 50 según lo que se tarde y fallar no resta. Solo se usan imágenes de dominio público o CC0; la procedencia de cada una está en `img/misterio/FUENTES.md`.
- Ensayo de canciones: `?tv=1&ensayo=1` reproduce cada canción con la melodía guía y permite activarla o quitarla del juego en esa tele. Las marcadas «por revisar» se transcribieron de memoria.
- Móvil: solo botones A/B/C/D grandes; la pregunta se lee en la tele.
- Banco: 64 huecos × 3 niveles = 192 preguntas (questions.js).
- Conexión tele–móviles: WebRTC con PeerJS (servidor de señalización público).
- Pruebas en un solo ordenador: añade `&local=1` (pestañas del mismo navegador).
- Es una web estática: se puede servir desde GitHub Pages o cualquier hosting.

## Créditos de sonido
- Muestras de instrumentos (carpeta `sounds/`): FluidR3 GM SoundFont, © 2000-2002, 2008, 2013 Frank Wen, licencia MIT, convertidas a MP3 por el paquete npm `soundfont-for-samplers` (MIT).
- Muestras de las canciones originales: reproductor oficial incrustado de Spotify (identificadores en `songs.js`, objeto `SPOTIFY`).
