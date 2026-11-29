// ============================================================
// ASHES — A vila
// Uma vila pequena numa clareira da floresta: cerca de troncos
// (paliçada) com portão, casas com janelas acesas, fogueira na
// praça, poço, lampiões, barris, caixotes e lenha.
// Ainda sem pessoas (os personagens vêm depois).
// (As medidas estão em metros.)
// ============================================================
(function () {
  'use strict';

  function buildVillage(THREE, opts) {
    const cx = opts.center.x;     // centro da vila (a fogueira)
    const cz = opts.center.z;
    const R = opts.radius;        // raio da paliçada
    const baseY = opts.height;    // altura do chão (a vila é plana)
    const gate = opts.gate;       // onde a trilha entra na vila
    const rand = opts.rand;
    const obstacles = opts.obstacles;
    const group = new THREE.Group();

    // ---------- Materiais (cores) ----------
    const MATERIALS = {
      stone: new THREE.MeshLambertMaterial({ color: '#6f6b64', flatShading: true }),
      plaster: new THREE.MeshLambertMaterial({ color: '#b09c78', flatShading: true }),
      timber: new THREE.MeshLambertMaterial({ color: '#3f2c1d', flatShading: true }),
      wood: new THREE.MeshLambertMaterial({ color: '#6b5036', flatShading: true }),
      thatch: new THREE.MeshLambertMaterial({ color: '#8a6f3e', flatShading: true }),
      shingle: new THREE.MeshLambertMaterial({ color: '#5b3a2c', flatShading: true }),
      door: new THREE.MeshLambertMaterial({ color: '#4a3322', flatShading: true }),
      darkGlass: new THREE.MeshLambertMaterial({ color: '#16171d', flatShading: true }),
      charred: new THREE.MeshLambertMaterial({ color: '#241a13', flatShading: true }),
      water: new THREE.MeshLambertMaterial({ color: '#0d1820' }),
      litWindow: new THREE.MeshBasicMaterial({ color: '#ffb257' }), // janela acesa: brilha sozinha
      lantern: new THREE.MeshBasicMaterial({ color: '#ffd08a' }),
    };

    // Todas as peças paradas são juntadas por material no final:
    // assim o celular desenha a vila inteira de uma vez, rapidinho.
    const parts = {};
    Object.keys(MATERIALS).forEach(function (key) { parts[key] = []; });

    const UP = new THREE.Vector3(0, 1, 0);
    const ONE = new THREE.Vector3(1, 1, 1);
    const euler = new THREE.Euler();
    const quat = new THREE.Quaternion();
    const vec = new THREE.Vector3();

    // Posição + giro de uma peça (giro: ry = para os lados, rx = inclinar para frente, rz = de lado)
    function place(x, y, z, ry, rx, rz) {
      euler.set(rx || 0, ry || 0, rz || 0, 'YXZ');
      quat.setFromEuler(euler);
      return new THREE.Matrix4().compose(vec.set(x, y, z), quat, ONE);
    }

    // Coloca uma peça. "parent" é a posição da casa (ou nada, para peças soltas).
    function piece(material, geometry, matrix, parent) {
      if (parent) matrix.premultiply(parent);
      geometry.applyMatrix4(matrix);
      parts[material].push(geometry);
    }

    // Converte um ponto "da casa" para o mapa
    function toWorld(parent, lx, lz) {
      const p = new THREE.Vector3(lx, 0, lz).applyMatrix4(parent);
      return { x: p.x, z: p.z };
    }

    // Lugares com brilho (lampiões e janelas) ganham um halo de luz
    const glows = [];
    function addGlow(x, y, z, size, color, opacity) {
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
        map: opts.glowTexture,
        color: color,
        transparent: true,
        opacity: opacity,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }));
      sprite.position.set(x, y, z);
      sprite.scale.set(size, size, 1);
      group.add(sprite);
      glows.push(sprite);
      return sprite;
    }

    // ============================================================
    // CASAS
    // ============================================================
    function buildHouse(x, z, facing) {
      const W = 5.5 + rand() * 2;      // largura
      const D = 4.2 + rand() * 1;      // profundidade
      const wallH = 2.6 + rand() * 0.4;
      const roofH = 1.8 + rand() * 0.6;
      const over = 0.45;               // quanto o telhado sobra para fora
      const roof = rand() < 0.55 ? 'thatch' : 'shingle';
      // A frente da casa (com a porta) fica virada para a praça
      const M = new THREE.Matrix4().compose(new THREE.Vector3(x, baseY, z), new THREE.Quaternion().setFromAxisAngle(UP, facing), ONE);

      // Base de pedra e paredes
      piece('stone', new THREE.BoxGeometry(W + 0.3, 0.6, D + 0.3), place(0, 0.1, 0), M);
      piece('plaster', new THREE.BoxGeometry(W, wallH, D), place(0, wallH / 2, 0), M);

      // Vigas de madeira (estilo enxaimel)
      [-1, 1].forEach(function (sx) {
        [-1, 1].forEach(function (sz) {
          piece('timber', new THREE.BoxGeometry(0.22, wallH, 0.22), place(sx * W / 2, wallH / 2, sz * D / 2), M);
        });
      });
      [-1, 1].forEach(function (sz) {
        piece('timber', new THREE.BoxGeometry(W + 0.1, 0.2, 0.24), place(0, wallH - 0.1, sz * D / 2), M);
        piece('timber', new THREE.BoxGeometry(W + 0.1, 0.14, 0.2), place(0, 0.5, sz * D / 2), M);
      });

      // Parede em triângulo embaixo do telhado (empena)
      const shape = new THREE.Shape();
      shape.moveTo(-D / 2, 0);
      shape.lineTo(D / 2, 0);
      shape.lineTo(0, roofH);
      shape.closePath();
      const gable = new THREE.ExtrudeGeometry(shape, { depth: W, bevelEnabled: false });
      gable.translate(0, 0, -W / 2);
      gable.rotateY(Math.PI / 2);
      piece('plaster', gable, place(0, wallH, 0), M);

      // Telhado: duas águas inclinadas + a viga do topo
      const halfSpan = D / 2 + over;
      const angle = Math.atan2(roofH, D / 2);
      const length = halfSpan / Math.cos(angle) + 0.15;
      [-1, 1].forEach(function (side) {
        const y = wallH + roofH - (halfSpan / 2) * Math.tan(angle) + 0.1;
        piece(roof, new THREE.BoxGeometry(W + over * 2, 0.2, length), place(0, y, side * halfSpan / 2, 0, side * angle), M);
      });
      piece('timber', new THREE.BoxGeometry(W + over * 2 + 0.1, 0.22, 0.22), place(0, wallH + roofH + 0.12, 0), M);

      // Porta, com batente e um degrau de pedra
      const doorX = (rand() - 0.5) * (W - 3.2);
      piece('door', new THREE.BoxGeometry(1.1, 2.0, 0.12), place(doorX, 1.0, D / 2 + 0.04), M);
      piece('timber', new THREE.BoxGeometry(1.4, 0.16, 0.18), place(doorX, 2.06, D / 2 + 0.05), M);
      piece('stone', new THREE.BoxGeometry(1.4, 0.22, 0.6), place(doorX, 0.06, D / 2 + 0.45), M);

      // Janelas: algumas acesas (alguém mora ali...), outras apagadas
      function addWindow(lx, lz, ry) {
        const lit = rand() < 0.7;
        const nx = Math.sin(ry);
        const nz = Math.cos(ry);
        piece('timber', new THREE.BoxGeometry(1.0, 0.9, 0.1), place(lx, 1.55, lz, ry), M);
        piece(lit ? 'litWindow' : 'darkGlass', new THREE.BoxGeometry(0.76, 0.66, 0.1), place(lx + nx * 0.03, 1.55, lz + nz * 0.03, ry), M);
        if (lit) {
          const p = new THREE.Vector3(lx + nx * 0.35, 1.55, lz + nz * 0.35).applyMatrix4(M);
          addGlow(p.x, p.y, p.z, 2.2, '#ffa040', 0.35);
        }
      }
      const frontSpots = [-W / 2 + 1.0, W / 2 - 1.0].filter(function (wx) { return Math.abs(wx - doorX) > 1.3; });
      frontSpots.forEach(function (wx) { addWindow(wx, D / 2 + 0.05, 0); });
      if (rand() < 0.6) addWindow(W / 2 + 0.05, 0, Math.PI / 2);
      if (rand() < 0.6) addWindow(-W / 2 - 0.05, 0, -Math.PI / 2);

      // Chaminé (em algumas casas), com fumaça
      if (rand() < 0.6) {
        const chX = W * 0.28 * (rand() < 0.5 ? -1 : 1);
        const chZ = -D * 0.18;
        const chH = roofH + 1.3;
        piece('stone', new THREE.BoxGeometry(0.7, chH, 0.7), place(chX, wallH + chH / 2 - 0.2, chZ), M);
        const top = new THREE.Vector3(chX, wallH + chH - 0.1, chZ).applyMatrix4(M);
        chimneys.push(top);
      }

      // Barris e caixotes do lado de fora
      const side = rand() < 0.5 ? -1 : 1;
      const px = side * (W / 2 + 0.7);
      const pz = D / 2 - 0.6;
      if (rand() < 0.7) {
        piece('wood', new THREE.CylinderGeometry(0.34, 0.3, 0.9, 10), place(px, 0.45, pz), M);
        piece('wood', new THREE.CylinderGeometry(0.34, 0.3, 0.9, 10), place(px, 0.45, pz - 0.8), M);
        piece('wood', new THREE.BoxGeometry(0.75, 0.75, 0.75), place(px + side * 0.1, 0.38, pz - 1.7, rand()), M);
        const a = toWorld(M, px, pz - 0.8);
        obstacles.push({ x: a.x, z: a.z, r: 1.2 });
      }

      // Pilha de lenha atrás de algumas casas
      if (rand() < 0.45) {
        const wx = -side * (W / 2 + 0.6);
        [[-0.3, 0.16], [0, 0.16], [0.3, 0.16], [-0.15, 0.42], [0.15, 0.42], [0, 0.68]].forEach(function (p) {
          piece('wood', new THREE.CylinderGeometry(0.15, 0.15, 1.6, 7), place(wx, p[1], -0.6 + p[0] * 2, 0, Math.PI / 2), M);
        });
        const b = toWorld(M, wx, -0.6);
        obstacles.push({ x: b.x, z: b.z, r: 1.0 });
      }

      // O jogador esbarra na casa toda (uma "caixa")
      obstacles.push({ x: x, z: z, hw: W / 2 + 0.2, hd: D / 2 + 0.2, cos: Math.cos(facing), sin: Math.sin(facing) });
    }

    const chimneys = [];

    // As casas ficam em roda, em volta da praça, deixando livre o caminho do portão
    const HOUSES = 7;
    for (let i = 0; i < HOUSES; i++) {
      const a = gate.angle + 0.9 + (i / (HOUSES - 1)) * (Math.PI * 2 - 1.8) + (rand() - 0.5) * 0.12;
      const dist = 15.5 + rand() * 2.5;
      const facing = a + Math.PI + (rand() - 0.5) * 0.25; // virada para o centro
      buildHouse(cx + Math.sin(a) * dist, cz + Math.cos(a) * dist, facing);
    }

    // ============================================================
    // PALIÇADA (cerca de troncos pontudos) E PORTÃO
    // ============================================================
    const logGeo = opts.merge([
      new THREE.CylinderGeometry(0.22, 0.24, 1, 7).translate(0, 0.5, 0),
      new THREE.ConeGeometry(0.22, 0.11, 7).translate(0, 1.055, 0),
    ]);
    const gateHalf = 2.6; // metade da largura da entrada
    const gapAngle = gateHalf / R;
    const step = 0.46 / R;
    const logs = [];
    for (let a = gate.angle + gapAngle; a < gate.angle + Math.PI * 2 - gapAngle; a += step) {
      logs.push(a);
    }
    const palisade = new THREE.InstancedMesh(logGeo, new THREE.MeshLambertMaterial({ color: '#ffffff', flatShading: true }), logs.length);
    const matrix = new THREE.Matrix4();
    const scale = new THREE.Vector3();
    logs.forEach(function (a, i) {
      const x = cx + Math.sin(a) * R;
      const z = cz + Math.cos(a) * R;
      const height = 3.0 + rand() * 0.8;
      const thick = 0.9 + rand() * 0.2;
      euler.set((rand() - 0.5) * 0.05, rand() * Math.PI, (rand() - 0.5) * 0.05);
      quat.setFromEuler(euler);
      matrix.compose(vec.set(x, baseY - 0.3, z), quat, scale.set(thick, height, thick));
      palisade.setMatrixAt(i, matrix);
      obstacles.push({ x: x, z: z, r: 0.24 });
    });
    const tint = new THREE.Color();
    logs.forEach(function (a, i) {
      tint.setHSL(0.075, 0.35, 0.22 + rand() * 0.08);
      palisade.setColorAt(i, tint);
    });
    group.add(palisade);

    // Portão: dois troncos altos, vigas em cima e dois lampiões
    const tx = Math.cos(gate.angle);  // direção "de lado" no portão
    const tz = -Math.sin(gate.angle);
    const gx = cx + Math.sin(gate.angle) * R;
    const gz = cz + Math.cos(gate.angle) * R;
    [-1, 1].forEach(function (s) {
      const px = gx + tx * s * (gateHalf + 0.1);
      const pz = gz + tz * s * (gateHalf + 0.1);
      piece('wood', new THREE.CylinderGeometry(0.32, 0.36, 5.4, 8), place(px, baseY + 2.4, pz));
      obstacles.push({ x: px, z: pz, r: 0.4 });
      // lampião pendurado do lado de fora
      const ox = Math.sin(gate.angle) * 0.6;
      const oz = Math.cos(gate.angle) * 0.6;
      const lx = gx + tx * s * 1.7 + ox;
      const lz = gz + tz * s * 1.7 + oz;
      piece('timber', new THREE.BoxGeometry(0.05, 0.5, 0.05), place(lx, baseY + 4.05, lz));
      piece('lantern', new THREE.BoxGeometry(0.28, 0.36, 0.28), place(lx, baseY + 3.65, lz, gate.angle));
      piece('timber', new THREE.BoxGeometry(0.36, 0.08, 0.36), place(lx, baseY + 3.87, lz, gate.angle));
      addGlow(lx, baseY + 3.65, lz, 2.6, '#ffb060', 0.75);
    });
    piece('timber', new THREE.BoxGeometry(gateHalf * 2 + 1.6, 0.35, 0.35), place(gx, baseY + 4.85, gz, gate.angle));
    piece('timber', new THREE.BoxGeometry(gateHalf * 2 + 0.6, 0.25, 0.25), place(gx, baseY + 4.25, gz, gate.angle));
    // braço que segura os lampiões
    const armX = Math.sin(gate.angle) * 0.3;
    const armZ = Math.cos(gate.angle) * 0.3;
    piece('timber', new THREE.BoxGeometry(0.15, 0.15, 0.9), place(gx + tx * 1.7 + armX, baseY + 4.25, gz + tz * 1.7 + armZ, gate.angle));
    piece('timber', new THREE.BoxGeometry(0.15, 0.15, 0.9), place(gx - tx * 1.7 + armX, baseY + 4.25, gz - tz * 1.7 + armZ, gate.angle));

    // ============================================================
    // LAMPIÕES (postes com luz)
    // ============================================================
    function lamppost(x, z) {
      piece('timber', new THREE.BoxGeometry(0.16, 2.7, 0.16), place(x, baseY + 1.35, z));
      piece('timber', new THREE.BoxGeometry(0.1, 0.1, 0.6), place(x, baseY + 2.62, z + 0.25));
      piece('lantern', new THREE.BoxGeometry(0.26, 0.34, 0.26), place(x, baseY + 2.3, z + 0.45));
      piece('timber', new THREE.BoxGeometry(0.34, 0.07, 0.34), place(x, baseY + 2.5, z + 0.45));
      addGlow(x, baseY + 2.3, z + 0.45, 2.4, '#ffb060', 0.75);
      obstacles.push({ x: x, z: z, r: 0.25 });
    }
    // Ao longo do caminho, do portão até a praça
    [[R - 6, 2.6], [R - 13, -2.6]].forEach(function (p) {
      const z = cz + p[0];
      lamppost(opts.pathX(z) + p[1], z);
    });
    // Em volta da praça
    [Math.PI * 0.5, Math.PI, Math.PI * 1.5].forEach(function (offset) {
      const a = gate.angle + offset;
      lamppost(cx + Math.sin(a) * 9.5, cz + Math.cos(a) * 9.5);
    });

    // ============================================================
    // POÇO
    // ============================================================
    (function () {
      const a = gate.angle + 2.3;
      const wx = cx + Math.sin(a) * 6.5;
      const wz = cz + Math.cos(a) * 6.5;
      const ry = a;
      const W = new THREE.Matrix4().compose(new THREE.Vector3(wx, baseY, wz), new THREE.Quaternion().setFromAxisAngle(UP, ry), ONE);
      piece('stone', new THREE.CylinderGeometry(1.0, 1.08, 0.9, 12), place(0, 0.45, 0), W);
      const water = new THREE.CircleGeometry(0.8, 12);
      water.rotateX(-Math.PI / 2);
      piece('water', water, place(0, 0.91, 0), W);
      [-1, 1].forEach(function (s) {
        piece('timber', new THREE.BoxGeometry(0.16, 2.2, 0.16), place(s * 0.85, 1.1, 0), W);
        piece('shingle', new THREE.BoxGeometry(2.5, 0.09, 1.0), place(0, 2.42, s * 0.4, 0, s * 0.55), W);
      });
      piece('timber', new THREE.BoxGeometry(1.9, 0.14, 0.14), place(0, 2.1, 0), W);
      piece('timber', new THREE.BoxGeometry(0.03, 0.7, 0.03), place(0, 1.72, 0), W);
      piece('wood', new THREE.CylinderGeometry(0.17, 0.14, 0.3, 8), place(0, 1.3, 0), W);
      obstacles.push({ x: wx, z: wz, r: 1.2 });
    })();

    // ============================================================
    // FOGUEIRA NA PRAÇA
    // ============================================================
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const s = 0.24 + rand() * 0.08;
      const stone = new THREE.IcosahedronGeometry(1, 0);
      stone.scale(s, s * 0.75, s);
      piece('stone', stone, place(cx + Math.sin(a) * 1.15, baseY + 0.08, cz + Math.cos(a) * 1.15, rand() * 3, rand(), rand()));
    }
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + 0.3;
      // toras inclinadas formando uma "tenda"
      piece('charred', new THREE.CylinderGeometry(0.09, 0.12, 1.5, 6), place(cx + Math.sin(a) * 0.3, baseY + 0.6, cz + Math.cos(a) * 0.3, a, -0.45));
    }
    obstacles.push({ x: cx, z: cz, r: 1.4 });

    // Chamas: cones que crescem, encolhem e giram
    const fire = new THREE.Group();
    fire.position.set(cx, baseY + 0.12, cz);
    group.add(fire);
    const flames = [];
    function flame(color, radius, height, ox, oz, opacity) {
      const mesh = new THREE.Mesh(
        new THREE.ConeGeometry(radius, height, 7).translate(0, height / 2, 0),
        new THREE.MeshBasicMaterial({ color: color, transparent: true, opacity: opacity, blending: THREE.AdditiveBlending, depthWrite: false })
      );
      mesh.position.set(ox, 0, oz);
      fire.add(mesh);
      flames.push({ mesh: mesh, phase: rand() * 6.3, speed: 6 + rand() * 4 });
    }
    flame('#ff5a14', 0.55, 1.3, 0, 0, 0.8);
    flame('#ff7a22', 0.35, 1.6, 0.18, 0.1, 0.8);
    flame('#ff7a22', 0.32, 1.4, -0.15, -0.12, 0.8);
    flame('#ffc45a', 0.28, 1.05, 0, 0, 0.9);
    const fireGlow = addGlow(cx, baseY + 1.0, cz, 6, '#ff8c3a', 0.85);

    // A luz da fogueira ilumina a praça e as casas (piscando)
    const fireLight = new THREE.PointLight('#ff8a3a', 45, 32, 1.6);
    fireLight.position.set(cx, baseY + 1.6, cz);
    group.add(fireLight);

    // Fagulhas subindo da fogueira
    const sparks = makeParticles(THREE, opts.glowTexture, 60, '#ff9a40', 0.14);
    group.add(sparks.points);
    function resetSpark(p, fresh) {
      p.x = cx + (rand() - 0.5) * 0.8;
      p.z = cz + (rand() - 0.5) * 0.8;
      p.y = baseY + 0.4 + rand() * 0.5;
      p.vx = (rand() - 0.5) * 0.4;
      p.vz = (rand() - 0.5) * 0.4;
      p.vy = 1.2 + rand() * 1.6;
      p.max = 1.5 + rand() * 2.5;
      p.life = fresh ? rand() * p.max : 0;
    }
    sparks.items.forEach(function (p) { resetSpark(p, true); });

    // Fumaça saindo das chaminés
    const smoke = makeParticles(THREE, opts.glowTexture, chimneys.length * 10, '#7c8088', 0.9, THREE.NormalBlending);
    function resetSmoke(p, index, fresh) {
      const top = chimneys[Math.floor(index / 10)];
      p.x = top.x + (rand() - 0.5) * 0.3;
      p.z = top.z + (rand() - 0.5) * 0.3;
      p.y = top.y;
      p.vx = 0.15 + rand() * 0.2; // o vento leva a fumaça para um lado
      p.vz = (rand() - 0.5) * 0.2;
      p.vy = 0.5 + rand() * 0.4;
      p.max = 4 + rand() * 3;
      p.life = fresh ? rand() * p.max : 0;
    }
    if (chimneys.length) {
      smoke.items.forEach(function (p, i) { resetSmoke(p, i, true); });
      group.add(smoke.points);
    }

    // ---------- Junta as peças paradas (uma malha por material) ----------
    Object.keys(parts).forEach(function (key) {
      if (!parts[key].length) return;
      group.add(new THREE.Mesh(opts.merge(parts[key]), MATERIALS[key]));
    });

    // ---------- Animação (a cada quadro) ----------
    let time = 0;
    function update(dt) {
      time += dt;

      flames.forEach(function (f) {
        const s = 1 + 0.2 * Math.sin(time * f.speed + f.phase) + 0.1 * Math.sin(time * f.speed * 2.3 + f.phase * 1.7);
        f.mesh.scale.set(1.08 - (s - 1) * 0.5, s, 1.08 - (s - 1) * 0.5);
        f.mesh.rotation.y += dt * 0.9;
      });
      const flicker = 0.85 + 0.1 * Math.sin(time * 7.3) + 0.06 * Math.sin(time * 13.1 + 1.3);
      fireLight.intensity = 45 * flicker;
      fireGlow.material.opacity = 0.75 * flicker;

      sparks.items.forEach(function (p) {
        p.life += dt;
        if (p.life > p.max) resetSpark(p, false);
        p.x += p.vx * dt;
        p.z += p.vz * dt;
        p.y += p.vy * dt;
        p.bright = Math.max(0, 1 - p.life / p.max) * (0.6 + 0.4 * Math.sin(time * 12 + p.max * 10));
      });
      sparks.refresh();

      if (chimneys.length) {
        smoke.items.forEach(function (p, i) {
          p.life += dt;
          if (p.life > p.max) resetSmoke(p, i, false);
          p.x += p.vx * dt;
          p.z += p.vz * dt;
          p.y += p.vy * dt;
          const t = p.life / p.max;
          p.bright = Math.min(1, t * 4) * (1 - t) * 0.35;
        });
        smoke.refresh();
      }
    }

    return { group: group, update: update };
  }

  // Um punhado de pontinhos que se mexem (fagulhas, fumaça)
  function makeParticles(THREE, texture, count, color, size, blending) {
    const items = [];
    for (let i = 0; i < count; i++) items.push({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, max: 1, bright: 0 });
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 4); // vermelho, verde, azul e transparência
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 4));
    const points = new THREE.Points(geo, new THREE.PointsMaterial({
      size: size,
      map: texture,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      blending: blending || THREE.AdditiveBlending,
    }));
    points.frustumCulled = false;
    const base = new THREE.Color(color);
    function refresh() {
      for (let i = 0; i < count; i++) {
        const p = items[i];
        positions[i * 3] = p.x;
        positions[i * 3 + 1] = p.y;
        positions[i * 3 + 2] = p.z;
        colors[i * 4] = base.r;
        colors[i * 4 + 1] = base.g;
        colors[i * 4 + 2] = base.b;
        colors[i * 4 + 3] = p.bright;
      }
      geo.attributes.position.needsUpdate = true;
      geo.attributes.color.needsUpdate = true;
    }
    return { points: points, items: items, refresh: refresh };
  }

  window.Ashes = window.Ashes || {};
  window.Ashes.buildVillage = buildVillage;
})();
