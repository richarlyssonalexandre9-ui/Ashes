// ============================================================
// ASHES — Controles do jogador
// Teclado & Mouse: W A S D (ou setas) para andar, mouse para olhar,
//                  Shift para correr.
// Toque: polegar esquerdo anda (joystick), polegar direito olha.
// ============================================================
(function () {
  'use strict';

  const MOUSE_SENSITIVITY = 0.0022; // quanto a câmera gira por pixel de mouse
  const TOUCH_SENSITIVITY = 0.0055; // quanto a câmera gira por pixel arrastado no toque
  const STICK_RADIUS = 55;          // até onde o joystick estica (em pixels)
  const STICK_AREA = 0.45;          // parte esquerda da tela que controla o joystick

  const MOVE_KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight', 'Space'];

  function createControls(canvas) {
    const keys = {};
    const look = { x: 0, y: 0 };                       // quanto olhar desde o último quadro
    const stick = { id: null, ox: 0, oy: 0, x: 0, y: 0 }; // joystick: centro e quanto foi empurrado
    const lookTouch = { id: null, x: 0, y: 0 };
    const hasPointerLock = 'requestPointerLock' in canvas;
    let enabled = false;

    const joystick = document.getElementById('joystick');
    const knob = document.getElementById('joystick-knob');

    // ---------- Teclado ----------
    window.addEventListener('keydown', function (e) {
      if (!enabled) return;
      if (MOVE_KEYS.indexOf(e.code) !== -1) e.preventDefault();
      keys[e.code] = true;
    });
    window.addEventListener('keyup', function (e) {
      keys[e.code] = false;
    });
    window.addEventListener('blur', releaseAll);

    // ---------- Mouse (o ponteiro fica "preso" no jogo) ----------
    document.addEventListener('mousemove', function (e) {
      if (!enabled || document.pointerLockElement !== canvas) return;
      // Alguns navegadores mandam um "pulo" enorme logo que o mouse é preso: ignoramos
      if (Math.abs(e.movementX) > 250 || Math.abs(e.movementY) > 250) return;
      look.x += e.movementX * MOUSE_SENSITIVITY;
      look.y += e.movementY * MOUSE_SENSITIVITY;
    });

    // ---------- Toque ----------
    canvas.addEventListener('pointerdown', function (e) {
      if (!enabled) return;
      if (e.pointerType === 'mouse') {
        // Navegador sem "prender o mouse": arrastar com o mouse também olha em volta
        if (!hasPointerLock && lookTouch.id === null) startLook(e);
        return;
      }
      if (e.clientX < window.innerWidth * STICK_AREA && stick.id === null) {
        stick.id = e.pointerId;
        stick.ox = e.clientX;
        stick.oy = e.clientY;
        stick.x = stick.y = 0;
        placeJoystick(e.clientX, e.clientY, 0, 0);
        joystick.classList.add('active');
      } else if (lookTouch.id === null) {
        startLook(e);
      }
    });

    function startLook(e) {
      lookTouch.id = e.pointerId;
      lookTouch.x = e.clientX;
      lookTouch.y = e.clientY;
    }

    window.addEventListener('pointermove', function (e) {
      if (e.pointerId === stick.id) {
        let dx = e.clientX - stick.ox;
        let dy = e.clientY - stick.oy;
        const dist = Math.hypot(dx, dy);
        if (dist > STICK_RADIUS) {
          dx = (dx / dist) * STICK_RADIUS;
          dy = (dy / dist) * STICK_RADIUS;
        }
        stick.x = dx / STICK_RADIUS;
        stick.y = dy / STICK_RADIUS;
        placeJoystick(stick.ox, stick.oy, dx, dy);
      } else if (e.pointerId === lookTouch.id) {
        const sensitivity = e.pointerType === 'mouse' ? MOUSE_SENSITIVITY : TOUCH_SENSITIVITY;
        look.x += (e.clientX - lookTouch.x) * sensitivity;
        look.y += (e.clientY - lookTouch.y) * sensitivity;
        lookTouch.x = e.clientX;
        lookTouch.y = e.clientY;
      }
    });

    function endPointer(e) {
      if (e.pointerId === stick.id) resetStick();
      if (e.pointerId === lookTouch.id) lookTouch.id = null;
    }
    window.addEventListener('pointerup', endPointer);
    window.addEventListener('pointercancel', endPointer);

    // ---------- Desenho do joystick na tela ----------
    function placeJoystick(x, y, knobX, knobY) {
      joystick.style.transform = 'translate(' + x + 'px, ' + y + 'px)';
      knob.style.transform = 'translate(' + knobX + 'px, ' + knobY + 'px)';
    }

    // Quando ninguém está tocando, o joystick fica parado no canto de baixo, à esquerda
    function restingPlace() {
      placeJoystick(95, window.innerHeight - 95, 0, 0);
    }

    function resetStick() {
      stick.id = null;
      stick.x = stick.y = 0;
      joystick.classList.remove('active');
      restingPlace();
    }

    function releaseAll() {
      for (const code in keys) keys[code] = false;
      resetStick();
      lookTouch.id = null;
      look.x = look.y = 0;
    }

    window.addEventListener('resize', function () {
      if (stick.id === null) restingPlace();
    });
    restingPlace();

    // ---------- O que o jogo pergunta para os controles ----------
    return {
      // Liga/desliga os controles (desligados no menu e na pausa)
      setEnabled: function (value) {
        enabled = value;
        if (!value) releaseAll();
      },

      // Para onde andar: x = para o lado (direita +), y = para frente (+)
      getMove: function () {
        let x = 0;
        let y = 0;
        if (keys.KeyW || keys.ArrowUp) y += 1;
        if (keys.KeyS || keys.ArrowDown) y -= 1;
        if (keys.KeyD || keys.ArrowRight) x += 1;
        if (keys.KeyA || keys.ArrowLeft) x -= 1;
        x += stick.x;
        y -= stick.y;
        const length = Math.hypot(x, y);
        if (length > 1) {
          x /= length;
          y /= length;
        }
        // Correr: Shift no teclado, ou joystick empurrado até a borda
        const stickPush = Math.hypot(stick.x, stick.y);
        return { x: x, y: y, run: !!(keys.ShiftLeft || keys.ShiftRight) || stickPush > 0.95 };
      },

      // Quanto girar a câmera desde a última vez que perguntamos
      takeLook: function () {
        const result = { x: look.x, y: look.y };
        look.x = look.y = 0;
        return result;
      },
    };
  }

  window.Ashes = window.Ashes || {};
  window.Ashes.createControls = createControls;
})();
