// ============================================================
// ASHES — O jogo
// Liga o 3D quando você aperta Start, move o jogador pelo mundo,
// cuida da pausa e desliga tudo quando você volta ao menu.
// ============================================================
(function () {
  'use strict';

  // O "motor 3D" (Three.js) é baixado da internet. Se o primeiro endereço falhar, tenta o segundo.
  const THREE_URLS = [
    'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js',
    'https://unpkg.com/three@0.170.0/build/three.module.min.js',
  ];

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

  const canPointerLock = 'requestPointerLock' in canvas;
  const isTouchDevice = window.matchMedia('(pointer: coarse)').matches;
  const controls = window.Ashes.createControls(canvas);

  let THREE = null;
  let loading = null;
  let renderer = null;
  let camera = null;
  let world = null;
  let running = false; // está na tela do jogo?
  let paused = false;
  let frameId = 0;
  let lastTime = 0;
  let hintTimer = 0;
  let lockPending = false; // pediu para prender o mouse e ainda não teve resposta

  const player = { x: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vz: 0, step: 0 };
  window.Ashes.player = player; // posição do jogador (útil no futuro, por exemplo para salvar o jogo)

  function controlMode() {
    return window.Ashes.settings.controls; // 'keyboard' ou 'touch'
  }

  // ---------- Baixar o motor 3D ----------
  function loadThree() {
    if (!loading) {
      loading = THREE_URLS.reduce(function (attempt, url) {
        return attempt.catch(function () { return import(url); });
      }, Promise.reject()).then(
        function (module) { THREE = module; return module; },
        function (error) { loading = null; throw error; }
      );
    }
    return loading;
  }

  // Já começa a baixar enquanto você está no menu
  loadThree().catch(function () {});

  // ---------- Entrar no jogo ----------
  function start() {
    running = true;
    paused = false;
    pauseMenu.hidden = true;
    document.body.classList.remove('game-paused');
    document.body.classList.toggle('touch-controls', controlMode() === 'touch');

    // O mouse precisa ser "preso" agora, enquanto o clique no Start ainda vale
    if (controlMode() === 'keyboard') requestMouseLock();

    if (!world) showMessage('Lighting the torches...');

    loadThree().then(function () {
      if (!running) return;
      if (!world && !createWorld()) return;
      hideMessage();
      resetPlayer();
      resize();
      showHint();
      controls.setEnabled(!paused);
      lastTime = performance.now();
      cancelAnimationFrame(frameId);
      frameId = requestAnimationFrame(loop);
      // No PC, se o navegador não prendeu o mouse, mostra a pausa com o botão "Resume"
      if (controlMode() === 'keyboard' && canPointerLock && !lockPending && document.pointerLockElement !== canvas) {
        pause();
      }
    }).catch(function () {
      if (!running) return;
      if (document.pointerLockElement) document.exitPointerLock(); // solta o mouse para poder clicar
      showMessage("Couldn't load the 3D world. Check your internet connection and try again.", true);
    });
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
    world = window.Ashes.buildWorld(THREE);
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

    // Esbarrar em árvores e pedras: empurra o jogador para fora
    const obstacles = world.obstacles;
    for (let i = 0; i < obstacles.length; i++) {
      const o = obstacles[i];
      const dx = x - o.x;
      const dz = z - o.z;
      const min = o.r + PLAYER_RADIUS;
      const d2 = dx * dx + dz * dz;
      if (d2 < min * min) {
        const d = Math.sqrt(d2) || 0.0001;
        x = o.x + (dx / d) * min;
        z = o.z + (dz / d) * min;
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
    lockPending = true;
    try {
      const result = canvas.requestPointerLock();
      if (result && result.catch) result.catch(lockFailed);
    } catch (e) {
      lockFailed();
    }
  }

  function lockFailed() {
    lockPending = false;
    pause();
  }

  document.addEventListener('pointerlockchange', function () {
    lockPending = false;
    if (document.pointerLockElement === canvas) {
      unpause();
    } else if (running && controlMode() === 'keyboard') {
      pause(); // apertou Esc: o navegador solta o mouse e o jogo pausa
    }
  });
  document.addEventListener('pointerlockerror', lockFailed);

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

  function showHint() {
    hintControls.textContent = controlMode() === 'touch'
      ? 'Left thumb: walk  ·  Right thumb: look around'
      : 'W A S D: walk  ·  Mouse: look  ·  Shift: run  ·  Esc: pause';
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
