// ============================================================
// ASHES — O corpo dos personagens (NPCs)
//
// Cada personagem tem um PERFIL de corpo: altura, porte (magro ou forte),
// comprimento das pernas e dos braços, largura dos ombros, força física
// e cores. A partir do perfil saem:
//  - as MEDIDAS de cada parte (e o colisor de cada osso);
//  - o PESO de cada parte = volume × densidade (mais largo = mais pesado);
//  - a FORÇA dos músculos (mais pesado e mais em forma = mais forte);
//  - a MALHA visual (a "pele"), do mesmo tamanho do esqueleto.
//
// Medidas em metros, peso em quilos, força em N·m.
// ============================================================
(function () {
  'use strict';

  // O corpo "médio" (1,75 m, porte médio), em que todas as contas se baseiam
  const AVERAGE = { height: 1.75, build: 0.4, legs: 1, arms: 1, shoulders: 1, fitness: 1 };
  // Peso de cada parte no corpo médio (daqui saem as densidades)
  const AVERAGE_MASS = { pelvis: 10, spine: 8, chest: 12, head: 5, upperArm: 2.5, forearm: 2, thigh: 8, shin: 4, foot: 1.2 };
  // Força máxima de cada músculo no corpo médio (N·m)
  const AVERAGE_POWER = { spine: 320, chest: 280, head: 50, upperArm: 55, forearm: 35, thigh: 420, shin: 400, foot: 110 };

  const PALETTE = {
    skin: ['#e2b48e', '#d9a07a', '#c58c62', '#a8714c', '#8d5a3b'],
    tunic: ['#56663a', '#6b4a2f', '#4a5a6b', '#7a3b2e', '#5c5446', '#3f5a4e'],
    pants: ['#4b4034', '#3a3a36', '#55473a', '#3f362e'],
    hair: ['#3b2a1c', '#1f1a16', '#6b4a2a', '#9a7b4f', '#8a8a84'],
    belt: ['#3a2817', '#2b2018'],
    boots: ['#2e2219', '#3a2a1c'],
  };

  function pick(list, rand) {
    return list[Math.floor(rand() * list.length)];
  }

  function smoothstep(a, b, x) {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  }

  // ---------- Um corpo sorteado (a mesma "semente" dá sempre o mesmo corpo) ----------
  function randomProfile(rand) {
    return {
      height: 1.58 + rand() * 0.34,     // 1,58 m a 1,92 m
      build: rand(),                    // 0 = magro, 1 = forte e pesado
      legs: 0.95 + rand() * 0.1,        // pernas mais curtas ou mais compridas
      arms: 0.95 + rand() * 0.1,        // braços mais curtos ou mais compridos
      shoulders: 0.92 + rand() * 0.18,  // ombros estreitos ou largos
      fitness: 0.8 + rand() * 0.45,     // força física (músculos)
      colors: {
        skin: pick(PALETTE.skin, rand),
        tunic: pick(PALETTE.tunic, rand),
        pants: pick(PALETTE.pants, rand),
        hair: pick(PALETTE.hair, rand),
        belt: pick(PALETTE.belt, rand),
        boots: pick(PALETTE.boots, rand),
        eyes: '#1b1410',
      },
    };
  }

  // ---------- As medidas do corpo (sem peso ainda) ----------
  // Coordenadas do personagem: x = esquerda dele, y = para cima, z = para a frente. Pés no chão em y = 0.
  function shape(profile) {
    const sy = profile.height / AVERAGE.height;   // escala na altura
    const w = 0.88 + profile.build * 0.3;          // largura (1 = médio)
    const d = 0.85 + profile.build * 0.375;        // profundidade da barriga e do peito
    const sh = profile.shoulders;
    const arm = profile.arms * sy;
    const hip = 0.925 * sy * profile.legs;         // altura da junta do quadril
    const knee = hip * (0.5 / 0.925);
    const ankle = 0.075 * sy;
    function up(y) { return hip + (y - 0.925) * sy; } // alturas do tronco, a partir do quadril
    const hs = 0.9 + 0.1 * sy;                     // tamanho da cabeça (varia pouco)
    const shoulderX = 0.225 * w * sh;
    const shoulderY = up(1.48);
    const elbowX = shoulderX + 0.02 * w;
    const elbowY = shoulderY - 0.29 * arm;
    const hipX = 0.09 * w;
    const L = { sy: sy, w: w, d: d, sh: sh, arm: arm, hip: hip, knee: knee, ankle: ankle, up: up, hs: hs,
      shoulderX: shoulderX, shoulderY: shoulderY, elbowX: elbowX, elbowY: elbowY, hipX: hipX };

    // Cada parte: osso + colisor (caixa ou esfera) + junta com o "pai"
    //   cone  = gira para todo lado, até um limite (coluna, pescoço, ombro, quadril)
    //   hinge = dobradiça, gira só entre min e max (cotovelo, joelho, tornozelo)
    const parts = [
      { name: 'pelvis', kind: 'pelvis', region: 'torso', parent: null, box: [0.16 * w, 0.08 * sy, 0.1 * d], center: [0, up(0.96), 0] },
      { name: 'spine', kind: 'spine', region: 'torso', parent: 'pelvis', box: [0.14 * w, 0.1 * sy, 0.09 * d], center: [0, up(1.14), 0],
        joint: { type: 'cone', at: [0, up(1.04), 0], axis: [0, 1, 0], swing: 0.45, twist: 0.35 } },
      { name: 'chest', kind: 'chest', region: 'torso', parent: 'spine', box: [0.18 * w * sh, 0.14 * sy, 0.11 * d], center: [0, up(1.38), 0],
        joint: { type: 'cone', at: [0, up(1.24), 0], axis: [0, 1, 0], swing: 0.4, twist: 0.35 } },
      { name: 'head', kind: 'head', region: 'head', parent: 'chest', sphere: 0.12 * hs, center: [0, up(1.66), 0.01],
        joint: { type: 'cone', at: [0, up(1.53), 0], axis: [0, 1, 0], swing: 0.7, twist: 1.1 } },
    ];
    [1, -1].forEach(function (s) { // s = 1: lado esquerdo, s = -1: lado direito
      const side = s > 0 ? 'L' : 'R';
      parts.push(
        { name: 'upperArm' + side, kind: 'upperArm', region: 'arm' + side, side: side, parent: 'chest',
          box: [0.05 * w, 0.14 * arm, 0.05 * w], center: [(shoulderX + 0.015 * w) * s, shoulderY - 0.15 * arm, 0],
          joint: { type: 'cone', at: [shoulderX * s, shoulderY, 0], axis: [0, -1, 0], swing: 1.5, twist: 0.8 } },
        { name: 'forearm' + side, kind: 'forearm', region: 'arm' + side, side: side, parent: 'upperArm' + side,
          box: [0.045 * w, 0.17 * arm, 0.045 * w], center: [(elbowX + 0.005 * w) * s, elbowY - 0.17 * arm, 0],
          joint: { type: 'hinge', at: [elbowX * s, elbowY, 0], axis: [1, 0, 0], min: -2.4, max: 0 } },
        { name: 'thigh' + side, kind: 'thigh', region: 'leg' + side, side: side, parent: 'pelvis',
          box: [0.07 * w, (hip - knee) / 2 - 0.0025, 0.07 * w], center: [hipX * s, (hip + knee) / 2 - 0.0025, 0],
          // quadril de gente: o "cone" de movimento é inclinado para frente, então a coxa sobe
          // bem para frente (sentar, agachar: ~120°) e vai pouco para trás (~55°)
          joint: { type: 'cone', at: [hipX * s, hip, 0], axis: [0, -1, 0], coneAxis: [0, -Math.cos(0.55), Math.sin(0.55)], swing: 1.5, twist: 0.4 } },
        { name: 'shin' + side, kind: 'shin', region: 'leg' + side, side: side, parent: 'thigh' + side,
          box: [0.055 * w, (knee - ankle) / 2 - 0.0025, 0.055 * w], center: [hipX * s, (knee + ankle) / 2 + 0.0025, 0],
          joint: { type: 'hinge', at: [hipX * s, knee, 0], axis: [1, 0, 0], min: 0, max: 2.5 } },
        { name: 'foot' + side, kind: 'foot', region: 'leg' + side, side: side, parent: 'shin' + side,
          box: [0.05 * w, 0.035 * sy, 0.12 * sy], center: [hipX * s, 0.035 * sy, 0.04 * sy],
          joint: { type: 'hinge', at: [hipX * s, ankle, 0], axis: [1, 0, 0], min: -0.7, max: 0.7 } }
      );
    });
    parts.forEach(function (p, i) { p.index = i; });
    return { parts: parts, L: L };
  }

  function volume(p) {
    return p.sphere ? (4 / 3) * Math.PI * Math.pow(p.sphere, 3) : 8 * p.box[0] * p.box[1] * p.box[2];
  }

  // Densidade de cada tipo de parte (calculada uma vez, a partir do corpo médio)
  let DENSITY = null;
  function densities() {
    if (!DENSITY) {
      DENSITY = {};
      shape(AVERAGE).parts.forEach(function (p) { DENSITY[p.kind] = AVERAGE_MASS[p.kind] / volume(p); });
    }
    return DENSITY;
  }

  // ---------- O corpo completo: medidas + peso + força ----------
  function makeBody(profile) {
    const result = shape(profile);
    const D = densities();
    let mass = 0;
    result.parts.forEach(function (p) {
      p.mass = D[p.kind] * volume(p);  // peso = volume × densidade
      mass += p.mass;
    });
    // Músculos: corpo mais pesado precisa (e tem) músculos mais fortes; "fitness" é o quanto ele é forte
    const scale = (mass / 70.4) * profile.fitness;
    result.parts.forEach(function (p) {
      if (p.joint) p.joint.power = AVERAGE_POWER[p.kind] * scale;
    });
    result.mass = mass;
    result.profile = profile;
    result.standHeight = result.parts[0].center[1] - 0.01; // altura do quadril em pé
    return result;
  }

  // ============================================================
  // A MALHA VISUAL: um aldeão de túnica, com rosto, cabelo e botas.
  // Cada pedaço é preso a um osso; perto das juntas, a pele é dividida
  // entre dois ossos, para dobrar suave (sem "rachar").
  // ============================================================
  function buildMesh(THREE, body, x, y, z, facing) {
    const parts = body.parts;
    const L = body.L;
    const up = L.up;
    const w = L.w;
    const d = L.d;
    const sy = L.sy;
    const hs = L.hs;
    const index = {};
    parts.forEach(function (p) { index[p.name] = p.index; });

    const pieces = [];
    function add(geo, color, weights) {
      pieces.push({ geo: geo, color: new THREE.Color(body.profile.colors[color]), weights: weights });
    }
    const one = function (bone) { return function () { return [[index[bone], 1]]; }; };
    const half = function (a, b) { return function () { return [[index[a], 0.5], [index[b], 0.5]]; }; };
    // Pedaço vertical (braço/perna): divide o peso com o pai em cima e com o filho embaixo
    function limb(bone, parent, topY, child, bottomY) {
      return function (vx, vy) {
        const wp = parent ? 0.5 * smoothstep(topY - 0.05, topY, vy) : 0;
        const wc = child ? 0.5 * (1 - smoothstep(bottomY, bottomY + 0.05, vy)) : 0;
        const list = [[index[bone], 1 - wp - wc]];
        if (wp) list.push([index[parent], wp]);
        if (wc) list.push([index[child], wc]);
        return list;
      };
    }

    // ----- Tronco (túnica): uma peça só, dividida entre quadril, barriga e peito -----
    const outline = [
      [0.0, 0.86], [0.15, 0.84], [0.165, 0.9], [0.17, 0.98], [0.158, 1.06], [0.15, 1.14], [0.158, 1.24],
      [0.18, 1.34], [0.19, 1.42], [0.178, 1.48], [0.14, 1.52], [0.07, 1.545], [0.0, 1.55],
    ].map(function (p) {
      const shoulderWiden = 1 + (L.sh - 1) * smoothstep(1.2, 1.42, p[1]);
      return new THREE.Vector2(p[0] * w * shoulderWiden, up(p[1]));
    });
    const torso = new THREE.LatheGeometry(outline, 28);
    torso.scale(1, 1, (0.62 * d) / w);
    const y1 = up(0.99), y2 = up(1.09), y3 = up(1.19), y4 = up(1.29);
    add(torso, 'tunic', function (vx, vy) {
      const wPelvis = 1 - smoothstep(y1, y2, vy);
      const wChest = smoothstep(y3, y4, vy);
      const list = [];
      if (wPelvis > 0) list.push([index.pelvis, wPelvis]);
      if (1 - wPelvis - wChest > 0) list.push([index.spine, 1 - wPelvis - wChest]);
      if (wChest > 0) list.push([index.chest, wChest]);
      return list;
    });
    const belt = new THREE.TorusGeometry(0.163 * w, 0.022, 6, 28);
    belt.rotateX(Math.PI / 2);
    belt.scale(1, 1, (0.64 * d) / w);
    belt.translate(0, up(0.985), 0);
    add(belt, 'belt', one('pelvis'));

    // ----- Pescoço e cabeça -----
    add(new THREE.CylinderGeometry(0.052 * w, 0.058 * w, 0.13 * sy, 16, 2, true).translate(0, up(1.565), 0), 'skin', limb('head', 'chest', up(1.53), null, 0));
    const head = new THREE.SphereGeometry(0.115 * hs, 28, 20);
    head.scale(1, 1.1, 1.02);
    head.translate(0, up(1.67), 0);
    add(head, 'skin', one('head'));
    const hair = new THREE.SphereGeometry(0.123 * hs, 28, 12, 0, Math.PI * 2, 0, Math.PI * 0.55);
    hair.rotateX(-0.3);
    hair.scale(1, 1.1, 1.03);
    hair.translate(0, up(1.672), -0.006);
    add(hair, 'hair', one('head'));
    add(new THREE.ConeGeometry(0.018 * hs, 0.045 * hs, 8).rotateX(Math.PI / 2).translate(0, up(1.655), 0.12 * hs), 'skin', one('head'));
    [1, -1].forEach(function (s) {
      add(new THREE.SphereGeometry(0.015 * hs, 10, 8).translate(0.042 * hs * s, up(1.685), 0.103 * hs), 'eyes', one('head'));
      add(new THREE.SphereGeometry(0.028 * hs, 10, 8).scale(0.45, 1, 0.75).translate(0.117 * hs * s, up(1.67), -0.005), 'skin', one('head'));
    });

    // ----- Braços e pernas -----
    const shinLen = L.knee - L.ankle;
    [1, -1].forEach(function (s) {
      const side = s > 0 ? 'L' : 'R';
      // braço
      add(new THREE.SphereGeometry(0.07 * w, 16, 12).translate((L.shoulderX - 0.01 * w) * s, L.shoulderY - 0.025 * sy, 0), 'tunic', half('chest', 'upperArm' + side));
      add(new THREE.CylinderGeometry(0.058 * w, 0.05 * w, 0.3 * L.arm, 18, 6, true).translate((L.shoulderX + 0.015 * w) * s, L.shoulderY - 0.15 * L.arm, 0),
        'tunic', limb('upperArm' + side, 'chest', L.shoulderY - 0.01, 'forearm' + side, L.elbowY));
      add(new THREE.SphereGeometry(0.05 * w, 14, 10).translate(L.elbowX * s, L.elbowY, 0), 'tunic', half('upperArm' + side, 'forearm' + side));
      add(new THREE.CylinderGeometry(0.046 * w, 0.04 * w, 0.27 * L.arm, 18, 6, true).translate((L.elbowX + 0.005 * w) * s, L.elbowY - 0.135 * L.arm, 0),
        'skin', limb('forearm' + side, 'upperArm' + side, L.elbowY, null, 0));
      add(new THREE.SphereGeometry(0.05 * w, 14, 10).scale(0.75, 1.3, 0.55).translate((L.elbowX + 0.007 * w) * s, L.elbowY - 0.305 * L.arm, 0.005), 'skin', one('forearm' + side));
      // perna
      add(new THREE.CylinderGeometry(0.078 * w, 0.06 * w, L.hip - L.knee - 0.005, 18, 8, true).translate(L.hipX * s, (L.hip + L.knee) / 2, 0),
        'pants', limb('thigh' + side, 'pelvis', L.hip, 'shin' + side, L.knee));
      add(new THREE.SphereGeometry(0.062 * w, 14, 10).translate(L.hipX * s, L.knee, 0.005), 'pants', half('thigh' + side, 'shin' + side));
      add(new THREE.CylinderGeometry(0.058 * w, 0.053 * w, 0.47 * shinLen, 18, 4, true).translate(L.hipX * s, L.knee - 0.235 * shinLen, 0),
        'pants', limb('shin' + side, 'thigh' + side, L.knee, null, 0));
      add(new THREE.CylinderGeometry(0.057 * w, 0.05 * w, 0.54 * shinLen, 18, 4).translate(L.hipX * s, L.ankle + 0.27 * shinLen, 0),
        'boots', limb('shin' + side, null, 0, 'foot' + side, L.ankle));
      add(new THREE.BoxGeometry(0.11 * w, 0.08 * sy, 0.26 * sy, 3, 2, 6).translate(L.hipX * s, 0.04 * sy, 0.045 * sy), 'boots', one('foot' + side));
    });

    // ----- Junta tudo numa malha só, com os pesos dos ossos -----
    let vertexCount = 0;
    let indexCount = 0;
    pieces.forEach(function (p) {
      vertexCount += p.geo.attributes.position.count;
      indexCount += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count;
    });
    const position = new Float32Array(vertexCount * 3);
    const normal = new Float32Array(vertexCount * 3);
    const color = new Float32Array(vertexCount * 3);
    const skinIndex = new Uint16Array(vertexCount * 4);
    const skinWeight = new Float32Array(vertexCount * 4);
    const indices = new Uint32Array(indexCount);
    let v = 0;
    let n = 0;
    pieces.forEach(function (p) {
      const pos = p.geo.attributes.position;
      const nor = p.geo.attributes.normal;
      const start = v;
      for (let i = 0; i < pos.count; i++, v++) {
        position[v * 3] = pos.getX(i); position[v * 3 + 1] = pos.getY(i); position[v * 3 + 2] = pos.getZ(i);
        normal[v * 3] = nor.getX(i); normal[v * 3 + 1] = nor.getY(i); normal[v * 3 + 2] = nor.getZ(i);
        color[v * 3] = p.color.r; color[v * 3 + 1] = p.color.g; color[v * 3 + 2] = p.color.b;
        const list = p.weights(pos.getX(i), pos.getY(i), pos.getZ(i)).slice(0, 4);
        let sum = 0;
        list.forEach(function (e) { sum += e[1]; });
        list.forEach(function (e, k) { skinIndex[v * 4 + k] = e[0]; skinWeight[v * 4 + k] = e[1] / sum; });
      }
      if (p.geo.index) {
        for (let i = 0; i < p.geo.index.count; i++) indices[n++] = start + p.geo.index.getX(i);
      } else {
        for (let i = 0; i < pos.count; i++) indices[n++] = start + i;
      }
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(color, 3));
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndex, 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeight, 4));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));

    // Coloca a malha no lugar dele no mundo
    const rot = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), facing);
    const place = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), rot, new THREE.Vector3(1, 1, 1));
    geo.applyMatrix4(place);

    // ----- O esqueleto (rig): um osso por parte, com a mesma hierarquia -----
    const bones = parts.map(function (p) {
      const bone = new THREE.Bone();
      bone.name = p.name;
      return bone;
    });
    const inv = rot.clone().invert();
    parts.forEach(function (p, i) {
      const world = new THREE.Vector3(p.center[0], p.center[1], p.center[2]).applyMatrix4(place);
      if (!p.parent) {
        bones[i].position.copy(world);
        bones[i].quaternion.copy(rot);
      } else {
        const parent = parts[index[p.parent]];
        const parentWorld = new THREE.Vector3(parent.center[0], parent.center[1], parent.center[2]).applyMatrix4(place);
        bones[i].position.copy(world.sub(parentWorld).applyQuaternion(inv));
        bones[index[p.parent]].add(bones[i]);
      }
    });

    const mesh = new THREE.SkinnedMesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }));
    mesh.add(bones[0]);
    mesh.updateMatrixWorld(true);
    mesh.bind(new THREE.Skeleton(bones));
    mesh.frustumCulled = false; // ele se mexe muito: sempre desenha

    return { mesh: mesh, bones: bones, triangles: indexCount / 3 };
  }

  window.Ashes = window.Ashes || {};
  window.Ashes.NPCBody = {
    AVERAGE: AVERAGE,
    randomProfile: randomProfile,
    makeBody: makeBody,
    buildMesh: buildMesh,
  };
})();
