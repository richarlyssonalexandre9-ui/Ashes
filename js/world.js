// ============================================================
// ASHES — O mundo 3D
// Cria a floresta: chão com morros, trilha de terra, pinheiros,
// pedras, arbustos, céu, neblina, luzes e vaga-lumes.
// A vila em si fica no arquivo village.js.
// (As medidas estão em metros.)
// ============================================================
(function () {
  'use strict';

  const WORLD_RADIUS = 105;   // até onde o jogador pode andar, a partir do centro
  const FOREST_RADIUS = 150;  // até onde existem árvores
  const SPAWN_Z = 70;         // onde o jogador começa, na trilha (ao sul)
  const VILLAGE_Z = -55;      // centro da vila, no fim da trilha (ao norte)
  const VILLAGE_RADIUS = 26;  // tamanho da vila (até a cerca de troncos)

  // ---------- Ferramentas ----------

  // Números "aleatórios" que sempre saem na mesma ordem:
  // assim a floresta é igual toda vez que você joga.
  function makeRandom(seed) {
    return function () {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Passa suavemente de 0 para 1 entre "a" e "b"
  function smoothstep(a, b, x) {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  }

  // ---------- A trilha e o formato do chão ----------

  // A trilha serpenteia de sul (onde você começa) para norte (onde fica a vila)
  function pathX(z) {
    return Math.sin(z * 0.035) * 8 + Math.sin(z * 0.011 + 1) * 5;
  }

  function distanceToPath(x, z) {
    if (z < VILLAGE_Z) return Infinity; // a trilha termina na praça da vila
    return Math.abs(x - pathX(z));
  }

  // A vila fica bem no fim da trilha
  const VILLAGE_X = pathX(VILLAGE_Z);

  function distanceToVillage(x, z) {
    return Math.hypot(x - VILLAGE_X, z - VILLAGE_Z);
  }

  // Altura do chão sem contar a vila
  function naturalHeight(x, z) {
    let h =
      Math.sin(x * 0.045) * Math.cos(z * 0.04) * 1.8 +
      Math.sin(x * 0.11 + z * 0.07) * 0.6 +
      Math.cos(z * 0.13 - x * 0.05) * 0.35;
    h *= 0.3 + 0.7 * smoothstep(1.5, 8, distanceToPath(x, z)); // trilha mais plana
    const r = Math.sqrt(x * x + z * z);
    h += smoothstep(90, 150, r) * 14; // morros em volta, fechando o mapa
    return h;
  }

  // O chão da vila é plano, na altura do centro dela
  const VILLAGE_HEIGHT = naturalHeight(VILLAGE_X, VILLAGE_Z);

  // Altura do chão em qualquer ponto do mapa
  function heightAt(x, z) {
    const h = naturalHeight(x, z);
    const flat = 1 - smoothstep(VILLAGE_RADIUS + 2, VILLAGE_RADIUS + 12, distanceToVillage(x, z));
    return h + (VILLAGE_HEIGHT - h) * flat;
  }

  // Ponto onde a trilha chega na cerca da vila: ali fica o portão
  function findGate() {
    let z = VILLAGE_Z;
    while (distanceToVillage(pathX(z), z) < VILLAGE_RADIUS) z += 0.05;
    return { angle: Math.atan2(pathX(z) - VILLAGE_X, z - VILLAGE_Z) };
  }

  // ---------- Montagem do mundo ----------
  function build(THREE) {
    const rand = makeRandom(20261129);
    const scene = new THREE.Scene();

    // Neblina azulada de fim de tarde: esconde o que está longe
    const fogColor = new THREE.Color('#1f2838');
    scene.background = fogColor;
    scene.fog = new THREE.FogExp2(fogColor, 0.026);

    // Luzes: céu azulado + luar
    scene.add(new THREE.HemisphereLight('#a3b2d0', '#3a2f1c', 1.8));
    const moonDir = new THREE.Vector3(0.45, 0.5, -0.75).normalize();
    const moonLight = new THREE.DirectionalLight('#c9d3ff', 1.6);
    moonLight.position.copy(moonDir).multiplyScalar(100);
    scene.add(moonLight);

    const glow = makeGlowTexture(THREE);
    const sky = makeSky(THREE, moonDir);
    scene.add(sky);
    scene.add(makeGround(THREE, rand));

    const obstacles = []; // coisas em que o jogador esbarra
    scene.add(makeTrees(THREE, rand, obstacles));
    scene.add(makeRocks(THREE, rand, obstacles));
    scene.add(makeBushes(THREE, rand));
    const villageGlow = makeVillageGlow(THREE, glow);
    scene.add(villageGlow);
    const fireflies = makeFireflies(THREE, rand, glow);
    scene.add(fireflies.points);

    // A vila (está no arquivo village.js)
    const gate = findGate();
    const village = window.Ashes.buildVillage(THREE, {
      center: { x: VILLAGE_X, z: VILLAGE_Z },
      radius: VILLAGE_RADIUS,
      height: VILLAGE_HEIGHT,
      gate: gate,
      rand: makeRandom(1907),
      obstacles: obstacles,
      glowTexture: glow,
      pathX: pathX,
      merge: function (parts) { return mergeGeometries(THREE, parts); },
    });
    scene.add(village.group);

    // Um aldeão com "active ragdoll", perto da fogueira, virado para o portão (está no arquivo ragdoll.js)
    let npc = null;
    if (window.CANNON && window.Ashes.createNPC && window.Ashes.NPCBody) {
      const a = gate.angle + 0.5;
      const nx = VILLAGE_X + Math.sin(a) * 4.2;
      const nz = VILLAGE_Z + Math.cos(a) * 4.2;
      const gx = VILLAGE_X + Math.sin(gate.angle) * VILLAGE_RADIUS;
      const gz = VILLAGE_Z + Math.cos(gate.angle) * VILLAGE_RADIUS;
      npc = window.Ashes.createNPC(THREE, window.CANNON, {
        // O corpo dele é sorteado (altura, porte, força, cores...). A mesma semente dá sempre o mesmo aldeão.
        profile: window.Ashes.NPCBody.randomProfile(makeRandom(4242)),
        x: nx,
        z: nz,
        groundY: VILLAGE_HEIGHT,
        facing: Math.atan2(gx - nx, gz - nz),
        // fogueira, poço, postes e casas por perto também são sólidos para ele
        obstacles: obstacles.filter(function (o) { return Math.hypot(o.x - nx, o.z - nz) < 14; }),
      });
      scene.add(npc.group);
      npc.blockers.forEach(function (b) { obstacles.push(b); }); // o jogador esbarra nele
    }

    return {
      scene: scene,
      obstacles: obstacles,
      heightAt: heightAt,
      radius: WORLD_RADIUS,
      spawn: { x: pathX(SPAWN_Z), z: SPAWN_Z, yaw: 0 },
      update: function (dt, player) {
        sky.position.set(player.x, 0, player.z); // o céu e a lua acompanham o jogador
        fireflies.update(dt, player);
        village.update(dt);
        if (npc) npc.update(dt, player, heightAt(player.x, player.z));
        // O brilho da vila no céu aparece de longe e some quando você chega perto
        villageGlow.material.opacity = 0.6 * smoothstep(30, 75, distanceToVillage(player.x, player.z));
      },
      // Modo "ver a física" (colisores e esqueleto do aldeão)
      setDebug: function (on) { if (npc) npc.setDebug(on); },
      npcInfo: function () { return npc ? npc.info() : null; },
      // Golpe do jogador: sai de "from" na direção "dir", alcança 2,3 m
      strike: function (from, dir, power) {
        if (!npc) return null;
        const reach = 2.3;
        return npc.strike(from, { x: from.x + dir.x * reach, y: from.y + dir.y * reach, z: from.z + dir.z * reach }, power);
      },
    };
  }

  // ---------- Céu (com lua e um brilho quente para o lado da vila) ----------
  function makeSky(THREE, moonDir) {
    const group = new THREE.Group();
    const radius = 300;
    const geo = new THREE.SphereGeometry(radius, 32, 16);
    const top = new THREE.Color('#070b16');
    const horizon = new THREE.Color('#1f2838');
    const warm = new THREE.Color('#6a3a22');
    const color = new THREE.Color();
    const pos = geo.attributes.position;
    const colors = [];
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i) / radius;
      const z = pos.getZ(i) / radius;
      color.copy(horizon).lerp(top, smoothstep(0, 0.6, y));
      const warmth = Math.max(0, -z) * (1 - smoothstep(0, 0.3, Math.abs(y)));
      color.lerp(warm, warmth * 0.7);
      colors.push(color.r, color.g, color.b);
    }
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    const sky = new THREE.Mesh(
      geo,
      new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false })
    );
    sky.renderOrder = -2;
    group.add(sky);

    // Lua: uma imagem redonda que sempre fica de frente para a câmera
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const g = canvas.getContext('2d');
    const halo = g.createRadialGradient(size / 2, size / 2, size * 0.2, size / 2, size / 2, size / 2);
    halo.addColorStop(0, 'rgba(238, 230, 207, 0.35)');
    halo.addColorStop(1, 'rgba(238, 230, 207, 0)');
    g.fillStyle = halo;
    g.fillRect(0, 0, size, size);
    g.fillStyle = '#eee6cf';
    g.beginPath();
    g.arc(size / 2, size / 2, size * 0.2, 0, Math.PI * 2);
    g.fill();
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const moon = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, fog: false, depthWrite: false }));
    moon.position.copy(moonDir).multiplyScalar(260);
    moon.scale.set(36, 36, 1);
    group.add(moon);

    return group;
  }

  // ---------- Chão com grama e a trilha de terra ----------
  function makeGround(THREE, rand) {
    const size = 320;
    const segments = 200;
    const geo = new THREE.PlaneGeometry(size, size, segments, segments);
    geo.rotateX(-Math.PI / 2);

    const grassDark = new THREE.Color('#2b4326');
    const grassLight = new THREE.Color('#3f5a2e');
    const dirt = new THREE.Color('#5e4832');
    const trodden = new THREE.Color('#4b4630');
    const color = new THREE.Color();
    const pos = geo.attributes.position;
    const colors = [];
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      pos.setY(i, heightAt(x, z));
      color.copy(grassDark).lerp(grassLight, rand());
      color.lerp(dirt, 1 - smoothstep(1.2, 2.8, distanceToPath(x, z)));
      const v = distanceToVillage(x, z);
      color.lerp(trodden, (1 - smoothstep(VILLAGE_RADIUS - 4, VILLAGE_RADIUS + 3, v)) * 0.65); // chão pisado da vila
      color.lerp(dirt, 1 - smoothstep(7, 10, v)); // praça de terra
      colors.push(color.r, color.g, color.b);
    }
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.computeVertexNormals();

    return new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
  }

  // Junta várias peças 3D numa só (para desenhar mais rápido)
  function mergeGeometries(THREE, parts) {
    const list = parts.map(function (g) { return g.index ? g.toNonIndexed() : g; });
    let total = 0;
    list.forEach(function (g) { total += g.attributes.position.count; });
    const position = new Float32Array(total * 3);
    const normal = new Float32Array(total * 3);
    let offset = 0;
    list.forEach(function (g) {
      position.set(g.attributes.position.array, offset * 3);
      normal.set(g.attributes.normal.array, offset * 3);
      offset += g.attributes.position.count;
    });
    const merged = new THREE.BufferGeometry();
    merged.setAttribute('position', new THREE.BufferAttribute(position, 3));
    merged.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
    return merged;
  }

  // ---------- Pinheiros ----------
  function makeTrees(THREE, rand, obstacles) {
    // Um pinheiro "de tamanho 1": tronco + 3 cones de folhas. Depois cada um ganha seu tamanho.
    const foliageGeo = mergeGeometries(THREE, [
      new THREE.ConeGeometry(0.24, 0.42, 7).translate(0, 0.42, 0),
      new THREE.ConeGeometry(0.18, 0.36, 7).translate(0, 0.61, 0),
      new THREE.ConeGeometry(0.12, 0.3, 7).translate(0, 0.8, 0),
    ]);
    const trunkGeo = new THREE.CylinderGeometry(0.025, 0.04, 0.34, 6).translate(0, 0.17, 0);

    // Escolhe onde nasce cada árvore: uma grade com um pouco de bagunça
    const spawnX = pathX(SPAWN_Z);
    const spots = [];
    const step = 4.6;
    for (let gx = -FOREST_RADIUS; gx <= FOREST_RADIUS; gx += step) {
      for (let gz = -FOREST_RADIUS; gz <= FOREST_RADIUS; gz += step) {
        const x = gx + (rand() - 0.5) * step * 0.9;
        const z = gz + (rand() - 0.5) * step * 0.9;
        const r = Math.hypot(x, z);
        if (r > FOREST_RADIUS) continue;
        if (distanceToPath(x, z) < 3.4 + rand() * 2.5) continue;    // deixa a trilha livre
        if (Math.hypot(x - spawnX, z - SPAWN_Z) < 8) continue;      // clareira do começo
        if (distanceToVillage(x, z) < VILLAGE_RADIUS + 5 + rand() * 5) continue; // clareira da vila
        const keep = 0.42 + smoothstep(60, 110, r) * 0.5;           // mais fechada nas bordas
        if (rand() > keep) continue;
        spots.push({ x: x, z: z, size: 6 + rand() * 6 });
      }
    }

    const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshLambertMaterial({ color: '#3d2c1e', flatShading: true }), spots.length);
    const foliage = new THREE.InstancedMesh(foliageGeo, new THREE.MeshLambertMaterial({ color: '#ffffff', flatShading: true }), spots.length);

    const matrix = new THREE.Matrix4();
    const rotation = new THREE.Quaternion();
    const position = new THREE.Vector3();
    const scale = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    const color = new THREE.Color();

    spots.forEach(function (t, i) {
      rotation.setFromAxisAngle(up, rand() * Math.PI * 2);
      position.set(t.x, heightAt(t.x, t.z) - 0.2, t.z);
      scale.set(t.size * (0.85 + rand() * 0.3), t.size, t.size * (0.85 + rand() * 0.3));
      matrix.compose(position, rotation, scale);
      trunks.setMatrixAt(i, matrix);
      foliage.setMatrixAt(i, matrix);
      color.setHSL(0.27 + rand() * 0.07, 0.3 + rand() * 0.15, 0.16 + rand() * 0.07);
      foliage.setColorAt(i, color);
      // O jogador esbarra nos galhos de baixo, não só no tronco
      obstacles.push({ x: t.x, z: t.z, r: 0.12 * t.size });
    });

    const group = new THREE.Group();
    group.add(trunks, foliage);
    return group;
  }

  // ---------- Pedras ----------
  function makeRocks(THREE, rand, obstacles) {
    const count = 90;
    const rocks = new THREE.InstancedMesh(
      new THREE.IcosahedronGeometry(1, 0),
      new THREE.MeshLambertMaterial({ color: '#ffffff', flatShading: true }),
      count
    );
    const matrix = new THREE.Matrix4();
    const rotation = new THREE.Quaternion();
    const euler = new THREE.Euler();
    const position = new THREE.Vector3();
    const scale = new THREE.Vector3();
    const color = new THREE.Color();

    let placed = 0;
    while (placed < count) {
      const angle = rand() * Math.PI * 2;
      const dist = Math.sqrt(rand()) * WORLD_RADIUS;
      const x = Math.cos(angle) * dist;
      const z = Math.sin(angle) * dist;
      if (distanceToPath(x, z) < 2.8) continue;
      if (distanceToVillage(x, z) < VILLAGE_RADIUS + 3) continue;
      const s = 0.3 + rand() * rand() * 1.6;
      euler.set(rand() * 3, rand() * 3, rand() * 3);
      rotation.setFromEuler(euler);
      position.set(x, heightAt(x, z) - s * 0.25, z);
      scale.set(s * (0.8 + rand() * 0.6), s * (0.5 + rand() * 0.4), s * (0.8 + rand() * 0.6));
      matrix.compose(position, rotation, scale);
      rocks.setMatrixAt(placed, matrix);
      const gray = 0.32 + rand() * 0.12;
      color.setRGB(gray, gray * 0.98, gray * 0.94);
      rocks.setColorAt(placed, color);
      if (s > 0.6) obstacles.push({ x: x, z: z, r: s * 0.9 });
      placed++;
    }
    return rocks;
  }

  // ---------- Arbustos ----------
  function makeBushes(THREE, rand) {
    const count = 320;
    const bushes = new THREE.InstancedMesh(
      new THREE.IcosahedronGeometry(1, 0),
      new THREE.MeshLambertMaterial({ color: '#ffffff', flatShading: true }),
      count
    );
    const matrix = new THREE.Matrix4();
    const rotation = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const position = new THREE.Vector3();
    const scale = new THREE.Vector3();
    const color = new THREE.Color();

    let placed = 0;
    while (placed < count) {
      const angle = rand() * Math.PI * 2;
      const dist = Math.sqrt(rand()) * FOREST_RADIUS * 0.85;
      const x = Math.cos(angle) * dist;
      const z = Math.sin(angle) * dist;
      if (distanceToPath(x, z) < 2.4) continue;
      if (distanceToVillage(x, z) < VILLAGE_RADIUS + 1.5) continue;
      const s = 0.4 + rand() * 0.6;
      rotation.setFromAxisAngle(up, rand() * Math.PI * 2);
      position.set(x, heightAt(x, z) + s * 0.15, z);
      scale.set(s * (1 + rand() * 0.5), s * 0.65, s * (1 + rand() * 0.5));
      matrix.compose(position, rotation, scale);
      bushes.setMatrixAt(placed, matrix);
      color.setHSL(0.27 + rand() * 0.08, 0.35, 0.14 + rand() * 0.07);
      bushes.setColorAt(placed, color);
      placed++;
    }
    return bushes;
  }

  // ---------- Brilho redondo (usado na luz da vila e nos vaga-lumes) ----------
  function makeGlowTexture(THREE) {
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const g = canvas.getContext('2d');
    const gradient = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    gradient.addColorStop(0, 'rgba(255,255,255,1)');
    gradient.addColorStop(0.25, 'rgba(255,255,255,0.6)');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gradient;
    g.fillRect(0, 0, size, size);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  }

  // ---------- Brilho da vila no céu (dá para ver de longe) ----------
  function makeVillageGlow(THREE, texture) {
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: texture,
        color: '#ff8a3d',
        transparent: true,
        opacity: 0.6,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      })
    );
    sprite.position.set(VILLAGE_X, VILLAGE_HEIGHT + 10, VILLAGE_Z);
    sprite.scale.set(60, 28, 1);
    return sprite;
  }

  // ---------- Vaga-lumes (sempre por perto do jogador) ----------
  function makeFireflies(THREE, rand, texture) {
    const COUNT = 140;
    const AREA = 44; // tamanho da área em volta do jogador
    const flies = [];
    for (let i = 0; i < COUNT; i++) {
      flies.push({
        x: (rand() - 0.5) * AREA,
        z: (rand() - 0.5) * AREA,
        y: 0.4 + rand() * 3.2,
        phase: rand() * Math.PI * 2,
        speed: 0.3 + rand() * 0.6,
      });
    }
    const positions = new Float32Array(COUNT * 3);
    const colors = new Float32Array(COUNT * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const points = new THREE.Points(
      geo,
      new THREE.PointsMaterial({
        size: 0.22,
        map: texture,
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    points.frustumCulled = false;

    const base = new THREE.Color('#ffd27a');
    function wrap(value) {
      return ((((value + AREA / 2) % AREA) + AREA) % AREA) - AREA / 2;
    }

    let time = 0;
    function update(dt, player) {
      time += dt;
      for (let i = 0; i < COUNT; i++) {
        const f = flies[i];
        const t = time * f.speed + f.phase;
        // Cada vaga-lume flutua devagar; os que ficam para trás reaparecem na frente
        const x = player.x + wrap(f.x + Math.sin(t) * 1.5 - player.x);
        const z = player.z + wrap(f.z + Math.cos(t * 0.8) * 1.5 - player.z);
        positions[i * 3] = x;
        positions[i * 3 + 1] = heightAt(x, z) + f.y + Math.sin(t * 1.3) * 0.4;
        positions[i * 3 + 2] = z;
        // Pisca: acende e apaga devagar
        const light = Math.max(0, Math.sin(t * 2.1)) * 0.9 + 0.1;
        colors[i * 3] = base.r * light;
        colors[i * 3 + 1] = base.g * light;
        colors[i * 3 + 2] = base.b * light;
      }
      geo.attributes.position.needsUpdate = true;
      geo.attributes.color.needsUpdate = true;
    }

    return { points: points, update: update };
  }

  window.Ashes = window.Ashes || {};
  window.Ashes.buildWorld = build;
})();
