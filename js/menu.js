// ============================================================
// ASHES — Menu principal, Options e tela do jogo
// Faz os botões funcionarem com mouse, toque e teclado,
// e guarda a escolha de controle no navegador.
// ============================================================
(function () {
  'use strict';

  // ---------- 1. Configurações do jogador ----------
  const STORAGE_KEY = 'ashes.settings';

  const CONTROL_NAMES = {
    keyboard: 'Keyboard & Mouse',
    touch: 'Touch',
  };

  const CONTROL_HINTS = {
    keyboard: 'Move with W A S D. Look around with the mouse. Click to strike.',
    touch: 'Move with the stick on the left (push it all the way to run). Drag on the right side to look around. Tap HIT to strike.',
  };

  // Escolha inicial: celular/tablet começa em "Touch", computador em "Keyboard & Mouse"
  function defaultControls() {
    const isTouchScreen = window.matchMedia('(pointer: coarse)').matches;
    return isTouchScreen ? 'touch' : 'keyboard';
  }

  function loadSettings() {
    const settings = { controls: defaultControls() };
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      if (saved && CONTROL_NAMES[saved.controls]) settings.controls = saved.controls;
    } catch (e) {
      // Se o navegador não deixar guardar, usamos a escolha inicial
    }
    return settings;
  }

  function saveSettings() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch (e) {
      // Sem problema: a escolha vale até fechar a página
    }
  }

  const settings = loadSettings();

  // Deixa as configurações à mão para o jogo usar no futuro
  window.Ashes = window.Ashes || {};
  window.Ashes.settings = settings;

  // ---------- 2. Trocar de tela ----------
  const screens = {
    menu: document.getElementById('main-menu'),
    options: document.getElementById('options-menu'),
    game: document.getElementById('game-screen'),
  };

  let currentScreen = 'menu';
  let usingKeyboard = false;

  function showScreen(name) {
    const previous = currentScreen;
    for (const key in screens) {
      screens[key].classList.toggle('active', key === name);
    }
    currentScreen = name;

    // Avisa o visual que estamos no jogo (para mostrar o aviso de "deite o celular")
    document.body.classList.toggle('in-game', name === 'game');

    if (name === 'options') updateOptions();

    // Avisa o jogo 3D (game.js) que a tela mudou: ele liga ou desliga
    document.dispatchEvent(new CustomEvent('ashes:screen', { detail: { name: name, previous: previous } }));

    // Quem usa teclado: já deixa um botão destacado na tela nova
    if (usingKeyboard && name !== 'game') {
      let target;
      if (name === 'menu') {
        // Voltando ao menu, destaca o botão de onde a pessoa veio
        target = screens.menu.querySelector(previous === 'options' ? '[data-action="options"]' : '[data-action="start"]');
      } else if (name === 'options') {
        target = screens.options.querySelector('.choice[aria-checked="true"]');
      }
      if (target) target.focus({ preventScroll: true });
    }
  }

  // ---------- 3. Tela de Options ----------
  function updateOptions() {
    document.querySelectorAll('.choice').forEach(function (button) {
      const selected = button.dataset.controls === settings.controls;
      button.setAttribute('aria-checked', selected ? 'true' : 'false');
    });
    document.getElementById('controls-hint').textContent = CONTROL_HINTS[settings.controls];
  }

  // ---------- 4. Tela cheia no celular e no tablet ----------
  const page = document.documentElement;
  const isTouchDevice = window.matchMedia('(pointer: coarse)').matches;
  const canFullscreen = !!(page.requestFullscreen || page.webkitRequestFullscreen);
  // Aberto pelo ícone na tela inicial do celular? Então já está sem a barra do navegador.
  const isHomeScreenApp =
    window.matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches ||
    window.navigator.standalone === true;

  function isFullscreen() {
    return !!(document.fullscreenElement || document.webkitFullscreenElement);
  }

  function enterFullscreen() {
    if (!isTouchDevice || !canFullscreen || isHomeScreenApp || isFullscreen()) return;
    try {
      const request = page.requestFullscreen || page.webkitRequestFullscreen;
      const result = request.call(page, { navigationUI: 'hide' });
      if (result && result.catch) result.catch(function () {}); // se o navegador recusar, segue normal
    } catch (e) {
      // Navegador sem tela cheia: o jogo continua funcionando normalmente
    }
  }

  // iPhone não deixa sites entrarem em tela cheia: mostramos uma dica para usar a tela inicial
  if (isTouchDevice && !canFullscreen && !isHomeScreenApp) {
    document.getElementById('fullscreen-tip').hidden = false;
  }

  // ---------- 5. Celular deitado ----------
  // Marca a página como "aparelho de toque": só nesses o aviso de girar aparece
  document.body.classList.toggle('is-touch', isTouchDevice);

  // Assim que a tela cheia liga, trava a tela deitada (funciona no Android).
  // No iPhone isso não existe: lá aparece o aviso pedindo para girar o celular.
  function lockLandscape() {
    if (!isFullscreen()) return;
    try {
      if (screen.orientation && screen.orientation.lock) {
        screen.orientation.lock('landscape').catch(function () {});
      }
    } catch (e) {
      // Navegador não deixa travar: o aviso de girar cuida disso
    }
  }

  document.addEventListener('fullscreenchange', lockLandscape);
  document.addEventListener('webkitfullscreenchange', lockLandscape);

  // ---------- 6. Cliques e toques ----------
  document.addEventListener('click', function (event) {
    const button = event.target.closest('button');
    if (!button) return;

    const action = button.dataset.action;
    if (action === 'start') {
      enterFullscreen();
      showScreen('game');
    } else if (action === 'options') {
      showScreen('options');
    } else if (action === 'back') {
      showScreen('menu');
    } else if (button.dataset.controls) {
      settings.controls = button.dataset.controls;
      saveSettings();
      updateOptions();
    }
  });

  // Mouse ou dedo: desliga o "modo teclado"
  document.addEventListener('pointerdown', function () {
    usingKeyboard = false;
  });

  // ---------- 7. Teclado ----------
  // Setas (ou W/S) andam entre os botões, Enter/Espaço escolhem, Esc volta
  document.addEventListener('keydown', function (event) {
    usingKeyboard = true;

    // No jogo, W A S D e as setas servem para andar. Só cuidamos dos botões do menu de pausa.
    let area = screens[currentScreen];
    if (currentScreen === 'game') {
      if (!document.body.classList.contains('game-paused')) return;
      area = document.getElementById('pause-menu');
    }

    const buttons = Array.from(area.querySelectorAll('button'));
    const index = buttons.indexOf(document.activeElement);
    const key = event.key.toLowerCase();

    if (key === 'arrowdown' || key === 'arrowright' || key === 's' || key === 'd') {
      event.preventDefault();
      buttons[index === -1 ? 0 : (index + 1) % buttons.length].focus();
    } else if (key === 'arrowup' || key === 'arrowleft' || key === 'w' || key === 'a') {
      event.preventDefault();
      buttons[index === -1 ? buttons.length - 1 : (index - 1 + buttons.length) % buttons.length].focus();
    } else if (key === 'escape' && currentScreen === 'options') {
      showScreen('menu');
    }
  });

  updateOptions();
})();
