// ============================================================
// ASHES — Fundo animado do menu
// Desenha uma floresta de pinheiros à noite, com a luz de uma
// vila ao longe e brasas (cinzas) subindo pelo ar.
// ============================================================
(function () {
  'use strict';

  const canvas = document.getElementById('background');
  const ctx = canvas.getContext('2d');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let W = 0;        // largura da tela
  let H = 0;        // altura da tela
  let dpr = 1;      // densidade de pixels (telas de celular têm mais)
  let scenery;      // céu + árvores, desenhados uma vez só
  let embers = [];  // as brasas voando

  function rand(min, max) {
    return min + Math.random() * (max - min);
  }

  // ---------- Ajusta o desenho ao tamanho da tela ----------
  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    scenery = drawScenery();

    // Quantidade de brasas de acordo com o tamanho da tela
    let target = Math.round(Math.min(140, (W * H) / 9000));
    if (reduceMotion) target = Math.round(target / 3);
    while (embers.length < target) embers.push(newEmber(true));
    embers.length = target;
  }

  // ---------- Céu, lua e floresta (parte que não se mexe) ----------
  function drawScenery() {
    const off = document.createElement('canvas');
    off.width = canvas.width;
    off.height = canvas.height;
    const g = off.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Céu: quase preto em cima, um pouco quente perto do chão
    const sky = g.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, '#04060a');
    sky.addColorStop(0.55, '#0a110f');
    sky.addColorStop(1, '#22150c');
    g.fillStyle = sky;
    g.fillRect(0, 0, W, H);

    // Estrelas
    const starCount = Math.round((W * H) / 5000);
    for (let i = 0; i < starCount; i++) {
      const size = Math.random() < 0.1 ? 1.6 : 1;
      g.fillStyle = 'rgba(255, 245, 220, ' + rand(0.1, 0.55).toFixed(2) + ')';
      g.fillRect(rand(0, W), rand(0, H * 0.55), size, size);
    }

    // Lua com um brilho em volta
    const moonX = W * 0.8;
    const moonY = H * 0.16;
    const moonR = Math.max(16, Math.min(W, H) * 0.04);
    const halo = g.createRadialGradient(moonX, moonY, moonR, moonX, moonY, moonR * 6);
    halo.addColorStop(0, 'rgba(220, 225, 210, 0.16)');
    halo.addColorStop(1, 'rgba(220, 225, 210, 0)');
    g.fillStyle = halo;
    g.fillRect(0, 0, W, H);
    g.fillStyle = 'rgba(236, 230, 210, 0.85)';
    g.beginPath();
    g.arc(moonX, moonY, moonR, 0, Math.PI * 2);
    g.fill();

    // Luz quente da vila, lá no fundo da floresta
    const glow = g.createRadialGradient(W / 2, H * 1.02, 0, W / 2, H * 1.02, Math.max(W, H) * 0.65);
    glow.addColorStop(0, 'rgba(255, 120, 40, 0.32)');
    glow.addColorStop(0.5, 'rgba(255, 90, 30, 0.08)');
    glow.addColorStop(1, 'rgba(255, 90, 30, 0)');
    g.fillStyle = glow;
    g.fillRect(0, 0, W, H);

    // Três fileiras de pinheiros: a do fundo mais clara (névoa), a da frente bem escura
    const unit = Math.min(Math.max(H, 420), 1100);
    drawForest(g, H * 0.7, unit * 0.16, unit * 0.3, '#14201c');
    drawMist(g, H * 0.5, H * 0.78, 'rgba(60, 72, 66, 0.22)');
    drawForest(g, H * 0.82, unit * 0.2, unit * 0.38, '#0b1310');
    drawMist(g, H * 0.68, H * 0.9, 'rgba(90, 60, 40, 0.14)');
    drawForest(g, H * 0.96, unit * 0.26, unit * 0.5, '#040705');

    return off;
  }

  function drawForest(g, groundY, minH, maxH, color) {
    g.fillStyle = color;
    g.beginPath();
    let x = -maxH * 0.3;
    while (x < W + maxH * 0.3) {
      const h = rand(minH, maxH);
      addPine(g, x, groundY, h);
      x += h * rand(0.16, 0.3);
    }
    g.fill();
    g.fillRect(0, groundY - 1, W, H - groundY + 1); // o chão
  }

  // Um pinheiro feito de 4 triângulos empilhados
  function addPine(g, x, groundY, h) {
    const w = h * 0.42;
    for (let i = 0; i < 4; i++) {
      const tierBase = groundY - h * 0.22 * i;
      const tierW = w * (1 - (i / 4) * 0.55);
      const tierTop = tierBase - h * 0.38;
      g.moveTo(x - tierW / 2, tierBase);
      g.lineTo(x, tierTop);
      g.lineTo(x + tierW / 2, tierBase);
      g.closePath();
    }
  }

  function drawMist(g, top, bottom, color) {
    const mist = g.createLinearGradient(0, top, 0, bottom);
    mist.addColorStop(0, 'rgba(0, 0, 0, 0)');
    mist.addColorStop(1, color);
    g.fillStyle = mist;
    g.fillRect(0, top, W, bottom - top);
  }

  // ---------- Brasas ----------
  function newEmber(anywhere) {
    const maxLife = rand(5, 12);
    return {
      // Nascem mais perto do meio (onde está a luz da vila)
      x: W / 2 + (Math.random() + Math.random() - 1) * W * 0.65,
      y: anywhere ? rand(H * 0.3, H) : H + rand(0, 30),
      vx: rand(-10, 10),   // velocidade para os lados (pixels por segundo)
      vy: -rand(18, 65),   // velocidade para cima
      r: rand(0.6, 2.1),   // tamanho
      life: anywhere ? rand(0, maxLife * 0.6) : 0,
      maxLife: maxLife,
      phase: rand(0, Math.PI * 2),
      hue: rand(14, 40),   // cor: de vermelho-alaranjado a amarelo
    };
  }

  const speed = reduceMotion ? 0.3 : 1;
  let last = performance.now();

  function frame(now) {
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;

    // Durante o jogo 3D o fundo fica escondido: não desenha, para poupar bateria
    if (document.body.classList.contains('in-game')) {
      requestAnimationFrame(frame);
      return;
    }

    ctx.drawImage(scenery, 0, 0, W, H);
    ctx.globalCompositeOperation = 'lighter';

    for (const e of embers) {
      e.life += dt * speed;
      e.phase += dt * 1.8 * speed;
      e.x += (e.vx + Math.sin(e.phase) * 12) * dt * speed;
      e.y += e.vy * dt * speed;

      if (e.y < -10 || e.life > e.maxLife) {
        Object.assign(e, newEmber(false));
        continue;
      }

      // Aparece devagar, pisca um pouco e some no fim da vida
      const fadeIn = Math.min(1, e.life / 1.2);
      const fadeOut = 1 - e.life / e.maxLife;
      const flicker = 0.7 + 0.3 * Math.sin(e.phase * 4);
      const alpha = fadeIn * fadeOut * flicker;

      ctx.fillStyle = 'hsla(' + e.hue + ', 100%, 55%, ' + (alpha * 0.22) + ')';
      ctx.beginPath();
      ctx.arc(e.x, e.y, e.r * 3.2, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = 'hsla(' + e.hue + ', 100%, 72%, ' + alpha + ')';
      ctx.beginPath();
      ctx.arc(e.x, e.y, e.r, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.globalCompositeOperation = 'source-over';
    requestAnimationFrame(frame);
  }

  // Redesenha quando a tela muda de tamanho (ou o celular gira)
  let resizeQueued = false;
  window.addEventListener('resize', function () {
    if (resizeQueued) return;
    resizeQueued = true;
    requestAnimationFrame(function () {
      resizeQueued = false;
      resize();
    });
  });

  resize();
  requestAnimationFrame(frame);
})();
