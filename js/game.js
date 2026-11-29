// ============================================================
// ASHES — O jogo
// Liga o 3D quando você aperta Start, move o jogador pelo mundo,
// cuida da pausa e desliga tudo quando você volta ao menu.
// ============================================================
(function () {
  'use strict';

  // O "motor 3D" (Three.js) fica na pasta lib/ e é carregado pelo index.html,
  // então o jogo abre com dois cliques e funciona até sem internet.

  // ---------- Jeito do jogador ----------
  const EYE_HEIGHT = 1.65;   // altura dos olhos (metros)
  const PLAYER_RADIUS = 0.35; // "largura" do jogador, para esbarrar nas coisas
  const WALK_SPEED = 3.2;    // metros por segundo
  const RUN_SPEED = 6.0;
  const MAX_PITCH = 1.45;    // até onde dá para olhar para cima/baixo

  const canvas = document.getElementById('game-canvas');
  const pauseMenu = document.getElementById('pause-menu');
  const message = document.getElementById('game-message');
  const messageText = document.getElementById('game-message-text');
  const messageBack = document.getElementById('game-message-back');
  const hint = document.getElementById('game-hint');
  const hintControls = document.getElementById('game-hint-controls');
  const debugInfo = document.getElementById('debug-info');
  const debugButton = document.getElementById('debug-button');
  const crosshair = document.querySelector('.crosshair');
  const hitButton = document.getElementById('hit-button');

  const canPointerLock = 'requestPointerLock' in canvas;
  const isTouchDevice = window.matchMedia('(pointer: coarse)').matches;
  const controls = window.Ashes.createControls(canvas);

  let THREE = null;
  let renderer = null;
  let camera = null;
  let world = null;
  let running = false; // está na tela do jogo?
  let paused = false;
  let frameId = 0;
  let lastTime = 0;
  let hintTimer = 0;
  let debugOn = false;   // modo "Physics view" ligado?
  let strikeCooldown = 0; // tempo até poder golpear de novo
  let aim = null;         // direção para onde a câmera olha (para golpear)
  let debugTimer = 0;

  const player = { x: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vz: 0, step: 0 };
  window.Ashes.player = player; // posição do jogador (útil no futuro, por exemplo para salvar o jogo)

  function controlMode() {
    return window.Ashes.settings.controls; // 'keyboard' ou 'touch'
  }

  // ---------- Entrar no jogo ----------
  function start() {
    running = true;
    paused = false;
    pauseMenu.hidden = true;
    hideMessage();
    document.body.classList.remove('game-paused');
    document.body.classList.toggle('touch-controls', controlMode() === 'touch');

    // Cria o mundo na primeira vez (se der errado, aparece uma mensagem)
    if (!world && !createWorld()) return;

    resetPlayer();
    resize();
    showHint();
    controls.setEnabled(true);
    lastTime = performance.now();
    cancelAnimationFrame(frameId);
    frameId = requestAnimationFrame(loop);

    // No PC, "prende" o mouse no jogo. Precisa ser agora, enquanto o clique no Start ainda vale.
    // Se o navegador não deixar, aparece a pausa com o botão "Resume".
    if (controlMode() === 'keyboard') requestMouseLock();
  }

  // ---------- Sair do jogo (voltar ao menu) ----------
  function stop() {
    running = false;
    paused = false;
    cancelAnimationFrame(frameId);
    controls.setEnabled(false);
    pauseMenu.hidden = true;
    hideMessage();
    hint.classList.remove('visible');
    document.body.classList.remove('game-paused', 'touch-controls');
    if (document.pointerLockElement) document.exitPointerLock();
  }

  // ---------- Criar o mundo (só na primeira vez) ----------
  function createWorld() {
    THREE = window.THREE;
    if (!THREE) {
      showMessage("The 3D engine is missing. Keep the 'lib' folder next to index.html.", true);
      return false;
    }
    try {
      renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, powerPreference: 'high-performance' });
    } catch (e) {
      showMessage("This browser can't show 3D graphics.", true);
      return false;
    }
    // Celular desenha com um pouco menos de detalhe, para ficar leve e rápido
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isTouchDevice ? 1.5 : 2));
    camera = new THREE.PerspectiveCamera(75, 1, 0.1, 400);
    camera.rotation.order = 'YXZ'; // gira primeiro para os lados, depois para cima/baixo
    aim = new THREE.Vector3();
    world = window.Ashes.buildWorld(THREE);
    window.Ashes.world = world; // (útil para testes e para investigar problemas)
    return true;
  }

  function resetPlayer() {
    player.x = world.spawn.x;
    player.z = world.spawn.z;
    player.yaw = world.spawn.yaw;
    player.pitch = 0;
    player.vx = player.vz = 0;
    player.step = 0;
    placeCamera(0);
  }

  // ---------- A cada quadro (umas 60 vezes por segundo) ----------
  function loop(now) {
    if (!running) return;
    frameId = requestAnimationFrame(loop);
    const dt = Math.min((now - lastTime) / 1000, 0.05);
    lastTime = now;
    if (paused) return; // pausado: a imagem fica parada
    update(dt);
    renderer.render(world.scene, camera);
  }

  function update(dt) {
    // Olhar em volta
    const look = controls.takeLook();
    player.yaw -= look.x;
    player.pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, player.pitch - look.y));

    // Andar: transforma "frente/lado" na direção para onde você está olhando
    const move = controls.getMove();
    const speed = move.run ? RUN_SPEED : WALK_SPEED;
    const sin = Math.sin(player.yaw);
    const cos = Math.cos(player.yaw);
    const targetVX = (-sin * move.y + cos * move.x) * speed;
    const targetVZ = (-cos * move.y - sin * move.x) * speed;
    const smooth = 1 - Math.exp(-12 * dt); // acelera e freia suavemente
    player.vx += (targetVX - player.vx) * smooth;
    player.vz += (targetVZ - player.vz) * smooth;

    let x = player.x + player.vx * dt;
    let z = player.z + player.vz * dt;

    // Esbarrar em árvores, pedras, casas...: empurra o jogador para fora
    const obstacles = world.obstacles;
    for (let i = 0; i < obstacles.length; i++) {
      const o = obstacles[i];
      const dx = x - o.x;
      const dz = z - o.z;
      if (o.hw) {
        // Caixa (casas): olha a posição do jogador "do ponto de vista" da casa
        let lx = dx * o.cos - dz * o.sin;
        let lz = dx * o.sin + dz * o.cos;
        if (Math.abs(lx) > o.hw + PLAYER_RADIUS || Math.abs(lz) > o.hd + PLAYER_RADIUS) continue;
        const nearX = Math.max(-o.hw, Math.min(o.hw, lx)); // ponto da caixa mais perto do jogador
        const nearZ = Math.max(-o.hd, Math.min(o.hd, lz));
        const ox = lx - nearX;
        const oz = lz - nearZ;
        const d2 = ox * ox + oz * oz;
        if (d2 >= PLAYER_RADIUS * PLAYER_RADIUS) continue;
        if (d2 > 0.000001) {
          const d = Math.sqrt(d2);
          lx = nearX + (ox / d) * PLAYER_RADIUS;
          lz = nearZ + (oz / d) * PLAYER_RADIUS;
        } else if (o.hw - Math.abs(lx) < o.hd - Math.abs(lz)) {
          lx = (lx < 0 ? -1 : 1) * (o.hw + PLAYER_RADIUS); // ficou dentro: sai pelo lado mais perto
        } else {
          lz = (lz < 0 ? -1 : 1) * (o.hd + PLAYER_RADIUS);
        }
        x = o.x + lx * o.cos + lz * o.sin;
        z = o.z - lx * o.sin + lz * o.cos;
      } else {
        // Círculo (árvores, pedras, postes...)
        const min = o.r + PLAYER_RADIUS;
        const d2 = dx * dx + dz * dz;
        if (d2 < min * min) {
          const d = Math.sqrt(d2) || 0.0001;
          x = o.x + (dx / d) * min;
          z = o.z + (dz / d) * min;
        }
      }
    }

    // Não deixa sair do mapa
    const r = Math.hypot(x, z);
    if (r > world.radius) {
      x *= world.radius / r;
      z *= world.radius / r;
    }

    player.x = x;
    player.z = z;

    // Balanço da cabeça ao andar
    const moving = Math.hypot(player.vx, player.vz);
    player.step += dt * moving * 2.4;
    placeCamera(Math.sin(player.step) * 0.045 * Math.min(1, moving / WALK_SPEED));

    world.update(dt, player);

    strikeCooldown = Math.max(0, strikeCooldown - dt);

    // Atualiza o painel da física umas 4 vezes por segundo
    debugTimer += dt;
    if (debugOn && debugTimer > 0.25) {
      debugTimer = 0;
      updateDebugInfo();
    }
  }

  function placeCamera(bob) {
    camera.position.set(player.x, world.heightAt(player.x, player.z) + EYE_HEIGHT + bob, player.z);
    camera.rotation.set(player.pitch, player.yaw, 0);
  }

  // ---------- Pausa ----------
  function pause() {
    // Só pausa com o mundo pronto e sem nenhuma mensagem na tela
    if (!running || paused || !world || !message.hidden) return;
    paused = true;
    controls.setEnabled(false);
    pauseMenu.hidden = false;
    document.body.classList.add('game-paused');
    if (document.pointerLockElement === canvas) document.exitPointerLock();
    if (controlMode() === 'keyboard') {
      pauseMenu.querySelector('[data-action="resume"]').focus({ preventScroll: true });
    }
  }

  function resume() {
    // No PC, o jogo continua quando o mouse for "preso" de novo
    if (controlMode() === 'keyboard' && canPointerLock) {
      requestMouseLock();
      return;
    }
    unpause();
  }

  function unpause() {
    if (!paused) return;
    paused = false;
    pauseMenu.hidden = true;
    document.body.classList.remove('game-paused');
    if (world) controls.setEnabled(true);
    lastTime = performance.now();
  }

  // ---------- Mouse preso no jogo (PC) ----------
  function requestMouseLock() {
    if (!canPointerLock) return;
    try {
      const result = canvas.requestPointerLock();
      if (result && result.catch) result.catch(pause); // navegador recusou: mostra a pausa
    } catch (e) {
      pause();
    }
  }

  document.addEventListener('pointerlockchange', function () {
    if (document.pointerLockElement === canvas) {
      unpause();
    } else if (running && controlMode() === 'keyboard') {
      pause(); // apertou Esc: o navegador solta o mouse e o jogo pausa
    }
  });
  document.addEventListener('pointerlockerror', pause);

  // Clicou no jogo e o mouse não estava preso? Prende.
  canvas.addEventListener('click', function () {
    if (running && !paused && controlMode() === 'keyboard' && document.pointerLockElement !== canvas) {
      requestMouseLock();
    }
  });

  // ---------- Botões e teclas ----------
  document.addEventListener('click', function (event) {
    const button = event.target.closest('button');
    if (!button || !running) return;
    if (button.dataset.action === 'pause') pause();
    if (button.dataset.action === 'resume') resume();
    if (button.dataset.action === 'debug') setDebug(!debugOn);
  });

  document.addEventListener('keydown', function (event) {
    if (!running || paused) return;
    if (event.key === 'Escape' || event.key === 'p' || event.key === 'P') pause();
  });

  // Trocou de aba ou de aplicativo: pausa
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) pause();
  });

  // ---------- Tamanho da tela ----------
  function resize() {
    if (!renderer) return;
    const width = window.innerWidth;
    const height = window.innerHeight;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    if (running && world) renderer.render(world.scene, camera);
  }
  window.addEventListener('resize', resize);

  // ---------- Mensagens na tela ----------
  function showMessage(text, withBackButton) {
    messageText.textContent = text;
    messageBack.hidden = !withBackButton;
    message.hidden = false;
  }

  function hideMessage() {
    message.hidden = true;
  }

  // ---------- Modo "Physics view": mostra colisores, esqueleto e números do aldeão ----------
  function setDebug(on) {
    debugOn = on;
    debugButton.textContent = 'Physics view: ' + (on ? 'On' : 'Off');
    debugInfo.hidden = !on;
    if (world) {
      world.setDebug(on);
      renderer.render(world.scene, camera);
    }
    updateDebugInfo();
  }

  function updateDebugInfo() {
    if (!debugOn || !world) return;
    const info = world.npcInfo();
    if (!info) { debugInfo.textContent = 'No physics character'; return; }
    const h = info.health;
    const r = function (v) { return Math.round(v); };
    const filled = Math.round(info.stability / 10);
    debugInfo.textContent =
      'Active ragdoll · test villager\n' +
      'Body: ' + info.heightM.toFixed(2) + ' m · ' + info.mass.toFixed(1) + ' kg · ' + info.build + ' · fitness ' + info.fitness.toFixed(2) + '\n' +
      'Bones ' + info.bones + ' · Colliders ' + info.colliders + ' · Joints ' + info.joints + ' · Tris ' + info.triangles.toLocaleString('en-US') + '\n' +
      'State: ' + info.condition + '\n' +
      'Stability [' + '█'.repeat(filled) + '·'.repeat(10 - filled) + '] ' + r(info.stability) + '\n' +
      'On the ground: ' + (info.support.length ? info.support.map(function (n) {
        return { footL: 'L foot', footR: 'R foot', shinL: 'L knee', shinR: 'R knee', forearmL: 'L hand', forearmR: 'R hand' }[n];
      }).join(', ') : 'nothing') + '\n' +
      'Invisible help: ' + r(info.invisibleHelp) + ' N·m\n' +
      'Health: head ' + r(h.head) + ' · torso ' + r(h.torso) + '\n' +
      '        arms ' + r(h.armL) + '/' + r(h.armR) + ' · legs ' + r(h.legL) + '/' + r(h.legR) +
      (info.lastHit ? '\nLast hit: ' + info.lastHit : '');
  }

  // ---------- Golpear: acerta o que estiver na mira (no meio da tela) ----------
  function strike() {
    if (!running || paused || !world || strikeCooldown > 0) return;
    strikeCooldown = 0.35;
    camera.getWorldDirection(aim);
    const fast = Math.hypot(player.vx, player.vz) > WALK_SPEED + 0.5; // correndo: golpe mais forte
    const result = world.strike(camera.position, aim, fast ? 1.5 : 1);
    // A mira pisca: vermelha se acertou, branca se errou
    crosshair.classList.remove('hit', 'miss');
    void crosshair.offsetWidth; // (reinicia a animação)
    crosshair.classList.add(result ? 'hit' : 'miss');
    if (debugOn) updateDebugInfo();
  }

  // PC: botão esquerdo do mouse (com o mouse preso no jogo) ou a tecla F
  canvas.addEventListener('mousedown', function (event) {
    if (event.button === 0 && document.pointerLockElement === canvas) strike();
  });
  document.addEventListener('keydown', function (event) {
    if (event.code === 'KeyF') strike();
  });
  // Celular: botão HIT (reage no toque, sem esperar soltar o dedo)
  hitButton.addEventListener('pointerdown', function (event) {
    event.preventDefault();
    strike();
  });

  function showHint() {
    hintControls.textContent = controlMode() === 'touch'
      ? 'Left thumb: walk (edge to run)  ·  Right thumb: look  ·  HIT: strike'
      : 'W A S D: walk  ·  Mouse: look  ·  Shift: run  ·  Click: strike  ·  Esc: pause';
    hint.classList.add('visible');
    clearTimeout(hintTimer);
    hintTimer = setTimeout(function () { hint.classList.remove('visible'); }, 7000);
  }

  // ---------- Ouve o menu: entrou ou saiu da tela do jogo ----------
  document.addEventListener('ashes:screen', function (event) {
    if (event.detail.name === 'game') start();
    else if (event.detail.previous === 'game') stop();
  });
})();
