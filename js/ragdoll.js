// ============================================================
// ASHES — Personagem com "active ragdoll" (boneco de física com músculos)
//
// O corpo (medidas, peso e malha) vem do npc-body.js. Aqui fica:
//  1. a FÍSICA: ossos com peso, colisores e juntas;
//  2. os MÚSCULOS: "motores" nas juntas, com força máxima;
//  3. o EQUILÍBRIO ATIVO: centro de massa em cima dos pés, passos;
//  4. a REAÇÃO POR REGIÃO: cabeça, tronco, quadril, braços, pernas;
//  5. o LIMITE DE QUEDA: barra de estabilidade + limites do corpo;
//  6. a RECUPERAÇÃO: levantar de um jeito que depende de como caiu;
//  7. o ESTADO DE FERIMENTO: vida de cada região, que muda tudo acima.
//
// Medidas em metros, peso em quilos, força em N·m, impulso em N·s.
// ============================================================
(function () {
  'use strict';

  const STEP = 1 / 120;          // a física calcula 120 vezes por segundo
  const MUSCLE_SPEED = 10;       // rapidez com que os músculos corrigem a pose
  const MAX_TURN = 10;           // giro máximo de uma junta (radianos por segundo)
  const LIMP = 0.05;             // força que sobra quando ele está "mole"
  const SLEEP_DISTANCE = 70;     // longe disso, a física dele "dorme" (poupa o celular)
  const PLAYER_RADIUS = 0.35;    // "largura" do jogador (igual ao game.js)
  const PUSH = 70;               // força do empurrão andando (N para cada m/s)
  const SHOVE_SPEED = 4.5;       // acima desta velocidade (correndo), o esbarrão vira tranco
  const PUNCH = 22;              // impulso de um golpe (N·s); correndo, 1,5 vez mais
  const HEAL_DELAY = 6;          // segundos sem apanhar até começar a sarar
  const HEAL_RATE = 1.5;         // vida recuperada por segundo, em cada região
  // Força máxima do "ajudante" invisível (N·m por kg de corpo). Só age levantando, e só com apoio no chão.
  let SPOT = 1.5;      // no chão (rolar, nivelar de quatro)
  let SPOT_RISE = 4;   // endireitando o tronco e ficando de pé (só com os pés no chão)

  // Cada região do corpo: quanto o golpe machuca (damage) e quanto abala o equilíbrio (balance)
  const REGIONS = {
    head: { damage: 1.2, balance: 1.6 },
    torso: { damage: 0.6, balance: 1.0 },
    armL: { damage: 0.8, balance: 0.4 },
    armR: { damage: 0.8, balance: 0.4 },
    legL: { damage: 0.8, balance: 1.5 },
    legR: { damage: 0.8, balance: 1.5 },
  };
  const REGION_NAMES = { head: 'Head', torso: 'Torso', armL: 'Left arm', armR: 'Right arm', legL: 'Left leg', legR: 'Right leg' };

  function smoothstep(a, b, x) {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  }

  function clamp(v, a, b) {
    return Math.max(a, Math.min(b, v));
  }

  function createNPC(THREE, CANNON, opts) {
    const flags = opts.testFlags || {}; // só para testes
    const body = window.Ashes.NPCBody.makeBody(opts.profile);
    const parts = body.parts;
    const P = {};
    parts.forEach(function (p) { P[p.name] = p; });
    const M = body.mass;               // peso total
    const STAND = body.standHeight;    // altura do quadril em pé
    const groundY = opts.groundY;

    const UP = new CANNON.Vec3(0, 1, 0);
    const AXIS_X = new CANNON.Vec3(1, 0, 0);
    const AXIS_Z = new CANNON.Vec3(0, 0, 1);
    const startRotation = new CANNON.Quaternion();
    startRotation.setFromAxisAngle(UP, opts.facing);
    const origin = new CANNON.Vec3(opts.x, groundY, opts.z);
    function toWorld(local) {
      return startRotation.vmult(new CANNON.Vec3(local[0], local[1], local[2])).vadd(origin);
    }

    // ============================================================
    // 1. O MUNDO DA FÍSICA (só em volta dele)
    // ============================================================
    const world = new CANNON.World({ gravity: new CANNON.Vec3(0, -9.82, 0) });
    world.broadphase = new CANNON.SAPBroadphase(world);
    world.solver.iterations = 20;
    world.defaultContactMaterial.friction = 0.8;
    world.defaultContactMaterial.restitution = 0;

    const GROUP_BODY = 1;
    const GROUP_WORLD = 2;

    // Chão (a vila é plana)
    const ground = new CANNON.Body({ mass: 0, shape: new CANNON.Plane(), collisionFilterGroup: GROUP_WORLD, collisionFilterMask: GROUP_BODY });
    ground.quaternion.setFromAxisAngle(AXIS_X, -Math.PI / 2);
    ground.position.set(0, groundY, 0);
    world.addBody(ground);

    // Casas, fogueira, poço e postes por perto também são sólidos para ele
    opts.obstacles.forEach(function (o) {
      const solid = new CANNON.Body({ mass: 0, collisionFilterGroup: GROUP_WORLD, collisionFilterMask: GROUP_BODY });
      if (o.hw) {
        solid.addShape(new CANNON.Box(new CANNON.Vec3(o.hw, 2, o.hd)));
        solid.position.set(o.x, groundY + 2, o.z);
        solid.quaternion.setFromAxisAngle(UP, Math.atan2(o.sin, o.cos));
      } else {
        solid.addShape(new CANNON.Cylinder(o.r, o.r, 3, 10));
        solid.position.set(o.x, groundY + 1.5, o.z);
      }
      world.addBody(solid);
    });

    // Ossos com peso e colisores (o peso de cada um veio do npc-body.js)
    parts.forEach(function (p) {
      const b = new CANNON.Body({
        mass: p.mass,
        shape: p.sphere ? new CANNON.Sphere(p.sphere) : new CANNON.Box(new CANNON.Vec3(p.box[0], p.box[1], p.box[2])),
        linearDamping: 0.05,
        angularDamping: 0.3,
        collisionFilterGroup: GROUP_BODY,
        collisionFilterMask: GROUP_BODY | GROUP_WORLD,
      });
      b.position.copy(toWorld(p.center));
      b.quaternion.copy(startRotation);
      b.part = p;
      world.addBody(b);
      p.body = b;
    });

    // Um "motor" que gira o corpo B em relação ao corpo A (em n eixos)
    function makeMotor(a, b, axes) {
      const constraint = new CANNON.Constraint(a, b);
      constraint.update = function () {}; // os eixos são escolhidos por nós, a cada passo
      const motors = [];
      for (let i = 0; i < axes; i++) {
        const eq = new CANNON.RotationalMotorEquation(a, b, 0);
        constraint.equations.push(eq);
        motors.push(eq);
      }
      world.addConstraint(constraint);
      return motors;
    }

    // Faz um motor girar B (em relação a A) em volta de "axis", na velocidade "speed", com força até "force" (N·m).
    // (O cannon-es mede o limite como "impulso por passo", por isso multiplicamos pela duração do passo.)
    function runMotor(eq, axis, speed, force) {
      eq.axisA.copy(axis);
      eq.axisB.copy(axis);
      eq.targetVelocity = -speed;
      eq.maxForce = force * STEP;
      eq.minForce = -force * STEP;
    }

    // ============================================================
    // 2. JUNTAS E MÚSCULOS
    // ============================================================
    const joints = [];
    parts.forEach(function (p) {
      if (!p.joint) return;
      const parent = P[p.parent];
      const j = p.joint;
      const pivotA = new CANNON.Vec3(j.at[0] - parent.center[0], j.at[1] - parent.center[1], j.at[2] - parent.center[2]);
      const pivotB = new CANNON.Vec3(j.at[0] - p.center[0], j.at[1] - p.center[1], j.at[2] - p.center[2]);
      const axis = new CANNON.Vec3(j.axis[0], j.axis[1], j.axis[2]);
      // (o centro do cone pode ser inclinado em relação ao "pai": é assim que o quadril dobra mais para frente)
      const coneAxis = j.coneAxis ? new CANNON.Vec3(j.coneAxis[0], j.coneAxis[1], j.coneAxis[2]) : axis.clone();
      world.addConstraint(j.type === 'cone'
        ? new CANNON.ConeTwistConstraint(parent.body, p.body, { pivotA: pivotA, pivotB: pivotB, axisA: coneAxis, axisB: axis.clone(), angle: j.swing, twistAngle: j.twist })
        : new CANNON.HingeConstraint(parent.body, p.body, { pivotA: pivotA, pivotB: pivotB, axisA: axis, axisB: axis.clone() }));
      j.axisVec = axis.clone();           // eixo do membro (nele mesmo)
      j.coneVec = coneAxis.clone();       // centro do cone de movimento (no "pai")
      j.pivotA = pivotA; // onde fica a junta, no "pai"
      j.motors = makeMotor(parent.body, p.body, j.type === 'cone' ? 3 : 1);
      j.target = new CANNON.Quaternion(); // pose que o músculo quer (em relação ao "pai")
      j.targetAngle = 0;                  // (para dobradiças)
      j.part = p;
      j.parent = parent;
      j.region = p.region;
      joints.push(j);
    });

    // Comprimento de braços e pernas (para o IK: saber até onde cada membro alcança)
    function dist3(a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); }
    ['L', 'R'].forEach(function (side) {
      const thigh = P['thigh' + side].joint, shin = P['shin' + side].joint, foot = P['foot' + side].joint;
      const upper = P['upperArm' + side].joint, fore = P['forearm' + side].joint;
      thigh.lowerName = 'shin' + side;
      thigh.length = dist3(thigh.at, shin.at);   // quadril → joelho
      shin.length = dist3(shin.at, foot.at);     // joelho → tornozelo
      upper.lowerName = 'forearm' + side;
      upper.length = dist3(upper.at, fore.at);   // ombro → cotovelo
      fore.length = 2 * P['forearm' + side].box[1]; // cotovelo → mão
    });
    parts.forEach(function (p) { p.touching = false; }); // encostado no chão?

    // Motores do "senso de equilíbrio": giram quadril e peito (presos ao chão, que não se mexe)
    // SEM AJUDA INVISÍVEL: para girar o tronco (endireitar, deitar as costas, rolar), ele empurra
    // contra os pés, joelhos e mãos que estão no chão. Cada par (tronco, apoio) tem um "motor";
    // a força vai para os dois lados, e quem segura o apoio é o chão (atrito e apoio de verdade).
    // Apoio no ar não ajuda em nada.
    const SUPPORTS = ['footL', 'footR', 'shinL', 'shinR', 'forearmL', 'forearmR'];
    const turners = { pelvis: {}, chest: {} };
    ['pelvis', 'chest'].forEach(function (torso) {
      SUPPORTS.forEach(function (s) { turners[torso][s] = makeMotor(P[s].body, P[torso].body, 2); });
    });
    // A ÚNICA ajuda invisível que sobrou: um "ajudante" fraco que segura o tronco quando ele está
    // passando de "de quatro" para "ajoelhado" (a etapa mais difícil). Só age com apoio no chão,
    // e o quanto ele é usado aparece no painel da física ("Invisible help").
    const spotPelvis = makeMotor(ground, P.pelvis.body, 2);
    const spotChest = makeMotor(ground, P.chest.body, 2);
    let helpUsed = 0;    // força da ajuda invisível no último passo (N·m)
    let helpAverage = 0; // média dos últimos instantes
    function relaxTurners() {
      // mede quanto o "ajudante" fez no passo anterior (o cannon-es guarda a força de cada motor)
      helpUsed = 0;
      spotPelvis.concat(spotChest).forEach(function (eq) {
        helpUsed += Math.abs(eq.multiplier || 0);
        eq.maxForce = 0;
        eq.minForce = 0;
      });
      helpAverage += (helpUsed - helpAverage) * 0.02;
      ['pelvis', 'chest'].forEach(function (torso) {
        SUPPORTS.forEach(function (s) {
          turners[torso][s].forEach(function (eq) { eq.maxForce = 0; eq.minForce = 0; });
        });
      });
    }

    // Atrito da sola: o pé apoiado não escorrega para os lados (até 400 N); para cima ele sai livre
    const pinBase = new CANNON.Body({ mass: 0 });
    world.addBody(pinBase);
    const footPins = {};
    ['L', 'R'].forEach(function (side) {
      const sole = new CANNON.Vec3(0, -P['foot' + side].box[1], 0.02);
      const constraint = new CANNON.PointToPointConstraint(P['foot' + side].body, sole, pinBase, new CANNON.Vec3(), 400 * STEP);
      constraint.disable();
      world.addConstraint(constraint);
      footPins[side] = { constraint: constraint, sole: sole, on: false };
    });

    // ============================================================
    // A MALHA VISUAL E O MODO "PHYSICS VIEW"
    // ============================================================
    const visual = window.Ashes.NPCBody.buildMesh(THREE, body, opts.x, groundY, opts.z, opts.facing);
    const group = new THREE.Group();
    group.add(visual.mesh);

    const debugGroup = new THREE.Group();
    debugGroup.visible = false;
    parts.forEach(function (p) {
      const geo = p.sphere ? new THREE.SphereGeometry(p.sphere, 12, 8) : new THREE.BoxGeometry(p.box[0] * 2, p.box[1] * 2, p.box[2] * 2);
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: '#4cff7a', wireframe: true, depthTest: false, transparent: true, opacity: 0.85 }));
      m.renderOrder = 10;
      debugGroup.add(m);
      p.debugMesh = m;
    });
    const skeletonHelper = new THREE.SkeletonHelper(visual.mesh);
    skeletonHelper.material.depthTest = false;
    skeletonHelper.renderOrder = 11;
    debugGroup.add(skeletonHelper);
    group.add(debugGroup);
    const healthyColor = new THREE.Color('#4cff7a');
    const hurtColor = new THREE.Color('#ff4c3c');

    // ============================================================
    // 7. ESTADO DE FERIMENTO (vida de cada região, de 0 a 100)
    // ============================================================
    const health = { head: 100, torso: 100, armL: 100, armR: 100, legL: 100, legR: 100 };
    const flinch = { head: 0, torso: 0, armL: 0, armR: 0, legL: 0, legR: 0 }; // "susto": músculos soltam por um instante
    let lastHurt = -99;
    let lastHit = '';

    function hp(region) { return health[region] / 100; }
    function legsHealth() { return (health.legL + health.legR) / 200; }
    function averageHealth() {
      let sum = 0;
      Object.keys(health).forEach(function (k) { sum += health[k]; });
      return sum / 600;
    }
    // Força de um músculo, de acordo com o ferimento e o susto da região
    function regionPower(region) {
      return (0.25 + 0.75 * hp(region)) * (1 - 0.85 * flinch[region]);
    }

    function hurt(region, amount) {
      health[region] = Math.max(0, health[region] - amount);
      lastHurt = time;
    }

    // ============================================================
    // O "CÉREBRO"
    // ============================================================
    const STATES = { STANDING: 'Standing', FALLEN: 'Fallen', RECOVERING: 'Getting up', DOWNED: 'Downed' };
    // Etapas de levantar (6. recuperação procedural)
    let state = STATES.STANDING;
    let phase = null;
    let stateTime = 0;
    let phaseTime = 0;
    let stillTime = 0;
    let airTime = 0;
    let restTime = 2.5;     // quanto tempo fica no chão antes de tentar levantar
    let attempts = 0;
    let step = null;        // passo em andamento
    let strength = 1;       // força geral dos músculos (1 = normal, perto de 0 = mole)
    let stability = 100;    // 5. limite de queda: chegou a zero, cai
    let dizzy = 0;          // segundos de tontura (golpe na cabeça)
    let hunch = 0;          // segundos curvado (golpe no tronco)
    let wobble = 0;         // "bambeada" logo depois de um golpe ou tranco (o equilíbrio afrouxa)
    const recoil = { x: 0, z: 0, head: 0, t: 0 }; // o tronco tomba para o lado do golpe, e volta
    const buckle = { L: 0, R: 0 }; // segundos com o joelho cedendo (golpe na perna)
    let impactChecked = false;
    let lookYaw = 0;
    let lookPitch = 0;
    let time = 0;
    let touching = false;
    let fallReason = '';
    // Reflexo de proteção na queda (só acordado): para que lado está caindo e se já chegou ao chão
    let fallKind = null;    // 'front', 'back', 'left' ou 'right' (decidido no começo da queda)
    let landed = false;     // o tronco já bateu no chão: os braços relaxam
    let bracing = false;    // ainda caindo: braços, cabeça e pernas se protegem

    // O jogador esbarra no corpo dele (cabeça, peito e quadril), como esbarra numa casa
    const blockers = [
      { part: P.head, x: 0, z: 0, r: 0.14 },
      { part: P.chest, x: 0, z: 0, r: 0.2 },
      { part: P.pelvis, x: 0, z: 0, r: 0.18 },
    ];

    const v1 = new CANNON.Vec3();
    const v2 = new CANNON.Vec3();
    const qA = new CANNON.Quaternion();
    const qB = new CANNON.Quaternion();
    const qC = new CANNON.Quaternion();
    const com = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };

    // Centro de massa do corpo inteiro (e a velocidade dele)
    function updateCenterOfMass() {
      com.x = com.y = com.z = com.vx = com.vy = com.vz = 0;
      parts.forEach(function (p) {
        const b = p.body;
        com.x += b.mass * b.position.x; com.y += b.mass * b.position.y; com.z += b.mass * b.position.z;
        com.vx += b.mass * b.velocity.x; com.vy += b.mass * b.velocity.y; com.vz += b.mass * b.velocity.z;
      });
      com.x /= M; com.y /= M; com.z /= M; com.vx /= M; com.vy /= M; com.vz /= M;
    }

    function setTarget(name, x, y, z) {
      const j = P[name].joint;
      if (j.type === 'hinge') j.targetAngle = x;
      else j.target.setFromEuler(x, y || 0, z || 0, 'YXZ');
    }

    // Quanto uma parte está inclinada (0 = em pé, 1.57 = deitada)
    function tilt(b) {
      b.quaternion.vmult(UP, v1);
      return Math.acos(clamp(v1.y, -1, 1));
    }

    // Para onde o peito aponta: >0 = virado para cima (de costas no chão), <0 = de bruços
    function chestFacingUp() {
      P.chest.body.quaternion.vmult(AXIS_Z, v1);
      return v1.y;
    }

    // Direção "para a esquerda dele" (pelo quadril), só no chão
    function hipsLeft() {
      P.pelvis.body.quaternion.vmult(AXIS_X, v2);
      const len = Math.hypot(v2.x, v2.z) || 1;
      return { x: v2.x / len, z: v2.z / len };
    }

    // ---------- Reflexo de proteção ao cair ----------
    // Uma pessoa acordada não cai "dura": ela olha para onde está caindo e se protege.
    //  - de frente: as mãos vão ao chão na frente (cotovelos para trás, prontos para amortecer),
    //    a cabeça vai para trás (protege o rosto) e os joelhos dobram;
    //  - de costas: "senta" na queda (quadril e joelhos dobram), as mãos vão para trás e para os
    //    lados e o queixo vai para o peito (protege a nuca);
    //  - de lado: o braço daquele lado vai ao chão e o outro se encolhe junto do peito.
    const fallDir = new CANNON.Vec3(), facingH = new CANNON.Vec3(), leftH = new CANNON.Vec3(), armDir = new CANNON.Vec3(), elbowDir = new CANNON.Vec3();
    function braceForFall() {
      const chest = P.chest.body;
      chest.quaternion.vmult(AXIS_Z, facingH); facingH.y = 0;
      chest.quaternion.vmult(AXIS_X, leftH); leftH.y = 0;
      if (facingH.length() < 0.1 || leftH.length() < 0.1) return; // já está deitado: nada a mirar
      facingH.normalize(); leftH.normalize();
      // para onde o corpo vai: pela velocidade; se ainda está devagar, pela inclinação do peito
      fallDir.set(com.vx, 0, com.vz);
      if (fallDir.length() < 0.4) { chest.quaternion.vmult(UP, fallDir); fallDir.y = 0; }
      if (fallDir.length() < 1e-3) fallDir.copy(facingH);
      fallDir.normalize();
      const f = fallDir.dot(facingH), l = fallDir.dot(leftH);
      if (!fallKind && stateTime > 0.12) fallKind = Math.abs(l) > 1.2 * Math.abs(f) ? (l > 0 ? 'left' : 'right') : (f > 0 ? 'front' : 'back');
      const kind = fallKind || (f >= 0 ? 'front' : 'back');

      if (kind === 'front') {
        setTarget('head', -0.3, 0, 0);
        setTarget('spine', 0.15, 0, 0);
      } else if (kind === 'back') {
        setTarget('head', 0.55, 0, 0);
        setTarget('spine', 0.3, 0, 0);
        setTarget('chest', 0.2, 0, 0);
      } else {
        setTarget('head', 0.25, 0, (kind === 'left' ? -0.35 : 0.35)); // a cabeça inclina para longe do chão
      }
      [1, -1].forEach(function (s) {
        const side = s > 0 ? 'L' : 'R';
        const toSide = (kind === 'left' && s > 0) || (kind === 'right' && s < 0);
        const awaySide = (kind === 'left' && s < 0) || (kind === 'right' && s > 0);
        if (awaySide) { // o braço de cima se encolhe junto do peito
          setTarget('upperArm' + side, -0.7, 0, -0.1 * s);
          setTarget('forearm' + side, -1.7);
        } else {
          if (kind === 'back') {      // mãos para trás e para os lados, em direção ao chão
            armDir.set(fallDir.x * 0.45 + leftH.x * s * 0.55, -0.75, fallDir.z * 0.45 + leftH.z * s * 0.55);
            elbowDir.set(leftH.x * s, -0.2, leftH.z * s);
          } else {                     // de frente ou de lado: mãos ao chão na direção da queda
            const out = toSide ? 0 : 0.2;
            armDir.set(fallDir.x * 0.85 + leftH.x * s * out, -0.5, fallDir.z * 0.85 + leftH.z * s * out);
            elbowDir.set(-facingH.x + leftH.x * s * 0.6, 0, -facingH.z + leftH.z * s * 0.6);
          }
          armDir.normalize(); elbowDir.normalize();
          aimLimb('upperArm' + side, armDir, elbowDir);
          setTarget('forearm' + side, kind === 'back' ? -0.25 : -0.4); // cotovelo destravado: amortece
        }
        // pernas: dobram para baixar o corpo (de costas, ele "senta" na queda)
        if (kind === 'back') { setTarget('thigh' + side, -0.9, 0, 0.08 * s); setTarget('shin' + side, 1.2); }
        else if (kind === 'front') { setTarget('thigh' + side, -0.15, 0, 0.05 * s); setTarget('shin' + side, 0.4); }
        else { setTarget('thigh' + side, -0.4, 0, 0.05 * s); setTarget('shin' + side, 0.6); }
      });
    }

    // ---------- Poses (o que cada músculo quer) ----------
    function updatePose() {
      const breath = Math.sin(time * 1.7);
      const torsoHurt = 1 - hp('torso');
      const sway = dizzy > 0 ? Math.sin(time * 2.3) * 0.12 : 0;

      if (state === STATES.STANDING) {
        const bend = (hunch > 0 ? 0.35 : 0) + torsoHurt * 0.3; // curvado: golpe no tronco ou tronco ferido
        const r = recoil.t / 0.5;                                 // tranco: tomba e volta
        setTarget('spine', 0.01 * breath + bend * 0.6 + recoil.x * r * 0.6, 0, sway * 0.5 + recoil.z * r * 0.6);
        setTarget('chest', -0.02 * breath + bend * 0.5 + recoil.x * r, 0, sway + recoil.z * r);
        setTarget('head', lookPitch + (dizzy > 0 ? 0.15 : 0) + recoil.x * r * recoil.head, lookYaw, sway + recoil.z * r * recoil.head);
        [1, -1].forEach(function (s) {
          const side = s > 0 ? 'L' : 'R';
          const armSway = Math.sin(time * 0.9 + s) * 0.03;
          setTarget('upperArm' + side, -0.06 + armSway, 0, 0.07 * s);
          setTarget('forearm' + side, -0.25);
          const legHurt = 1 - hp('leg' + side);
          const lifting = step && step.side === side && step.t < 0.75;
          const buckling = buckle[side] > 0;
          // perna ferida: joelho meio dobrado (manca)
          setTarget('thigh' + side, lifting ? -0.55 : buckling ? -0.35 : -0.03 - legHurt * 0.15, 0, 0.02 * s);
          setTarget('shin' + side, lifting ? 1.0 : buckling ? 0.95 : 0.06 + legHurt * 0.3);
          setTarget('foot' + side, lifting ? -0.35 : buckling ? -0.3 : -0.03 - legHurt * 0.1);
        });
      } else if (state === STATES.FALLEN || state === STATES.DOWNED) {
        setTarget('spine', 0.1, 0, 0);
        setTarget('chest', 0.1, 0, 0);
        setTarget('head', 0, 0, 0);
        // no chão: braços soltos perto do corpo, cotovelos e joelhos um pouco dobrados
        // (de bruços, os braços ficam um pouco mais abertos: as mãos perto da cintura, prontas para empurrar o chão)
        const prone = clamp(-chestFacingUp() * 2, 0, 1);
        [1, -1].forEach(function (s) {
          const side = s > 0 ? 'L' : 'R';
          setTarget('upperArm' + side, -0.2 + 0.2 * prone, 0, (0.22 + 0.18 * prone) * s);
          setTarget('forearm' + side, -0.55);
          setTarget('thigh' + side, -0.2, 0, 0.05 * s);
          setTarget('shin' + side, 0.3);
          setTarget('foot' + side, 0);
        });
        if (bracing) braceForFall();
      }
      // (Levantando: as poses são calculadas a cada instante pela parte 6, com IK)
    }

    // Rapidez máxima das juntas: reflexos rápidos; levantando, movimentos calmos (no ritmo desta tentativa)
    function jointSpeedLimit() {
      return state === STATES.RECOVERING && getUp.style ? 3.2 * getUp.style.tempo : MAX_TURN;
    }

    // Ângulo atual de uma dobradiça
    function hingeAngle(j) {
      j.parent.body.quaternion.conjugate(qA);
      qA.mult(j.part.body.quaternion, qB);
      let angle = 2 * Math.atan2(qB.x, qB.w);
      if (angle > Math.PI) angle -= Math.PI * 2;
      if (angle < -Math.PI) angle += Math.PI * 2;
      return angle;
    }

    // O músculo nunca "pede" uma pose além do limite da junta: brigar com o limite faz o membro
    // escorregar pela borda e escapar para o lado (era assim que a perna dava um "chute" para cima)
    const limA = new CANNON.Vec3(), limB = new CANNON.Vec3(), limQ = new CANNON.Quaternion();
    function clampConeTarget(j) {
      j.target.vmult(j.axisVec, limA);              // direção do membro que o músculo quer (no "pai")
      const ang = Math.acos(clamp(limA.dot(j.coneVec), -1, 1));
      const maxAng = j.swing * 0.92;
      if (ang <= maxAng) return;
      limA.cross(j.coneVec, limB);                   // gira esse alvo em direção ao centro do cone...
      const len = limB.length();
      if (len < 1e-6) return;
      limB.scale(1 / len, limB);
      limQ.setFromAxisAngle(limB, ang - maxAng);     // ...só até a borda
      limQ.mult(j.target, j.target);
    }

    // Músculo: gira a junta em direção à pose desejada, com a força que ele tem
    function driveJoint(j, power) {
      const a = j.parent.body;
      const b = j.part.body;
      if (j.type === 'cone') {
        clampConeTarget(j);
        a.quaternion.mult(j.target, qA);   // orientação desejada
        b.quaternion.conjugate(qB);
        qA.mult(qB, qC);                   // quanto falta girar
        if (qC.w < 0) { qC.x = -qC.x; qC.y = -qC.y; qC.z = -qC.z; qC.w = -qC.w; }
        const sn = Math.sqrt(qC.x * qC.x + qC.y * qC.y + qC.z * qC.z);
        const k = sn > 1e-6 ? (2 * Math.atan2(sn, qC.w)) / sn : 2;
        v1.set(qC.x * k * MUSCLE_SPEED, qC.y * k * MUSCLE_SPEED, qC.z * k * MUSCLE_SPEED);
        const speed = v1.length();
        const maxTurn = jointSpeedLimit();
        if (speed > maxTurn) v1.scale(maxTurn / speed, v1);
        const force = j.power * power;
        runMotor(j.motors[0], AXIS_X, v1.x, force);
        runMotor(j.motors[1], UP, v1.y, force);
        runMotor(j.motors[2], AXIS_Z, v1.z, force);
      } else {
        a.quaternion.vmult(AXIS_X, v1);    // eixo da dobradiça no mundo
        const angle = hingeAngle(j);
        let speed = (clamp(j.targetAngle, j.min, j.max) - angle) * MUSCLE_SPEED;
        let force = j.power * power;
        // Passou do limite (joelho dobrando para frente...): volta com força, mesmo mole
        if (angle > j.max || angle < j.min) {
          speed = (clamp(angle, j.min, j.max) - angle) * 25;
          force = Math.max(force, j.power * 1.5);
        }
        runMotor(j.motors[0], v1, clamp(speed, -jointSpeedLimit(), jointSpeedLimit()), force);
      }
    }

    // Equilíbrio do tronco: gira a parte de volta para "em pé", com força até "force".
    // "soft" = [a, b]: só ajuda quando a inclinação passa de "a" (força total em "b").
    // Assim, respirar, balançar e tombar com um golpe continuam livres e naturais.
    function keepUpright(torso, force, soft, supports) {
      const b = P[torso].body;
      if (soft) force *= smoothstep(soft[0], soft[1], tilt(b));
      b.quaternion.vmult(UP, v1);
      return turnTorso(torso, AXIS_X, -v1.z * 6, AXIS_Z, v1.x * 6, force, supports);
    }

    // Inclina o tronco até "target" (para onde a cabeça deve apontar), empurrando contra os apoios
    function leanTorso(torso, target, force, supports) {
      P[torso].body.quaternion.vmult(UP, v1);
      v1.cross(target, v2);
      return turnTorso(torso, AXIS_X, 6 * v2.x, AXIS_Z, 6 * v2.z, force, supports);
    }

    // O joelho (a ponta de cima da canela) está encostado no chão?
    const kneePt = new CANNON.Vec3();
    function kneeOnGround(side) {
      const shin = P['shin' + side];
      endPoint(shin, 1, kneePt);
      return kneePt.y - groundY < Math.max(shin.box[0], shin.box[2]) + 0.05;
    }

    // Esta perna está no meio de um passo (pé saindo do chão)?
    function stepping(name) {
      if (state !== STATES.RECOVERING) return false;
      const side = name.slice(-1);
      if (name.indexOf('foot') !== 0 && name.indexOf('shin') !== 0) return false;
      if (getUp.fix && getUp.fix.side === side) return true;
      return phase === STAGES.PLANT && getUp.lead === side;
    }

    // Gira o tronco ("pelvis" ou "chest") empurrando contra os apoios que estão no chão.
    // A força total (até "force") é dividida entre eles. Sem apoio no chão, não gira nada.
    function turnTorso(torso, axis1, speed1, axis2, speed2, force, supports) {
      if (force <= 0) return 0;
      // (um pé que está dando um passo não serve de apoio: girar o tronco "contra" ele jogaria
      // a perna solta para cima, como um chute)
      const on = supports.filter(function (name) { return grounded(P[name], 0.01) && !stepping(name); });
      if (!on.length) return 0;
      const share = force / supports.length; // cada apoio dá a sua parte; apoio no ar não contribui
      on.forEach(function (name) {
        const m = turners[torso][name];
        runMotor(m[0], axis1, speed1, share);
        if (axis2) runMotor(m[1], axis2, speed2, share);
      });
      return on.length;
    }

    // De quatro: deixa as costas retas (cabeça para "target", na horizontal) e o peito virado para o chão
    function flattenTorso(torso, target, force, supports) {
      const b = P[torso].body;
      b.quaternion.vmult(UP, v1);       // para onde aponta a cabeça
      b.quaternion.vmult(AXIS_Z, v2);   // para onde aponta o peito
      // giro = (cabeça → horizontal) + (peito → chão)
      const ax = 6 * (v1.y * target.z - v1.z * target.y) + 4 * v2.z;
      const az = 6 * (v1.x * target.y - v1.y * target.x) - 4 * v2.x;
      return turnTorso(torso, AXIS_X, ax, AXIS_Z, az, force, supports);
    }

    // Leva o pé até um ponto (como uma mola), puxando contra o quadril: a perna move o pé,
    // e o corpo sente a reação (nada de força vinda do nada)
    function moveFoot(foot, x, y, z, k, d) {
      const hip = P.pelvis.body;
      const fx = k * (x - foot.position.x) - d * (foot.velocity.x - hip.velocity.x);
      const fy = k * (y - foot.position.y) - d * (foot.velocity.y - hip.velocity.y);
      const fz = k * (z - foot.position.z) - d * (foot.velocity.z - hip.velocity.z);
      foot.force.x += fx; foot.force.y += fy; foot.force.z += fz;
      hip.force.x -= fx; hip.force.y -= fy; hip.force.z -= fz;
    }

    // Pé plantado: fica preso no chão; solta ao dar um passo, ao cair, ou se for arrastado com força
    function plantFoot(side) {
      const foot = P['foot' + side].body;
      const pin = footPins[side];
      if (foot.position.y - groundY > 0.08) { unplant(side); return; }
      foot.quaternion.vmult(pin.sole, v1);
      v1.vadd(foot.position, v1);
      if (!pin.on || v1.distanceTo(pin.constraint.pivotB) > 0.12) {
        pin.constraint.pivotB.copy(v1);
        pin.constraint.enable();
        pin.constraint.equationY.enabled = false; // só segura para os lados (atrito); o pé sobe livre
        pin.on = true;
      }
    }

    function unplant(side) {
      const pin = footPins[side];
      if (pin.on) {
        pin.constraint.disable();
        pin.on = false;
      }
    }

    function setState(next, reason) {
      state = next;
      stateTime = 0;
      stillTime = 0;
      airTime = 0; // (o tempo "com os pés no ar" começa do zero em cada estado)
      step = null;
      unplant('L');
      unplant('R');
      if (next === STATES.FALLEN) {
        fallReason = reason || '';
        fallKind = null;
        landed = false;
        impactChecked = false;
        attempts = 0;
      }
    }

    function setPhase(next) {
      phase = next;
      phaseTime = 0;
      getUp.fix = null; // (passinho para ajeitar o pé: começa sem nenhum)
      getUp.air = { L: 0, R: 0 };
    }

    // 5. LIMITE DE QUEDA: estabilidade, inclinação, alcance do passo, altura, pés no ar
    function shouldFall(chestTilt, offset, height) {
      const legs = legsHealth();
      const maxTilt = 0.5 + 0.3 * legs;        // ferido aguenta menos inclinação
      const maxReach = 0.35 + 0.25 * legs;     // ... e dá passos mais curtos
      if (stability <= 0) return 'lost balance';
      if (health.legL < 8 && health.legR < 8) return 'legs gave out';
      if (chestTilt > maxTilt) return 'tipped over';
      if (offset > maxReach) return 'could not step in time';
      if (height < STAND * 0.6) return 'collapsed';
      if (airTime > 0.6) return 'knocked off his feet';
      return '';
    }

    // ---------- Um passo da física ----------
    function think(dt) {
      relaxTurners(); // cada passo começa sem nenhum giro de tronco; quem precisa liga
      time += dt;
      stateTime += dt;
      phaseTime += dt;

      // Os efeitos dos golpes passam com o tempo
      Object.keys(flinch).forEach(function (k) { flinch[k] = Math.max(0, flinch[k] - dt * 1.2); });
      dizzy = Math.max(0, dizzy - dt);
      hunch = Math.max(0, hunch - dt);
      wobble = Math.max(0, wobble - dt);
      recoil.t = Math.max(0, recoil.t - dt);
      buckle.L = Math.max(0, buckle.L - dt);
      buckle.R = Math.max(0, buckle.R - dt);
      // Sara devagar quando passa um tempo sem apanhar
      if (time - lastHurt > HEAL_DELAY) {
        Object.keys(health).forEach(function (k) { health[k] = Math.min(100, health[k] + HEAL_RATE * dt); });
      }

      const pel = P.pelvis.body;
      const chest = P.chest.body;
      const fL = P.footL.body;
      const fR = P.footR.body;
      const height = pel.position.y - groundY;
      const feetX = (fL.position.x + fR.position.x) / 2;
      const feetZ = (fL.position.z + fR.position.z) / 2;
      const grounded = Math.min(fL.position.y, fR.position.y) - groundY < 0.12;
      airTime = grounded ? 0 : airTime + dt;
      const chestTilt = tilt(chest);

      // 3. EQUILÍBRIO ATIVO pelo centro de massa: para onde o corpo inteiro está indo
      updateCenterOfMass();
      const fallTime = Math.sqrt(Math.max(0.3, com.y - groundY) / 9.82);
      const captureX = com.x + com.vx * fallTime;
      const captureZ = com.z + com.vz * fallTime;
      const offX = captureX - feetX;
      const offZ = captureZ - feetZ;
      const offset = Math.hypot(offX, offZ);
      // Quão bom está o equilíbrio agora: pernas feridas, tontura e tronco ferido pioram
      const skill = (0.35 + 0.65 * legsHealth()) * (dizzy > 0 ? 0.55 : 1) * (0.75 + 0.25 * hp('torso'));

      let upright = 0;    // força do "ficar em pé" neste passo
      let aligned = false; // os motores de equilíbrio já foram usados para outra coisa?
      let musclePower = strength;
      // Caindo (e acordado): reflexo de proteção até o tronco chegar ao chão
      const awake = fallReason !== 'knocked out' && health.head >= 10;
      if (state === STATES.FALLEN && !landed && stateTime > 0.25 &&
          Math.min(P.chest.body.position.y, P.pelvis.body.position.y) - groundY < 0.3) landed = true;
      bracing = state === STATES.FALLEN && awake && !landed && stateTime < 1.5;
      updatePose();

      if (flags.noBrain) {
        // (teste) sem cérebro: só músculos
      } else if (state === STATES.STANDING) {
        strength = Math.min(1, strength + dt * 2);
        // A estabilidade volta aos poucos (mais devagar se estiver ferido)
        stability = Math.min(100, stability + dt * 25 * skill);
        const reason = shouldFall(chestTilt, offset, height);
        if (reason) {
          setState(STATES.FALLEN, reason);
        } else {
          const shaken = 1 - 0.8 * Math.min(1, wobble / 0.4); // bambeia logo depois do golpe
          upright = skill * shaken;
          // As pernas seguram o quadril na altura certa (empurrando os pés contra o chão)
          const hold = clamp(36 * M * (STAND - height) - 4.3 * M * pel.velocity.y, 0, M * 9.82 * 1.5);
          // Equilíbrio: leva o centro de massa para cima dos pés
          const bx = skill * (17 * M * (feetX - com.x) - 2.8 * M * com.vx);
          const bz = skill * (17 * M * (feetZ - com.z) - 2.8 * M * com.vz);
          pel.force.x += bx; pel.force.y += hold; pel.force.z += bz;
          // ... e a mesma força volta nos pés de apoio (o chão segura)
          const stance = step ? [step.side === 'L' ? fR : fL] : [fL, fR];
          stance.forEach(function (f) {
            f.force.x -= bx / stance.length;
            f.force.y -= hold / stance.length;
            f.force.z -= bz / stance.length;
          });
          if (!step || step.side !== 'L') plantFoot('L');
          if (!step || step.side !== 'R') plantFoot('R');

          // Saiu do apoio? Dá um passo! (ferido: demora mais para reagir e pisa mais devagar)
          if (!step && offset > 0.1 + 0.06 * (1 - legsHealth()) && grounded) {
            const left = hipsLeft();
            let side = (offX * left.x + offZ * left.z) > 0 ? 'L' : 'R';
            const other = side === 'L' ? 'R' : 'L';
            if (health['leg' + side] < 25 && health['leg' + other] > health['leg' + side]) side = other; // poupa a perna machucada
            const s = side === 'L' ? 1 : -1;
            const foot = side === 'L' ? fL : fR;
            unplant(side);
            step = {
              side: side,
              t: 0,
              fromX: foot.position.x,
              fromZ: foot.position.z,
              toX: captureX + offX * 0.25 + left.x * 0.11 * s,
              toZ: captureZ + offZ * 0.25 + left.z * 0.11 * s,
              duration: 0.32 / (0.6 + 0.4 * hp('leg' + side)),
            };
          }
        }
        if (step) {
          step.t += dt / step.duration;
          const foot = step.side === 'L' ? fL : fR;
          const t = Math.min(1, step.t);
          moveFoot(foot,
            step.fromX + (step.toX - step.fromX) * t,
            groundY + P.footL.box[1] + Math.sin(Math.PI * t) * 0.14,
            step.fromZ + (step.toZ - step.fromZ) * t,
            700, 25);
          if (step.t >= 1) step = null;
        }
      } else if (state === STATES.FALLEN || state === STATES.DOWNED) {
        // Caído: mole como um boneco de pano (os braços ainda tentam proteger no começo)
        strength = Math.max(LIMP, strength - dt * 4);
        musclePower = bracing ? Math.max(strength, 0.4) : strength;
        stillTime = pel.velocity.length() < 0.4 ? stillTime + dt : 0;
        // Batida da cabeça no chão machuca
        if (!impactChecked && P.head.body.position.y - groundY < P.head.sphere + 0.08) {
          impactChecked = true;
          const speed = P.head.body.velocity.length();
          if (speed > 2.5) { hurt('head', Math.min(15, (speed - 2.5) * 5)); lastHit = 'Head (fall)'; }
        }
        if (state === STATES.FALLEN && stateTime > restTime && stillTime > 0.8) {
          if (legsHealth() < 0.2 || health.head < 10) {
            setState(STATES.DOWNED); // pernas muito feridas ou desmaiado: não consegue levantar
            fallReason = health.head < 10 ? 'unconscious' : 'legs too hurt';
          } else {
            startGetUp(); // o jeito de levantar depende de como ele caiu
            restTime = 2.5;
          }
        } else if (state === STATES.DOWNED && legsHealth() > 0.35 && health.head > 20 && stateTime > 2) {
          setState(STATES.FALLEN);
          restTime = 0.5;
        }
      } else if (state === STATES.RECOVERING) {
        // 6. LEVANTAR DE FORMA PROCEDURAL (veja a parte 6, logo abaixo)
        // as juntas ficam firmes aos poucos (de "mole" até a força normal): na animação, em 1 segundo
        const e = smoothstep(0, 1, Math.min(1, stateTime / (getUp.strategy === 'anim' ? 1.0 : 0.6)));
        strength = LIMP + (1 - LIMP) * e;
        musclePower = strength;
        aligned = getUpStep(dt, e, chestTilt, height);
        // Demorou demais ou tentou rolar muitas vezes: desiste por um tempo e tenta de novo
        if (state === STATES.RECOVERING && (stateTime > 24 / getUp.style.tempo || attempts > 2)) {
          setState(STATES.FALLEN, 'too tired, resting');
          getUp.failures = (getUp.failures || 0) + 1; // na próxima, ele se esforça mais
          getUp.lastFailed = getUp.strategy;
          restTime = 2.5;
        }
      }

      // Equilíbrio do tronco em pé: tornozelos e quadril empurrando contra os pés de apoio
      if (flags.noHelp) upright = 0; // (teste) sem equilíbrio do tronco
      if (state === STATES.STANDING && upright > 0) {
        const feet = step ? [step.side === 'L' ? 'footR' : 'footL'] : ['footL', 'footR'];
        keepUpright('pelvis', 1.7 * M * upright, [0.06, 0.3], feet);
        keepUpright('chest', 1.15 * M * upright, [0.35, 0.7], feet);
      }

      // Músculos: força geral × ferimento e susto de cada região (o tronco afrouxa na bambeada).
      // De quatro, braços e pernas só "dão a forma": quem segura o peso são os apoios no chão.
      const torsoShake = 1 - 0.6 * Math.min(1, wobble / 0.4);
      const restingAwake = (state === STATES.FALLEN || state === STATES.DOWNED) && awake && !bracing && stateTime > 0.4;
      const proneNow = restingAwake ? clamp(-chestFacingUp() * 2, 0, 1) : 0;
      const onAllFours = state === STATES.RECOVERING && getUp.strategy !== 'anim' && (phase === STAGES.QUAD || phase === STAGES.REST || phase === STAGES.PLANT);
      joints.forEach(function (j) {
        const shake = j.region === 'torso' || j.part.kind === 'thigh' ? torsoShake : 1;
        let shape = 1;
        if (onAllFours) {
          // pernas: força para puxar os joelhos para baixo do corpo; depois só apoiam
          if (j.region === 'legL' || j.region === 'legR') shape = (j.part.side === getUp.lead && phase === STAGES.PLANT) || !getUp.kneesUnder ? 0.85 : 0.4;
          else if (j.region === 'armL' || j.region === 'armR') shape = 0.6;
        }
        let power = musclePower * regionPower(j.region) * shake * shape;
        // Deitado e acordado: os braços não ficam 100% moles (largados para cima ou esticados);
        // voltam devagar para perto do corpo. Desmaiado: fica mole de verdade.
        if (restingAwake && (j.region === 'armL' || j.region === 'armR')) {
          power = Math.max(power, (0.15 + 0.1 * proneNow) * regionPower(j.region)); // (de bruços, o braço é mais "pesado" de arrastar)
        }
        driveJoint(j, flags.noMuscles ? 0 : power);
      });
    }

    // ============================================================
    // 6. LEVANTAR DE FORMA PROCEDURAL
    // Nada de "animação gravada". A cada instante ele olha como o corpo está:
    //  - escolhe ONDE pôr mãos, joelhos e pés no chão, e calcula os ângulos
    //    de braços e pernas para chegar lá (IK = cinemática inversa);
    //  - só consegue se erguer EMPURRANDO O CHÃO com o que está encostado
    //    nele (mão no ar não ajuda), como uma pessoa de verdade;
    //  - passa para a etapa seguinte quando a anterior DEU CERTO, e volta
    //    uma etapa se escorregar;
    //  - cada tentativa tem seu jeito (ritmo, pausas, mãos mais abertas...),
    //    e os ferimentos mudam as escolhas (a perna boa vai à frente, etc.).
    // ============================================================
    const STAGES = {
      ROLL: 'turning over',
      QUAD: 'on hands and knees',
      REST: 'catching breath',
      PLANT: 'planting a foot',
      PUSH: 'pushing up',
      RISE: 'standing up',
      SIT: 'sitting up',
      ROCK: 'rocking onto his feet',
    };
    const getUp = {
      style: null,                  // o jeito desta tentativa
      forward: new CANNON.Vec3(),   // para onde ele vai ficar virado quando levantar
      left: new CANNON.Vec3(),      // a esquerda dele (no chão)
      lead: 'L',                    // perna que vai à frente
      rollSide: 1,                  // 1 = rola para a esquerda dele, -1 = para a direita
      liftTime: 0,                  // quanto tempo está se erguendo de quatro
      slump: 0,                     // quanto tempo o corpo está "despencando"
      stepFrom: { x: 0, z: 0 },     // passo em andamento (de onde → para onde)
      stepTo: { x: 0, z: 0 },
      planted: { L: null, R: null },// onde cada pé ficou apoiado
      riseFrom: 0,                  // altura do quadril quando começou a ficar de pé
      strategy: 'roll',             // de costas: 'sit' (sentar e agachar) ou 'roll' (rolar de bruços)
      lastFailed: null,             // a estratégia que falhou da última vez (para tentar outra)
      bothFeet: false,              // ficando de pé já com os dois pés no chão (vindo do agachado)
      sitFeet: null,                // onde os pés ficam apoiados ao sentar
      sitHands: null,               // onde as mãos ficam apoiadas ao sentar
      fix: null,                    // passinho para ajeitar um pé (ficou no ar ou longe do corpo)
      air: { L: 0, R: 0 },          // há quanto tempo cada pé está no ar
    };
    const WORLD_UP = new CANNON.Vec3(0, 1, 0);
    const pt = new CANNON.Vec3();
    const pt2 = new CANNON.Vec3();
    const goal = new CANNON.Vec3();
    const pole = new CANNON.Vec3();
    const dir = new CANNON.Vec3();

    // ---------- Ferramentas ----------

    // Onde está uma junta (ombro, quadril...) no mundo agora
    function jointWorld(j, out) {
      j.parent.body.quaternion.vmult(j.pivotA, out);
      return out.vadd(j.parent.body.position, out);
    }

    // Ponta de uma parte no mundo: along = +1 (ponta de cima, ex.: joelho) ou -1 (de baixo, ex.: mão, sola)
    function endPoint(part, along, out) {
      out.set(0, part.box[1] * along, 0);
      part.body.quaternion.vmult(out, out);
      return out.vadd(part.body.position, out);
    }

    // Monta um giro a partir de 3 direções (os eixos x, y, z da peça)
    function quatFromBasis(x, y, z, out) {
      const m00 = x.x, m01 = y.x, m02 = z.x, m10 = x.y, m11 = y.y, m12 = z.y, m20 = x.z, m21 = y.z, m22 = z.z;
      const tr = m00 + m11 + m22;
      let s;
      if (tr > 0) {
        s = 0.5 / Math.sqrt(tr + 1);
        out.set((m21 - m12) * s, (m02 - m20) * s, (m10 - m01) * s, 0.25 / s);
      } else if (m00 > m11 && m00 > m22) {
        s = 2 * Math.sqrt(1 + m00 - m11 - m22);
        out.set(0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s);
      } else if (m11 > m22) {
        s = 2 * Math.sqrt(1 + m11 - m00 - m22);
        out.set((m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s);
      } else {
        s = 2 * Math.sqrt(1 + m22 - m00 - m11);
        out.set((m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s);
      }
      return out.normalize();
    }

    // Aponta a coxa (ou o braço) para "towards"; o joelho (ou cotovelo) fica virado para "bendTo"
    const bx = new CANNON.Vec3(), by = new CANNON.Vec3(), bz = new CANNON.Vec3(), qWorld = new CANNON.Quaternion();
    function aimLimb(name, towards, bendTo) {
      const j = P[name].joint;
      by.set(-towards.x, -towards.y, -towards.z);   // o membro "pende" para o -y dele
      const d = bendTo.x * towards.x + bendTo.y * towards.y + bendTo.z * towards.z;
      bz.set(bendTo.x - towards.x * d, bendTo.y - towards.y * d, bendTo.z - towards.z * d);
      if (bz.length() < 1e-4) return;
      bz.normalize();
      if (P[name].kind === 'upperArm') bz.scale(-1, bz); // o cotovelo dobra para o outro lado
      by.cross(bz, bx);                               // x = y × z
      quatFromBasis(bx, by, bz, qWorld);
      j.parent.body.quaternion.conjugate(qA);
      qA.mult(qWorld, j.target);                      // em relação ao "pai"
    }

    // IK de 2 ossos: leva a ponta do membro (mão ou tornozelo) até "target"
    const toTarget = new CANNON.Vec3(), side2 = new CANNON.Vec3(), middle = new CANNON.Vec3();
    function reach(name, target, bendTo) {
      const j = P[name].joint;
      const lower = P[j.lowerName].joint;
      const a = j.length;
      const b = lower.length;
      jointWorld(j, pt2);
      target.vsub(pt2, toTarget);
      let d = toTarget.length();
      if (d < 1e-4) return;
      toTarget.scale(1 / d, toTarget);
      d = clamp(d, Math.abs(a - b) + 0.02, a + b - 0.005);
      const cosA = clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1);
      const sinA = Math.sqrt(1 - cosA * cosA);
      const dd = bendTo.dot(toTarget);
      side2.set(bendTo.x - toTarget.x * dd, bendTo.y - toTarget.y * dd, bendTo.z - toTarget.z * dd);
      if (side2.length() < 1e-4) return;
      side2.normalize();
      middle.set(toTarget.x * cosA + side2.x * sinA, toTarget.y * cosA + side2.y * sinA, toTarget.z * cosA + side2.z * sinA);
      aimLimb(name, middle, bendTo);
      const bend = Math.PI - Math.acos(clamp((a * a + b * b - d * d) / (2 * a * b), -1, 1));
      lower.targetAngle = P[name].kind === 'upperArm' ? -bend : bend;
    }

    // Pé reto no chão (sola paralela ao chão), seja qual for a posição da perna
    function flatFoot(side) {
      const shin = P['shin' + side].body;
      shin.quaternion.vmult(UP, pt);
      shin.quaternion.vmult(AXIS_Z, pt2);
      P['foot' + side].joint.targetAngle = clamp(Math.atan2(pt2.y, pt.y), -0.7, 0.7);
    }

    // Ergue "b" até a altura "height" EMPURRANDO O CHÃO com as partes "supports".
    // Só funciona com o que está encostado no chão; a força volta nessas partes (o chão segura).
    function pushUp(b, height, share, supports, power) {
      const on = supports.filter(function (s) { return grounded(s, 0.01); }); // só o que está mesmo no chão
      const n = on.length;
      if (!n) return 0;
      const W = M * 9.82;
      // (a força só completa o que os músculos já fazem; nunca passa de uma parte do peso)
      const F = clamp(share * W + M * (18 * (groundY + height - b.position.y) - 6 * b.velocity.y), 0, (share + 0.3) * W * power);
      b.force.y += F;
      on.forEach(function (s) { s.body.force.y -= F / n; });
      return F;
    }

    // Mantém o centro de massa em cima dos pés/joelhos de apoio (empurrando contra eles)
    function balanceOver(supports, power) {
      const on = supports.filter(function (s) { return grounded(s, 0.01); });
      const n = on.length;
      let sx = 0, sz = 0;
      on.forEach(function (s) { sx += s.body.position.x; sz += s.body.position.z; });
      if (!n) return;
      updateCenterOfMass();
      const fx = power * (12 * M * (sx / n - com.x) - 2.5 * M * com.vx);
      const fz = power * (12 * M * (sz / n - com.z) - 2.5 * M * com.vz);
      P.pelvis.body.force.x += fx;
      P.pelvis.body.force.z += fz;
      on.forEach(function (s) { s.body.force.x -= fx / n; s.body.force.z -= fz / n; });
    }

    // Segura um "canto" do tronco (um ombro ou um lado do quadril) na altura "height",
    // empurrando o chão com o apoio daquele lado (mão, joelho ou pé). Se o corpo tomba para
    // um lado, aquele lado empurra mais: é assim que se equilibra de quatro, sem ajuda invisível.
    const corner = new CANNON.Vec3(), cornerVel = new CANNON.Vec3(), up1 = new CANNON.Vec3();
    const leanGoal = new CANNON.Vec3(); // (para onde ele quer inclinar o tronco)
    function holdCorner(torso, localX, localY, height, supports, share, power) {
      let support = null;
      for (let i = 0; i < supports.length; i++) if (grounded(supports[i], 0.01)) { support = supports[i]; break; }
      if (!support) return 0;
      const b = P[torso].body;
      corner.set(localX, localY, 0);
      b.quaternion.vmult(corner, corner);          // ponto do canto, relativo ao centro da peça
      b.angularVelocity.cross(corner, cornerVel);  // velocidade desse ponto
      const vy = b.velocity.y + cornerVel.y;
      const W = M * 9.82;
      const F = clamp(share * W + M * (14 * (groundY + height - (b.position.y + corner.y)) - 5 * vy), 0, (share + 0.12) * W * power);
      up1.set(0, F, 0);
      b.applyForce(up1, corner);                   // empurra o canto para cima...
      support.body.force.y -= F;                   // ...e o apoio contra o chão
      return F;
    }

    // De quatro: as mãos seguram os ombros e os joelhos (ou pés) seguram os lados do quadril
    function holdQuadCorners(chestGoal, pelvisGoal, armPower, legPower, hands, knees, kneesOnly) {
      const L = body.L;
      const shoulderY = L.shoulderY - P.chest.center[1];
      const hipY = L.hip - P.pelvis.center[1];
      // (a altura-meta é a do centro do peito/quadril; o canto fica um pouco acima ou abaixo)
      hands.forEach(function (side) {
        const s = side === 'L' ? 1 : -1;
        holdCorner('chest', s * L.shoulderX, shoulderY, chestGoal + shoulderY * 0, [P['forearm' + side]], 0.25, armPower);
      });
      knees.forEach(function (side) {
        const s = side === 'L' ? 1 : -1;
        holdCorner('pelvis', s * L.hipX, hipY, pelvisGoal, kneesOnly ? [P['shin' + side]] : [P['shin' + side], P['foot' + side]], 0.2, legPower);
      });
    }

    // Direção horizontal "da esquerda dele" (pelo quadril) e "para onde aponta a cabeça" (do quadril ao peito)
    function lyingLeft(out) {
      P.pelvis.body.quaternion.vmult(AXIS_X, out);
      out.y = 0;
      if (out.length() < 1e-4) out.set(1, 0, 0);
      return out.normalize(), out;
    }
    function lyingForward(out) {
      P.chest.body.position.vsub(P.pelvis.body.position, out);
      out.y = 0;
      if (out.length() < 0.05) P.chest.body.quaternion.vmult(AXIS_Z, out), out.y = 0;
      if (out.length() < 1e-4) out.set(0, 0, 1);
      return out.normalize(), out;
    }

    // O ponto mais baixo de uma caixa (para saber se a sola do pé está mesmo no chão)
    function lowestPoint(part) {
      const q = part.body.quaternion, h = part.box;
      // quanto cada eixo da caixa aponta para cima/baixo (linha "y" da rotação)
      const ax = 2 * (q.x * q.y + q.w * q.z), ay = 1 - 2 * (q.x * q.x + q.z * q.z), az = 2 * (q.y * q.z - q.w * q.x);
      return part.body.position.y - Math.abs(ax) * h[0] - Math.abs(ay) * h[1] - Math.abs(az) * h[2];
    }

    // Está apoiado no chão? (contato da física, ou a ponta da peça a menos de 3 cm do chão)
    const gp = new CANNON.Vec3();
    function grounded(part, tolerance) {
      if (part.touching) return true;
      // Encostou há um instante e continua pertinho? Ainda conta (um quique de 1 mm não solta a mão)
      const tol = (tolerance === undefined ? 0.03 : tolerance) + (time - (part.lastTouch || -9) < 0.15 ? 0.03 : 0);
      if (part.sphere) return part.body.position.y - groundY < part.sphere + tol;
      if (part.kind === 'foot') return lowestPoint(part) - groundY < tol; // pé: a sola (o ponto mais baixo) encosta?
      const thick = Math.max(part.box[0], part.box[2]) + tol;
      endPoint(part, 1, gp);
      if (gp.y - groundY < thick) return true;
      endPoint(part, -1, gp);
      return gp.y - groundY < thick;
    }

    function touchingCount(list) {
      let n = 0;
      list.forEach(function (p) { if (grounded(p)) n++; });
      return n;
    }

    // Quais partes estão encostadas no chão (vem da física, a cada passo)
    function scanContacts() {
      parts.forEach(function (p) { p.touching = false; });
      const list = world.contacts;
      for (let i = 0; i < list.length; i++) {
        const c = list[i];
        if (c.bi === ground && c.bj.part) c.bj.part.touching = true;
        else if (c.bj === ground && c.bi.part) c.bi.part.touching = true;
      }
      parts.forEach(function (p) { if (p.touching) p.lastTouch = time; }); // lembra o último toque
    }

    // O "ajudante" endireita o tronco (força até fp no quadril e fc no peito).
    // "slack" = quanto ele pode se inclinar de propósito (radianos) sem o ajudante agir:
    // o ajudante só corrige o que passar disso (assim ele não briga com os músculos).
    // "target" (opcional) = a inclinação que ele quer (para onde a cabeça aponta); sem ela, em pé reto.
    function spotUpright(fp, fc, slack, target) {
      spotOne(spotPelvis, P.pelvis.body, fp, slack || 0, target || UP);
      spotOne(spotChest, P.chest.body, fc, slack || 0, target || UP);
    }
    function spotOne(motors, b, force, slack, target) {
      b.quaternion.vmult(UP, pt);
      const angle = Math.acos(clamp(pt.dot(target), -1, 1));
      if (angle <= slack) return;                   // inclinado como ele quer: o ajudante fica parado
      const k = slack > 0 ? (angle - slack) / angle : 1;
      pt.cross(target, pt2);
      runMotor(motors[0], AXIS_X, pt2.x * 4 * k, force);
      runMotor(motors[1], AXIS_Z, pt2.z * 4 * k, force);
    }

    // Quanto o tronco está inclinado para "dir" (radianos): >0 = para frente, <0 = para trás
    function leanOf(torso, dir) {
      P[torso].body.quaternion.vmult(UP, pt2);
      return Math.atan2(pt2.x * dir.x + pt2.z * dir.z, pt2.y);
    }

    // Quanto o quadril está "de lado": >0 = lado esquerdo dele para cima, <0 = direito para cima
    function sideways() {
      P.pelvis.body.quaternion.vmult(AXIS_X, pt2);
      return pt2.y;
    }

    // ---------- Começar a levantar ----------
    function startGetUp() {
      setState(STATES.RECOVERING);
      const hurtness = 1 - averageHealth();
      // O jeito desta tentativa: ritmo, pausas, abertura das mãos, tamanho do passo...
      getUp.style = {
        tempo: (0.85 + Math.random() * 0.35) * (0.55 + 0.45 * averageHealth()) * (0.8 + 0.2 * body.profile.fitness),
        pause: Math.random() < 0.35 + hurtness ? 0.2 + Math.random() * 0.8 + hurtness * 2 : 0,
        spread: 0.9 + Math.random() * 0.35,
        handAhead: 0.03 + Math.random() * 0.1,
        stepLen: 0.28 + Math.random() * 0.14,
      };
      getUp.planted.L = getUp.planted.R = null;
      getUp.bothFeet = false;
      // Primeiro jeito: a animação de levantar com equilíbrio (parte 7). Se ela falhar duas vezes
      // seguidas, ele tenta uma vez do jeito "procedural" (cada etapa calculada na hora).
      if ((getUp.animFails || 0) < 2) { startAnim(); return; }
      getUp.animFails = 0;
      if (chestFacingUp() > 0.2) {
        // De costas: duas estratégias.
        //  - SENTAR e agachar: precisa de tronco, pernas e braços em bom estado.
        //  - ROLAR de bruços: funciona mesmo ferido (mas é mais longo).
        // Se uma falhou da última vez, ele tenta a outra; às vezes rola só por variar.
        const canSit = health.torso > 40 && legsHealth() > 0.55 && (health.armL + health.armR) / 2 > 30;
        let strategy = canSit ? 'sit' : 'roll';
        if (canSit && getUp.lastFailed === 'sit') strategy = 'roll';
        else if (canSit && getUp.lastFailed !== 'roll' && Math.random() < 0.15) strategy = 'roll';
        if (strategy === 'sit') { startSit(); return; }
        startRoll();
      } else {
        enterQuad();
      }
    }

    // De costas → de bruços. O braço que cruza por cima é o mais saudável;
    // se os dois estão bem, rola para o lado que o corpo já está tombando.
    function startRoll() {
      getUp.strategy = 'roll';
      {
        let side;
        if (health.armR > health.armL + 15) side = 1;
        else if (health.armL > health.armR + 15) side = -1;
        else {
          P.pelvis.body.quaternion.vmult(AXIS_X, pt);
          side = Math.abs(pt.y) > 0.15 ? (pt.y < 0 ? 1 : -1) : (Math.random() < 0.5 ? 1 : -1);
        }
        getUp.rollSide = side;
        setPhase(STAGES.ROLL);
      }
    }

    // De costas → sentado: os pés ficam perto do quadril (joelhos para cima) e as mãos ao lado do quadril
    function startSit() {
      getUp.strategy = 'sit';
      lyingForward(pt);                          // direção da cabeça
      getUp.forward.set(-pt.x, 0, -pt.z);        // ele vai ficar virado para o lado dos pés
      lyingLeft(getUp.left);
      const F = getUp.forward;
      const Lf = getUp.left;
      const legLen = P.thighL.joint.length + P.shinL.joint.length;
      getUp.sitFeet = {};
      getUp.sitHands = {};
      [1, -1].forEach(function (s) {
        const side = s > 0 ? 'L' : 'R';
        jointWorld(P['thigh' + side].joint, pt);
        getUp.sitFeet[side] = {
          x: pt.x + F.x * legLen * (0.36 + Math.random() * 0.08) + Lf.x * s * body.L.hipX * 1.4,
          z: pt.z + F.z * legLen * (0.36 + Math.random() * 0.08) + Lf.z * s * body.L.hipX * 1.4,
        };
        const pel = P.pelvis.body.position;
        const out = 0.26 * body.L.w * getUp.style.spread;
        getUp.sitHands[side] = { x: pel.x + Lf.x * s * out - F.x * 0.08, z: pel.z + Lf.z * s * out - F.z * 0.08 };
      });
      setPhase(STAGES.SIT);
    }

    // Agachado → de pé (os dois pés já estão no chão)
    function riseFromSquat(height) {
      getUp.lead = 'L';
      getUp.bothFeet = true;
      endPoint(P.footL, -1, pt);
      getUp.planted.L = { x: pt.x, z: pt.z };
      endPoint(P.footR, -1, pt);
      getUp.stepFrom = { x: pt.x, z: pt.z };
      getUp.stepTo = { x: pt.x, z: pt.z };
      getUp.riseFrom = height;
      getUp.riseGoal = height;
      setPhase(STAGES.RISE);
    }

    function enterQuad(afterRoll) {
      getUp.settle = afterRoll ? 0.7 : 0; // depois de rolar: um instante para se ajeitar (descruzar as pernas)
      lyingForward(getUp.forward);
      lyingLeft(getUp.left);
      getUp.liftTime = 0;
      getUp.slump = 0;
      getUp.steady = 0;
      getUp.kneesUnder = false;
      getUp.curl = false;
      getUp.pikeTime = 0;
      getUp.kneesTucked = false;
      setPhase(STAGES.QUAD);
    }

    // Escolhe a perna da frente e para onde o pé vai
    function startPlant() {
      const F = getUp.forward;
      const dl = health.legL - health.legR;
      let lead;
      if (Math.abs(dl) > 15) {
        lead = dl > 0 ? 'L' : 'R';             // a perna mais saudável vai à frente
      } else {
        endPoint(P.shinL, 1, pt);
        endPoint(P.shinR, 1, pt2);
        const aheadL = pt.x * F.x + pt.z * F.z;
        const aheadR = pt2.x * F.x + pt2.z * F.z;
        lead = Math.abs(aheadL - aheadR) > 0.04 ? (aheadL > aheadR ? 'L' : 'R') : (Math.random() < 0.5 ? 'L' : 'R');
      }
      getUp.lead = lead;
      const s = lead === 'L' ? 1 : -1;
      const legLen = P['thigh' + lead].joint.length + P['shin' + lead].joint.length;
      jointWorld(P['thigh' + lead].joint, pt);   // quadril
      endPoint(P['foot' + lead], -1, pt2);       // sola agora
      getUp.stepFrom = { x: pt2.x, z: pt2.z };
      getUp.stepTo = {
        x: pt.x + F.x * getUp.style.stepLen * legLen + getUp.left.x * s * body.L.hipX * 0.4,
        z: pt.z + F.z * getUp.style.stepLen * legLen + getUp.left.z * s * body.L.hipX * 0.4,
      };
      setPhase(STAGES.PLANT);
    }

    // Mãos no chão embaixo dos ombros (um pouco à frente e abertas, do jeito desta tentativa)
    // "push" = quanto o peito ainda precisa subir: os braços miram como se o ombro já estivesse lá
    // em cima, então o cotovelo estica e a mão EMPURRA o chão (sem isso, com o peito no chão,
    // o braço ficaria todo dobrado e nunca empurraria)
    function handsDown(push) {
      const F = getUp.forward;
      const Lf = getUp.left;
      const st = getUp.style;
      [1, -1].forEach(function (s) {
        const side = s > 0 ? 'L' : 'R';
        jointWorld(P['upperArm' + side].joint, pt);
        goal.set(pt.x + F.x * st.handAhead + Lf.x * s * 0.05 * st.spread, groundY + 0.03 - (push || 0), pt.z + F.z * st.handAhead + Lf.z * s * 0.05 * st.spread);
        pole.set(-F.x + Lf.x * s * 0.4, 0, -F.z + Lf.z * s * 0.4); // cotovelo para trás e um pouco para fora
        pole.normalize();
        reach('upperArm' + side, goal, pole);
      });
    }

    // Uma perna ajoelhada: coxa para baixo, canela deitada para trás, ponta do pé no chão
    function kneelLeg(side, lean) {
      const F = getUp.forward;
      const out = (side === 'L' ? 1 : -1) * 0.18;
      dir.set(F.x * lean + getUp.left.x * out, -1, F.z * lean + getUp.left.z * out);
      dir.normalize();
      aimLimb('thigh' + side, dir, F);
      setTarget('shin' + side, 1.95); // canela inclinada: o joelho toca o chão e os dedos ficam dobrados atrás
      setTarget('foot' + side, -0.1);
    }

    // Uma perna com o pé apoiado em "x, z" (o joelho aponta para frente)
    function footAt(side, x, z, lift) {
      const F = getUp.forward;
      goal.set(x, groundY + body.L.ankle + (lift || 0), z);
      pole.set(F.x, 0.5, F.z);
      pole.normalize();
      reach('thigh' + side, goal, pole);
      flatFoot(side);
    }

    // Ajeitar os pés ao ficar de pé: se um pé ficou no ar, ou longe do corpo quando ele já está
    // quase de pé, ele dá um passinho e põe esse pé embaixo do corpo (como uma pessoa faz)
    function fixStance(dt, tempo, height, pel) {
      if (!getUp.fix) {
        updateCenterOfMass();
        const legLen = P.thighL.joint.length + P.shinL.joint.length;
        ['L', 'R'].forEach(function (side) {
          if (getUp.fix) return;
          const foot = P['foot' + side];
          const other = P['foot' + (side === 'L' ? 'R' : 'L')];
          getUp.air[side] = grounded(foot, 0.01) ? 0 : getUp.air[side] + dt;
          const far = height > 0.75 * STAND &&
            Math.hypot(foot.body.position.x - com.x, foot.body.position.z - com.z) > 0.4 * legLen;
          // a perna não alcança mais o lugar onde o pé deveria estar (o corpo se afastou dele)
          const spot = side === getUp.lead || getUp.strategy === 'anim' ? getUp.planted[side] : getUp.stepTo;
          jointWorld(P['thigh' + side].joint, pt);
          const outOfReach = spot && Math.hypot(spot.x - pt.x, groundY + body.L.ankle - pt.y, spot.z - pt.z) > 0.97 * legLen;
          if ((getUp.air[side] > 0.3 || far || outOfReach) && grounded(other, 0.01)) {
            const s = side === 'L' ? 1 : -1;
            getUp.fix = {
              side: side, t: 0,
              fromX: foot.body.position.x, fromZ: foot.body.position.z,
              toX: com.x + getUp.left.x * s * body.L.hipX * 1.2,
              toZ: com.z + getUp.left.z * s * body.L.hipX * 1.2,
            };
          }
        });
      }
      const fx = getUp.fix;
      if (!fx) return;
      fx.t = Math.min(1, fx.t + dt * tempo / 0.45);
      footAt(fx.side, fx.fromX + (fx.toX - fx.fromX) * fx.t, fx.fromZ + (fx.toZ - fx.fromZ) * fx.t,
        Math.sin(Math.PI * fx.t) * 0.08 * body.L.sy);
      if (fx.t >= 1) { // o pé chegou: passa a ser o novo apoio daquele lado
        if (fx.side === getUp.lead || getUp.strategy === 'anim') getUp.planted[fx.side] = { x: fx.toX, z: fx.toZ };
        else { getUp.stepFrom = { x: fx.toX, z: fx.toZ }; getUp.stepTo = { x: fx.toX, z: fx.toZ }; }
        getUp.fix = null;
        getUp.air = { L: 0, R: 0 };
      }
    }

    // ============================================================
    // 7. LEVANTAR COM ANIMAÇÃO (poses-chave) + EQUILÍBRIO
    // A técnica usada em jogos: da física pura (mole) para uma animação de levantar, sem "pulo":
    //  1) Identifica o lado em que caiu (de bruços ou de costas) e escolhe a animação certa.
    //  2) Alinha a raiz (o quadril): a animação é virada para a direção em que o corpo está deitado
    //     e começa da altura e da inclinação em que o quadril está agora.
    //  3) Mistura (blend) a pose atual com a animação aos poucos, enquanto as juntas ficam mais firmes.
    //  4) Forças de ajuda (Pelvis Upright) seguram o quadril e o peito na inclinação da animação.
    //     A altura vem das pernas e dos braços empurrando o chão, e o equilíbrio mantém o peso em
    //     cima dos apoios. A física continua valendo: se o corpo não acompanha, a animação espera.
    // Para não ficar sempre igual: ritmo, perna da frente, pausa e pequenos ângulos variam a cada vez.
    // ============================================================
    let SPOT_ANIM = 4;   // força da ajuda do quadril (× massa); o peito recebe 80% disso
    const HALF_PI = Math.PI / 2;

    // As animações. Cada pose-chave diz, para o fim daquele trecho:
    //  t: quando (segundos, no ritmo normal) · stage: o nome da etapa (aparece no painel)
    //  pitch: inclinação do quadril para frente (0 = em pé, +1.57 = de bruços, -1.57 = de costas)
    //  h: altura do quadril · ch: altura do peito (empurrando com as mãos) · share: parte do peso nas pernas
    //  spine, chest, head: curvatura · arm: [para frente(-)/trás(+), abertura, cotovelo]
    //  lead/trail: perna da frente/de trás: [coxa para frente(-)/trás(+), abertura, joelho, pé]
    //  hands: mãos no chão embaixo dos ombros · plant: pé(s) presos onde estão · step: a perna de trás dá o passo
    function buildClip(kind) {
      const thighLen = P.thighL.joint.length;
      const armLen = P.upperArmL.joint.length + P.forearmL.joint.length;
      const kneelH = thighLen + 0.07;
      const squatH = 0.42 * body.L.sy;
      const H = HALF_PI;
      if (kind === 'front') {
        const quad = { stage: STAGES.QUAD, pitch: H, h: kneelH, ch: armLen * 0.9, share: 0.45, spine: 0, chest: 0, head: -0.5,
          arm: [-H, 0.12, -0.1], lead: [-H, 0.12, 1.75, 0.3], trail: [-H, 0.12, 1.75, 0.3], hands: true };
        return [
          // de bruços: as mãos vão para perto dos ombros (cotovelos para cima, prontos para empurrar)
          { t: 0.6, stage: STAGES.QUAD, pitch: H, h: 0.12, spine: 0, chest: 0, head: -0.3,
            arm: [0.3, 0.45, -2.0], lead: [0, 0.06, 0.15, 0.5], trail: [0, 0.06, 0.15, 0.5] },
          Object.assign({ t: 1.5 }, quad),                       // empurra o chão: fica de quatro
          Object.assign({ t: 1.8, pause: true }, quad),          // (às vezes respira um pouco aqui)
          // leva o pé da frente para baixo do peito
          { t: 2.5, stage: STAGES.PLANT, pitch: 1.25, h: kneelH, ch: armLen * 0.85, share: 0.5, spine: 0.15, chest: 0.1, head: -0.4,
            arm: [-1.5, 0.1, -0.1], lead: [-2.0, 0.05, 1.0, 0], trail: [-1.25, 0.12, 1.7, 0.3], hands: true },
          // endireita o tronco: fica ajoelhado num joelho, com o outro pé no chão
          { t: 3.4, stage: STAGES.PUSH, pitch: 0.15, h: kneelH, share: 0.85, spine: 0.05, chest: 0, head: 0,
            arm: [-0.3, 0.15, -0.5], lead: [-1.6, 0.05, 1.5, 0], trail: [-0.15, 0.1, 1.6, 0.3], plant: 'lead' },
          // fica de pé: a perna de trás vem para o lado da perna da frente
          { t: 4.4, stage: STAGES.RISE, pitch: 0.1, h: 0.8 * STAND, share: 0.85, spine: 0.05, chest: 0, head: 0,
            arm: [-0.2, 0.12, -0.4], lead: [-0.8, 0.03, 0.9, 0], trail: [-0.5, 0.05, 1.2, -0.2], plant: 'lead', step: true },
          { t: 5.2, stage: STAGES.RISE, pitch: 0, h: STAND, share: 0.85, spine: 0, chest: 0, head: 0,
            arm: [-0.06, 0.07, -0.25], lead: [-0.03, 0.02, 0.06, -0.03], trail: [-0.03, 0.02, 0.06, -0.03], plant: 'both' },
        ];
      }
      const squatLegs = [-1.95, 0.08, 1.85, 0];
      return [
        // de costas: dobra os joelhos (pés perto do quadril) e põe as mãos ao lado do quadril
        { t: 0.6, stage: STAGES.SIT, pitch: -H, h: 0.11, spine: 0.1, chest: 0.1, head: 0.4,
          arm: [0, 0.3, -0.3], lead: [-0.83, 0.08, 2.3, 0], trail: [-0.83, 0.08, 2.3, 0], tuckFeet: true },
        // senta: as mãos empurram o chão atrás do quadril
        { t: 1.7, stage: STAGES.SIT, pitch: -0.55, h: 0.12, ch: 0.42 * body.L.sy, spine: 0.35, chest: 0.25, head: 0.2,
          arm: [0.5, 0.35, -0.1], lead: [-1.65, 0.08, 2.3, 0], trail: [-1.65, 0.08, 2.3, 0], plant: 'both' },
        // joga o peso para frente, por cima dos pés (os braços vão para frente como contrapeso)
        { t: 2.6, stage: STAGES.ROCK, pitch: 0.6, h: 0.3, share: 0.7, spine: 0.3, chest: 0.2, head: 0,
          arm: [-1.3, 0.15, -0.2], lead: squatLegs, trail: squatLegs, plant: 'both' },
        { t: 3.1, stage: STAGES.ROCK, pitch: 0.5, h: squatH, share: 0.85, spine: 0.25, chest: 0.15, head: 0,
          arm: [-1.2, 0.15, -0.2], lead: squatLegs, trail: squatLegs, plant: 'both' },
        // estica as pernas e endireita o tronco junto
        { t: 4.1, stage: STAGES.RISE, pitch: 0.15, h: 0.8 * STAND, share: 0.85, spine: 0.1, chest: 0.05, head: 0,
          arm: [-0.6, 0.12, -0.3], lead: [-0.7, 0.03, 0.9, 0], trail: [-0.7, 0.03, 0.9, 0], plant: 'both' },
        { t: 4.9, stage: STAGES.RISE, pitch: 0, h: STAND, share: 0.85, spine: 0, chest: 0, head: 0,
          arm: [-0.06, 0.07, -0.25], lead: [-0.03, 0.02, 0.06, -0.03], trail: [-0.03, 0.02, 0.06, -0.03], plant: 'both' },
      ];
    }

    // Começa a animação de levantar
    function startAnim() {
      // 1) Qual lado está para cima? (de lado: o que estiver mais virado para baixo vira "de bruços")
      const kind = chestFacingUp() > 0.2 ? 'back' : 'front';
      getUp.strategy = 'anim';
      // 2) Alinha a raiz: de bruços, a animação olha para onde está a cabeça; de costas, para os pés
      lyingForward(pt);
      if (kind === 'back') pt.scale(-1, pt);
      getUp.forward.copy(pt);
      lyingLeft(getUp.left);
      // a perna mais saudável vai na frente (se estão iguais, tanto faz)
      getUp.lead = health.legL > health.legR + 10 ? 'L' : health.legR > health.legL + 10 ? 'R' : (Math.random() < 0.5 ? 'L' : 'R');
      const keys = buildClip(kind);
      // tempos: no ritmo desta tentativa, com uma pausa (às vezes) de quatro
      let extra = 0;
      keys.forEach(function (k) { if (k.pause) extra += getUp.style.pause; k.at = k.t + extra; });
      // um pouco diferente a cada vez
      const v = function (a) { return (Math.random() * 2 - 1) * a; };
      getUp.clip = {
        kind: kind, keys: keys, t: 0, stall: 0, done: 0,
        blend: 0.5 + Math.random() * 0.2,
        vary: { arm: v(0.12), armOut: v(0.08), elbow: v(0.15), leg: v(0.1), spine: v(0.08), head: v(0.15) },
        rootPitch: leanOf('pelvis', getUp.forward), rootH: P.pelvis.body.position.y - groundY,
        cap: {}, seg: -1,
      };
      // guarda a pose de agora (física pura): a animação começa dela
      joints.forEach(function (j) {
        const c = getUp.clip.cap[j.part.name] = {};
        if (j.type === 'hinge') c.angle = hingeAngle(j);
        else {
          j.parent.body.quaternion.conjugate(qA);
          c.q = new CANNON.Quaternion();
          qA.mult(j.part.body.quaternion, c.q);
        }
      });
      getUp.planted.L = getUp.planted.R = null;
      getUp.bothFeet = false;
      setPhase(keys[0].stage);
    }

    // Junta: mistura a pose guardada (física) com a pose da animação (w: 0 → 1)
    const animQ = new CANNON.Quaternion();
    function blendJoint(name, x, y, z, w) {
      const j = P[name].joint;
      const c = getUp.clip.cap[name];
      if (j.type === 'hinge') { j.targetAngle = c.angle + (x - c.angle) * w; return; }
      animQ.setFromEuler(x, y || 0, z || 0, 'YXZ');
      if (w >= 1) j.target.copy(animQ);
      else c.q.slerp(animQ, w, j.target);
    }

    // "Pelvis Upright": gira a peça (presa ao chão, que não se mexe) até a inclinação "pitch" para
    // frente (na direção F), sem tombar para os lados
    const poseUp = new CANNON.Vec3(), poseFront = new CANNON.Vec3(), poseA = new CANNON.Vec3(), poseB = new CANNON.Vec3(), poseW = new CANNON.Vec3();
    function holdPose(motors, b, pitch, F, force) {
      if (force <= 0) return;
      const sn = Math.sin(pitch), cs = Math.cos(pitch);
      poseUp.set(F.x * sn, cs, F.z * sn);        // para onde a "cabeça" da peça deve apontar
      poseFront.set(F.x * cs, -sn, F.z * cs);    // para onde a "barriga" deve apontar
      b.quaternion.vmult(UP, poseA);
      b.quaternion.vmult(AXIS_Z, poseB);
      poseA.cross(poseUp, poseW);
      poseB.cross(poseFront, poseA);
      poseW.vadd(poseA, poseW);
      runMotor(motors[0], AXIS_X, 5 * poseW.x, force);
      runMotor(motors[1], AXIS_Z, 5 * poseW.z, force);
    }

    function animStep(dt, e, chestTilt, height) {
      const clip = getUp.clip;
      const keys = clip.keys;
      const st = getUp.style;
      const F = getUp.forward;
      const pel = P.pelvis.body;
      const lead = getUp.lead, trail = lead === 'L' ? 'R' : 'L';
      const tryHarder = Math.min(1.8, 1 + 0.3 * (getUp.failures || 0));
      const armPower = tryHarder * e * (regionPower('armL') + regionPower('armR')) / 2;
      const legPower = tryHarder * e * (regionPower('legL') + regionPower('legR')) / 2;
      const effort = Math.min(3, 1 + 0.6 * (getUp.failures || 0));

      // em que trecho da animação estamos (entre a pose i-1 e a pose i)?
      let i = 0;
      while (i < keys.length - 1 && clip.t >= keys[i].at) i++;
      const k1 = keys[i];
      const k0 = i > 0 ? keys[i - 1] : null;
      const t0 = k0 ? k0.at : 0;
      const u = smoothstep(0, 1, clamp((clip.t - t0) / Math.max(0.05, k1.at - t0), 0, 1));
      const w = smoothstep(0, 1, clip.t / clip.blend); // mistura: pose da física → pose da animação
      if (i !== clip.seg) { // começou um trecho novo
        clip.seg = i;
        if (k1.stage !== phase) setPhase(k1.stage);
        // depois de encolher as pernas, os pés ficam presos onde foram colocados
        if (k1.plant && clip.tuck && k0 && k0.tuckFeet) ['L', 'R'].forEach(function (side) {
          getUp.planted[side] = { x: clip.tuck[side].x, z: clip.tuck[side].z };
        });
        // prende o(s) pé(s) onde estão (se já estiverem no chão)
        if (k1.plant) ['L', 'R'].forEach(function (side) {
          if ((k1.plant === 'both' || side === lead) && !getUp.planted[side] && grounded(P['foot' + side], 0.02)) {
            endPoint(P['foot' + side], -1, pt);
            getUp.planted[side] = { x: pt.x, z: pt.z };
          }
        });
        if (k1.tuckFeet) { // os pés deslizam até perto do quadril (joelhos para cima)
          const legLen = P.thighL.joint.length + P.shinL.joint.length;
          clip.tuck = {};
          [1, -1].forEach(function (s) {
            const side = s > 0 ? 'L' : 'R';
            jointWorld(P['thigh' + side].joint, pt);
            endPoint(P['foot' + side], -1, pt2);
            const near = 0.36 + Math.random() * 0.08;
            clip.tuck[side] = {
              fromX: pt2.x, fromZ: pt2.z,
              x: pt.x + F.x * legLen * near + getUp.left.x * s * body.L.hipX * 1.4,
              z: pt.z + F.z * legLen * near + getUp.left.z * s * body.L.hipX * 1.4,
            };
          });
        }
        if (k1.step) { // a perna de trás vai para o lado da da frente
          endPoint(P['foot' + trail], -1, pt);
          clip.stepFrom = { x: pt.x, z: pt.z };
          const pl = getUp.planted[lead] || clip.stepFrom;
          const ls = lead === 'L' ? 1 : -1;
          clip.stepTo = { x: pl.x - getUp.left.x * ls * body.L.hipX * 2, z: pl.z - getUp.left.z * ls * body.L.hipX * 2 };
          clip.stepStart = clip.t;
        }
      }
      const val = function (f, j) { // valor interpolado de um campo da pose
        let b = k1[f], a = k0 ? k0[f] : null;
        if (j !== undefined) { b = b ? b[j] : null; a = a ? a[j] : null; }
        if (b === undefined || b === null) return null;
        return a === undefined || a === null ? b : a + (b - a) * u;
      };
      const vr = clip.vary;

      // ---- juntas: pose da animação (misturada com a pose de quando ele estava caído) ----
      blendJoint('spine', val('spine') + vr.spine, 0, 0, w);
      blendJoint('chest', val('chest'), 0, 0, w);
      blendJoint('head', val('head') + vr.head, 0, 0, w);
      [1, -1].forEach(function (s) {
        const side = s > 0 ? 'L' : 'R';
        blendJoint('upperArm' + side, val('arm', 0) + vr.arm, 0, (val('arm', 1) + vr.armOut) * s, w);
        blendJoint('forearm' + side, Math.min(0, val('arm', 2) + vr.elbow), 0, 0, w);
        const leg = side === lead ? 'lead' : 'trail';
        blendJoint('thigh' + side, val(leg, 0) + vr.leg, 0, val(leg, 1) * s, w);
        blendJoint('shin' + side, Math.max(0, val(leg, 2) + vr.leg), 0, 0, w);
        blendJoint('foot' + side, val(leg, 3), 0, 0, w);
      });
      // ---- mãos e pés que estão apoiados no chão (IK: ficam no lugar certo enquanto o corpo se move) ----
      const rootH = clip.rootH + ((val('h')) - clip.rootH) * w;
      const chestGoal = val('ch');
      if (k1.hands && w > 0.5) handsDown(chestGoal ? clamp(chestGoal - (P.chest.body.position.y - groundY), 0, 0.2) : 0);
      ['L', 'R'].forEach(function (side) {
        // um pé que devia estar preso e ainda não estava: prende assim que encostar no chão
        if (k1.plant && (k1.plant === 'both' || side === lead) && !getUp.planted[side] && !(k1.step && side === trail) && grounded(P['foot' + side], 0.02)) {
          endPoint(P['foot' + side], -1, pt);
          getUp.planted[side] = { x: pt.x, z: pt.z };
        }
        const pl = getUp.planted[side];
        if (pl && !(k1.step && side === trail)) footAt(side, pl.x, pl.z, 0);
        else if (!k1.plant) flatFoot(side);
      });
      if (k1.tuckFeet && clip.tuck) {
        ['L', 'R'].forEach(function (side) {
          const tk = clip.tuck[side];
          footAt(side, tk.fromX + (tk.x - tk.fromX) * u, tk.fromZ + (tk.z - tk.fromZ) * u, Math.sin(Math.PI * u) * 0.06);
        });
      }
      if (k1.step && clip.stepFrom) {
        const t = clamp((clip.t - clip.stepStart) / Math.max(0.2, k1.at - clip.stepStart), 0, 1);
        footAt(trail, clip.stepFrom.x + (clip.stepTo.x - clip.stepFrom.x) * t, clip.stepFrom.z + (clip.stepTo.z - clip.stepFrom.z) * t, Math.sin(Math.PI * t) * 0.1 * body.L.sy);
        if (t >= 1) getUp.planted[trail] = { x: clip.stepTo.x, z: clip.stepTo.z };
      }

      // ---- raiz e equilíbrio ----
      const legs = [P.footL, P.footR, P.shinL, P.shinR].filter(function (p) { return grounded(p, 0.01) && !stepping(p.name); });
      const hands = [P.forearmL, P.forearmR].filter(function (p) { return grounded(p, 0.01); });
      const supports = legs.concat(hands);
      // as pernas (e joelhos) empurram o chão para o quadril chegar à altura da animação
      if (rootH > 0.2 && legs.length) pushUp(pel, rootH, val('share') || 0.6, legs, legPower);
      // as mãos empurram o chão para o peito chegar à altura da animação
      if (chestGoal && hands.length) pushUp(P.chest.body, P.chest.body.position.y - groundY + clamp(chestGoal - (P.chest.body.position.y - groundY), -0.1, 0.1) * w, 0.3, hands, armPower);
      // o peso fica em cima dos apoios (só quando o quadril está fora do chão: sentado, não precisa)
      if (supports.length && rootH > 0.2) balanceOver(supports, legPower);
      // Pelvis Upright: quadril e peito na inclinação da animação (a ajuda cresce aos poucos; quando ele
      // já está de pé e parado, ela quase não faz força, e o equilíbrio de "em pé" assume)
      const pitch = clip.rootPitch + (val('pitch') - clip.rootPitch) * w;
      const help = SPOT_ANIM * M * effort * e * smoothstep(0, 1, clip.t / 0.6);
      if (supports.length) {
        holdPose(spotPelvis, pel, pitch, F, help);
        holdPose(spotChest, P.chest.body, pitch + (val('spine') + val('chest')) * w, F, 0.8 * help);
      }

      // com os dois pés no chão: se um pé ficou para trás (longe demais) ou no ar, ele dá um passinho
      if (k1.plant === 'both' && i >= 2 && !k1.tuckFeet) fixStance(dt, st.tempo, height, pel);

      // ---- o tempo da animação só anda se o corpo acompanha ----
      P.pelvis.body.quaternion.vmult(UP, pt);
      const pitchErr = Math.abs(Math.atan2(pt.x * F.x + pt.z * F.z, pt.y) - pitch);
      const lag = Math.max(rootH > 0.2 ? (rootH - height) / 0.18 : 0, (pitchErr - 0.3) / 0.6);
      const rate = clamp(1.25 - lag, 0, 1);
      clip.t += dt * st.tempo * rate;
      clip.stall = rate < 0.25 ? clip.stall + dt : Math.max(0, clip.stall - dt);

      // ---- terminou? ----
      const last = keys[keys.length - 1];
      if (clip.t >= last.at) {
        clip.done += dt;
        // de pé e reto: pronto (se um pé ainda está no ar, o equilíbrio de "em pé" põe ele no chão)
        const feetDown = (grounded(P.footL) ? 1 : 0) + (grounded(P.footR) ? 1 : 0);
        if (height > 0.9 * STAND && chestTilt < 0.3 && (feetDown === 2 || (feetDown === 1 && clip.done > 0.8))) {
          getUp.failures = 0;
          getUp.animFails = 0;
          getUp.lastFailed = null;
          setState(STATES.STANDING);
          stability = 55;
          return true;
        }
        if (k1.plant !== 'both') fixStance(dt, st.tempo, height, pel);
      }
      // ---- não deu: cai e tenta de novo ----
      // (virou para o lado errado ainda deitado: de bruços que ficou de costas, ou o contrário)
      const flipped = clip.t > 1 && (clip.kind === 'front' ? i <= 2 && chestFacingUp() > 0.6 : i <= 1 && chestFacingUp() < -0.7);
      // (o quadril ficou muito longe da inclinação da animação por um tempo: perdeu o equilíbrio)
      clip.off = pitchErr > 1.0 && clip.t > 0.8 ? (clip.off || 0) + dt : 0;
      if (clip.stall > 3 || clip.done > 3 || flipped || clip.off > 0.6) {
        setState(STATES.FALLEN, 'lost balance getting up');
        getUp.failures = (getUp.failures || 0) + 1;
        getUp.animFails = (getUp.animFails || 0) + 1;
        getUp.lastFailed = 'anim';
        restTime = 1.5;
      }
      return true;
    }

    // ---------- Um passo de "levantar" ----------
    // Devolve true se usou os motores de ajuda do tronco
    function getUpStep(dt, e, chestTilt, height) {
      if (getUp.strategy === 'anim') return animStep(dt, e, chestTilt, height);
      const st = getUp.style;
      const tempo = st.tempo;
      const chest = P.chest.body;
      const pel = P.pelvis.body;
      const F = getUp.forward;
      // (o esforço extra das novas tentativas também vai para os braços e pernas: empurram o chão com mais força)
      const tryHarder = Math.min(1.8, 1 + 0.3 * (getUp.failures || 0));
      const armPower = tryHarder * e * (regionPower('armL') + regionPower('armR')) / 2;
      const legPower = tryHarder * e * (regionPower('legL') + regionPower('legR')) / 2;
      const thighLen = P.thighL.joint.length;
      const armLen = P.upperArmL.joint.length + P.forearmL.joint.length;
      const chestH = chest.position.y - groundY;
      // Cada tentativa que falha, ele se esforça mais (o "ajudante" cresce um pouco, até um limite)
      const effort = Math.min(3, 1 + 0.6 * (getUp.failures || 0));
      let used = false;

      // Pose de partida (cada etapa muda o que precisa)
      setTarget('spine', 0, 0, 0);
      setTarget('chest', 0, 0, 0);
      setTarget('head', 0, 0, 0);

      if (phase === STAGES.ROLL) {
        // ---- De costas → de bruços: a perna de cima firma o pé, o braço de cima cruza o corpo ----
        const s = getUp.rollSide;
        const top = s > 0 ? 'R' : 'L';
        const bottom = s > 0 ? 'L' : 'R';
        lyingLeft(pt);                      // esquerda dele
        const rx = pt.x * s, rz = pt.z * s; // direção para onde ele rola
        lyingForward(dir);                  // direção da cabeça
        // braço de cima procura o chão do outro lado do corpo
        goal.set(chest.position.x + rx * 0.5 * body.L.sy + dir.x * 0.1, groundY + 0.05, chest.position.z + rz * 0.5 * body.L.sy + dir.z * 0.1);
        reach('upperArm' + top, goal, WORLD_UP);
        // braço de baixo fica junto ao corpo, apontando para os pés
        pt2.set(-dir.x, -0.3, -dir.z);
        pt2.normalize();
        aimLimb('upperArm' + bottom, pt2, WORLD_UP);
        setTarget('forearm' + bottom, -0.3);
        // perna de cima dobra e apoia o pé perto do joelho da outra perna
        endPoint(P['shin' + bottom], 1, goal);
        goal.set(goal.x + rx * 0.05, groundY + body.L.ankle, goal.z + rz * 0.05);
        reach('thigh' + top, goal, WORLD_UP);
        flatFoot(top);
        setTarget('thigh' + bottom, 0, 0, 0);
        setTarget('shin' + bottom, 0.15);
        setTarget('head', 0.25, 0.6 * s, 0);
        setTarget('chest', 0.1, 0.2 * s, 0);
        // A força para rolar vem do pé e da mão apoiados (sem apoio, quase não rola)
        // Rolar: empurra o chão com o pé e a mão de cima (sem eles no chão, não rola)
        chest.quaternion.vmult(UP, pt);
        turnTorso('chest', pt, 2.4 * s * tempo, null, 0, 0.9 * M * e, ['foot' + top, 'forearm' + top]);
        if (touchingCount([P['foot' + top], P['forearm' + top], P['shin' + top]]) >= 1) {
          runMotor(spotChest[0], pt, 2.4 * s * tempo, SPOT * effort * M * e); // + o "ajudante", fraco
        }
        pel.quaternion.vmult(UP, pt);
        turnTorso('pelvis', pt, 2.4 * s * tempo, null, 0, 0.7 * M * e, ['foot' + top, 'shin' + top]);
        if (touchingCount([P['foot' + top], P['shin' + top]]) >= 1) {
          runMotor(spotPelvis[0], pt, 2.4 * s * tempo, 0.8 * SPOT * effort * M * e);
        }
        used = true;
        if (chestFacingUp() < -0.55) enterQuad(true);
        else if (phaseTime > 4 / tempo) { getUp.rollSide = -s; phaseTime = 0; attempts++; } // não deu: tenta o outro lado
        return used;
      }

      if (phase === STAGES.QUAD || phase === STAGES.REST) {
        // ---- De quatro, na ordem de uma pessoa: primeiro os BRAÇOS erguem o peito,
        //      depois os JOELHOS vêm para baixo do quadril (e o quadril sobe como uma alavanca) ----
        setTarget('head', -0.45, 0, 0);    // olha para frente
        if (getUp.settle > 0) {
          // Acabou de rolar: estica as pernas para trás (descruza) antes de começar a subir
          handsDown();
          getUp.settle -= dt;
          lyingForward(getUp.forward);
          lyingLeft(getUp.left);
          ['L', 'R'].forEach(function (side) {
            setTarget('thigh' + side, 0, 0, (side === 'L' ? 1 : -1) * 0.12);
            setTarget('shin' + side, 0.15);
            setTarget('foot' + side, 0);
          });
          return true;
        }
        getUp.liftTime += dt;
        const k = smoothstep(0, 1, getUp.liftTime * tempo / 0.9);
        const chestTop = armLen * 0.9;
        // o peito só sobe o tanto que o quadril acompanha (nada de "cobra"); encolhido, fica baixo
        const chestGoal = getUp.curl ? 0.3 : Math.min(0.22 + (chestTop - 0.22) * k, height + 0.22);
        handsDown(clamp(chestGoal - chestH, 0, 0.2));
        // quanto o peito já subiu (0 = deitado, 1 = braços esticados): os joelhos acompanham
        let armsUp = clamp((chestH - 0.2) / (chestTop - 0.25), 0, 1);
        // Plano B: os joelhos não vieram? Ele se encolhe (peito baixo, joelhos puxados para baixo do corpo)
        if (!getUp.kneesUnder && getUp.liftTime * tempo > 2.5 && height < 0.3) getUp.curl = true;
        if (getUp.curl && height > 0.38) getUp.curl = false;
        if (getUp.curl) armsUp = 1;
        // Plano C: ficou em "V invertido" (mãos e pontas dos pés no chão, quadril lá em cima, joelhos
        // no ar)? Ele dobra os joelhos e os põe no chão, embaixo do quadril, e o quadril desce até eles
        const kneesDown = (kneeOnGround('L') ? 1 : 0) + (kneeOnGround('R') ? 1 : 0);
        const pike = kneesDown === 0 && height > 0.35;
        // (decide com calma: só entra no "Plano C" depois de um instante, e só sai com os joelhos no chão)
        getUp.pikeTime = pike ? (getUp.pikeTime || 0) + dt : 0;
        if (getUp.pikeTime > 0.4) getUp.kneesTucked = true; // decidiu: joelhos para baixo do corpo (e ficam lá)
        const dropKnees = getUp.kneesTucked && kneesDown < 2;
        const legsUp = getUp.kneesTucked ? 1 : armsUp;
        ['L', 'R'].forEach(function (side) {
          // de "perna esticada para trás" até "coxa para baixo, joelho no chão"
          const out = (side === 'L' ? 1 : -1) * 0.18 * legsUp; // joelhos um pouco afastados (base mais larga)
          const tuck = getUp.curl ? -0.35 : 0.15;               // encolhido: joelhos para perto do peito
          dir.set(-F.x * (1 - legsUp) + F.x * tuck * legsUp + getUp.left.x * out, -0.35 - 0.65 * legsUp, -F.z * (1 - legsUp) + F.z * tuck * legsUp + getUp.left.z * out);
          dir.normalize();
          // de bruços, o joelho aponta para o chão (pernas esticadas) e depois para frente (joelho embaixo do corpo)
          pole.set(F.x * legsUp, -(1 - legsUp) - 0.05, F.z * legsUp);
          pole.normalize();
          aimLimb('thigh' + side, dir, pole);
          setTarget('shin' + side, (getUp.curl ? 2.3 : 1.95) * legsUp);
          setTarget('foot' + side, -0.1 * legsUp);
        });
        const pelvisGoal = 0.2 + (thighLen + 0.09 - 0.2) * Math.min(1, armsUp + 0.25);
        getUp.kneesUnder = height > 0.85 * (thighLen + 0.09) && kneesDown > 0; // joelhos já embaixo do quadril?
        // Erguer: cada mão segura o seu ombro, cada joelho (ou pé) segura o seu lado do quadril
        // (em "V invertido", só os joelhos seguram o quadril: as pontas dos pés deixam ele descer)
        holdQuadCorners(chestGoal, pelvisGoal, armPower, legPower, ['L', 'R'], ['L', 'R'], dropKnees);
        // Costas retas e peito virado para o chão (só com apoio no chão)
        const hands = touchingCount([P.forearmL, P.forearmR]);
        const knees = (grounded(P.shinL) || grounded(P.footL) ? 1 : 0) + (grounded(P.shinR) || grounded(P.footR) ? 1 : 0);
        const supports = hands + knees;
        balanceOver([P.forearmL, P.forearmR, P.shinL, P.shinR], 0.6 * e); // centro de massa dentro do "retângulo" mãos-joelhos
        used = true;
        const up = chestH > 0.8 * armLen * 0.92 && height > 0.8 * (thighLen + 0.09) && hands >= 1 && knees >= 2 && supports >= 3;
        // só segue quando está firme de quatro (parado) por um instante
        getUp.steady = up && Math.abs(chest.velocity.y) < 0.3 && Math.abs(pel.velocity.y) < 0.3 ? getUp.steady + dt : 0;
        if (phase === STAGES.QUAD && getUp.steady > 0.2) {
          if (st.pause > 0) setPhase(STAGES.REST); else startPlant();
        } else if (phase === STAGES.REST && phaseTime > st.pause) {
          startPlant();
        } else if (chestFacingUp() > 0.5 && phaseTime > 0.5) {
          getUp.rollSide = Math.random() < 0.5 ? 1 : -1; // caiu de costas de novo: vira outra vez
          setPhase(STAGES.ROLL);
        }
        // Tombado de lado (um lado sem apoio)? O "ajudante" fraco nivela o corpo, se houver apoio no chão
        const side = sideways();
        if (Math.abs(side) > 0.2 && supports >= 1) {
          P.pelvis.body.quaternion.vmult(UP, pt);  // eixo da coluna
          runMotor(spotPelvis[0], pt, -Math.sign(side) * 2 * Math.min(1, Math.abs(side) * 2), SPOT * effort * M * e);
          P.chest.body.quaternion.vmult(UP, pt);
          runMotor(spotChest[0], pt, -Math.sign(side) * 2 * Math.min(1, Math.abs(side) * 2), 0.8 * SPOT * effort * M * e);
        }
        return used;
      }

      const lead = getUp.lead;
      const trail = lead === 'L' ? 'R' : 'L';
      const ls = lead === 'L' ? 1 : -1;

      if (phase === STAGES.PLANT) {
        // ---- Leva o pé da frente para frente e apoia no chão (um arco no ar) ----
        const t = Math.min(1, phaseTime * tempo / 0.55);
        const x = getUp.stepFrom.x + (getUp.stepTo.x - getUp.stepFrom.x) * t;
        const z = getUp.stepFrom.z + (getUp.stepTo.z - getUp.stepFrom.z) * t;
        footAt(lead, x, z, Math.sin(Math.PI * t) * 0.15 * body.L.sy);
        kneelLeg(trail, 0.1);
        handsDown();
        setTarget('head', -0.4, 0, 0);
        holdQuadCorners(armLen * 0.92, thighLen + 0.09, armPower, legPower, ['L', 'R'], [trail]);
        holdCorner('pelvis', ls * body.L.hipX, body.L.hip - P.pelvis.center[1], thighLen + 0.09, [P['foot' + lead]], 0.2, legPower);
        balanceOver([P.forearmL, P.forearmR, P['shin' + trail], P['foot' + lead]], 0.6 * e);
        used = true;
        if (t >= 1 && (grounded(P['foot' + lead]) || phaseTime * tempo > 1.3)) {
          endPoint(P['foot' + lead], -1, pt);
          getUp.planted[lead] = { x: pt.x, z: pt.z };
          setPhase(STAGES.PUSH);
        }
        getUp.slump = chestH < 0.3 * armLen ? getUp.slump + dt : 0;
        if (getUp.slump > 0.6) enterQuad(); // escorregou: volta para "de quatro"
        return used;
      }

      if (phase === STAGES.PUSH) {
        // ---- Endireita o tronco até ficar ajoelhado ----
        // Com o joelho de trás e o pé da frente presos no chão, os músculos do quadril e das costas
        // empurram o tronco para cima (a meta é a pose "ajoelhado", em relação ao próprio corpo).
        const t = Math.min(1, phaseTime * tempo / 1.0);
        const k = smoothstep(0, 1, t);
        const planted = getUp.planted[lead];
        // perna da frente: o pé continua onde foi plantado (o cálculo é refeito enquanto o corpo sobe)
        footAt(lead, planted.x, planted.z, 0);
        // perna de trás: coxa embaixo do quadril, canela deitada atrás
        setTarget('thigh' + trail, -1.45 * (1 - k), 0, -0.05 * ls); // começa como estava de quatro e vai endireitando
        setTarget('shin' + trail, 1.95);
        setTarget('foot' + trail, -0.1);
        // costas: de curvadas para retas
        setTarget('spine', 0.5 * (1 - k), 0, 0);
        setTarget('chest', 0.3 * (1 - k), 0, 0);
        setTarget('head', -0.3 * (1 - k), 0, 0);
        // Primeira metade: as duas mãos continuam no chão, segurando os ombros.
        // Depois: a mão da frente vai para o joelho da frente e a outra solta.
        const handsHelp = t < 0.55;
        if (handsHelp) {
          handsDown();
          holdQuadCorners(armLen * 0.9 + 0.12 * k, 0, armPower, 0, ['L', 'R'], []);
        } else {
          if (t < 0.8) {
            endPoint(P['shin' + lead], 1, goal);
            goal.y += 0.04;
            pole.set(-F.x, 0, -F.z);
            reach('upperArm' + lead, goal, pole);
          } else {
            setTarget('upperArm' + lead, -0.15, 0, 0.08 * ls);
            setTarget('forearm' + lead, -0.3);
          }
          setTarget('upperArm' + trail, -0.1, 0, -0.08 * ls);
          setTarget('forearm' + trail, -0.3);
        }
        // Cada lado do quadril é segurado pelo seu apoio: joelho de trás e pé da frente
        const hipY = body.L.hip - P.pelvis.center[1];
        holdCorner('pelvis', -ls * body.L.hipX, hipY, thighLen + 0.09, [P['shin' + trail], P['foot' + trail]], 0.25, legPower);
        holdCorner('pelvis', ls * body.L.hipX, hipY, thighLen + 0.09, [P['foot' + lead]], 0.25, legPower);
        const supports = handsHelp ? [P['foot' + lead], P['shin' + trail], P.forearmL, P.forearmR] : [P['foot' + lead], P['shin' + trail], P['foot' + trail]];
        balanceOver(supports, legPower);
        // tornozelo e quadril ajudam a endireitar, empurrando contra o pé e o joelho no chão
        keepUpright('pelvis', 2 * M * k * e, null, ['foot' + lead, 'shin' + trail, 'foot' + trail]);
        keepUpright('chest', 1.5 * M * k * e, null, ['foot' + lead, 'shin' + trail, 'foot' + trail]);
        // o "ajudante" (fraco, só com 2 apoios ou mais no chão)
        if (touchingCount(supports) >= 2) spotUpright(SPOT_RISE * effort * M * e, 0.8 * SPOT_RISE * effort * M * e);
        used = true;
        if (t >= 1 && chestTilt < 0.4) {
          getUp.riseFrom = height;
          getUp.riseGoal = height;
          endPoint(P['foot' + trail], -1, pt);
          getUp.stepFrom = { x: pt.x, z: pt.z };
          getUp.stepTo = {   // o pé de trás vem para o lado do da frente
            x: planted.x - getUp.left.x * ls * body.L.hipX * 2,
            z: planted.z - getUp.left.z * ls * body.L.hipX * 2,
          };
          setPhase(STAGES.RISE);
        } else if (phaseTime * tempo > 4 && chestTilt > 0.9) {
          enterQuad(); // não conseguiu endireitar: volta para "de quatro"
        }
        return used;
      }

      if (phase === STAGES.SIT || phase === STAGES.ROCK) {
        const Lf = getUp.left;
        const feet = [P.footL, P.footR];
        const hands = [P.forearmL, P.forearmR];
        // pés apoiados perto do quadril, joelhos para cima
        footAt('L', getUp.sitFeet.L.x, getUp.sitFeet.L.z, 0);
        footAt('R', getUp.sitFeet.R.x, getUp.sitFeet.R.z, 0);
        const shoulderY = body.L.shoulderY - P.chest.center[1];

        if (phase === STAGES.SIT) {
          // ---- SENTAR: mãos no chão ao lado do quadril empurram, o tronco se enrola para cima ----
          const t = Math.min(1, phaseTime * tempo / 1.4);
          const k = smoothstep(0, 1, t);
          [1, -1].forEach(function (s) {
            const side = s > 0 ? 'L' : 'R';
            goal.set(getUp.sitHands[side].x, groundY + 0.03, getUp.sitHands[side].z);
            pole.set(-F.x + Lf.x * s * 0.5, 0, -F.z + Lf.z * s * 0.5); // cotovelos para trás e para fora
            pole.normalize();
            reach('upperArm' + side, goal, pole);
            // cada mão segura o seu ombro (empurrando o chão), subindo aos poucos
            holdCorner('chest', s * body.L.shoulderX, shoulderY, 0.15 + (0.45 * body.L.sy - 0.15) * k, [P['forearm' + side]], 0.18, armPower);
          });
          setTarget('spine', 0.45 * k, 0, 0);   // enrola o tronco para frente
          setTarget('chest', 0.3 * k, 0, 0);
          setTarget('head', 0.5, 0, 0);         // queixo no peito
          // o quadril gira "para cima" fazendo força contra os pés plantados (e o peito, contra mãos e pés)
          keepUpright('pelvis', 1.5 * M * k * e, null, ['footL', 'footR']);
          keepUpright('chest', 1.0 * M * k * e, null, ['forearmL', 'forearmR', 'footL', 'footR']);
          if (touchingCount(feet.concat(hands)) >= 2) spotUpright(SPOT * effort * M * e * k, 0.8 * SPOT * effort * M * e * k);
          if (chestTilt < 0.75 && chestH > 0.38 * body.L.sy && leanOf('pelvis', F) > -1.05) {
            setPhase(STAGES.ROCK);
          } else if (phaseTime * tempo > 4) {
            getUp.lastFailed = 'sit'; // não conseguiu sentar: muda de jeito e rola
            startRoll();
          }
          return true;
        }

        // ---- AGACHAR: joga o peso para frente, por cima dos pés, e tira o quadril do chão ----
        const t = Math.min(1, phaseTime * tempo / 1.2);
        const k = smoothstep(0, 1, t);
        if (t < 0.3) {
          [1, -1].forEach(function (s) {  // as mãos ainda empurram atrás
            const side = s > 0 ? 'L' : 'R';
            goal.set(getUp.sitHands[side].x, groundY + 0.03, getUp.sitHands[side].z);
            pole.set(-F.x + Lf.x * s * 0.5, 0, -F.z + Lf.z * s * 0.5);
            pole.normalize();
            reach('upperArm' + side, goal, pole);
          });
        } else {
          [1, -1].forEach(function (s) {  // depois vão para frente, como contrapeso
            const side = s > 0 ? 'L' : 'R';
            setTarget('upperArm' + side, -1.1, 0, 0.12 * s);
            setTarget('forearm' + side, -0.25);
          });
        }
        // o tronco todo inclina para frente a partir do quadril (o peso vai para cima dos pés)
        // e endireita conforme o quadril sobe
        const squatH = 0.42 * body.L.sy;
        const lean = 1 - smoothstep(0.15, 0.6 * STAND, height);
        const a = 0.8 * lean;
        leanGoal.set(F.x * Math.sin(a), Math.cos(a), F.z * Math.sin(a));
        setTarget('spine', 0.15 + 0.15 * lean, 0, 0);
        setTarget('chest', 0.1 + 0.1 * lean, 0, 0);
        setTarget('head', 0.1, 0, 0);
        leanTorso('pelvis', leanGoal, 1.5 * M * e, ['footL', 'footR']); // gira o quadril para frente, contra os pés
        pushUp(pel, 0.12 + (squatH - 0.12) * k, 0.6, feet.concat(hands), legPower);
        balanceOver(feet, 1.6 * legPower);    // leva o centro de massa para cima dos pés
        leanTorso('chest', leanGoal, M * e, ['footL', 'footR']);
        if (touchingCount(feet) >= 1) spotUpright(SPOT * effort * M * e * 0.5, SPOT * effort * M * e, 0.3, leanGoal);
        updateCenterOfMass();
        const fx = (P.footL.body.position.x + P.footR.body.position.x) / 2;
        const fz = (P.footL.body.position.z + P.footR.body.position.z) / 2;
        const overFeet = Math.hypot(com.x - fx, com.z - fz) < 0.2;
        if ((height > 0.85 * squatH && overFeet || height > 0.6 * STAND && Math.hypot(com.x - fx, com.z - fz) < 0.35) && grounded(P.footL) && grounded(P.footR)) {
          riseFromSquat(height);
        } else if (phaseTime * tempo > 4) {
          getUp.lastFailed = 'sit';
          setPhase(STAGES.SIT); // caiu sentado de novo: tenta outra vez (ou rola, se falhar de novo)
        }
        return true;
      }

      if (phase === STAGES.RISE) {
        // ---- Fica de pé: traz o pé de trás para frente e estica as pernas ----
        const planted = getUp.planted[lead];
        footAt(lead, planted.x, planted.z, 0);
        const step = Math.min(1, phaseTime * tempo / 0.5);
        const x = getUp.stepFrom.x + (getUp.stepTo.x - getUp.stepFrom.x) * step;
        const z = getUp.stepFrom.z + (getUp.stepTo.z - getUp.stepFrom.z) * step;
        footAt(trail, x, z, getUp.bothFeet ? 0 : Math.sin(Math.PI * step) * 0.12 * body.L.sy);
        // braços soltos, um pouco à frente
        [1, -1].forEach(function (s) {
          const side = s > 0 ? 'L' : 'R';
          pt2.set(F.x * 0.2 + getUp.left.x * s * 0.1, -1, F.z * 0.2 + getUp.left.z * s * 0.1);
          pt2.normalize();
          pole.set(-F.x, 0, -F.z);
          aimLimb('upperArm' + side, pt2, pole);
          setTarget('forearm' + side, -0.35);
        });
        // sobe no ritmo dele (mais forte e saudável = mais rápido), empurrando o chão com os pés.
        // A meta só sobe quando o corpo acompanha (assim ele não "pula" nem balança).
        if (height > getUp.riseGoal - 0.05) getUp.riseGoal = Math.min(STAND, getUp.riseGoal + 0.45 * tempo * dt);
        const goalH = getUp.riseGoal;
        const supports = step < 1 ? [P['foot' + lead], P['shin' + trail], P['foot' + trail]] : [P.footL, P.footR];
        pushUp(pel, goalH, 0.85, supports, legPower); // as pernas empurram o chão para ficar de pé
        balanceOver(supports, legPower);
        const grip = 0.6 * (grounded(P['foot' + lead]) ? 1 : 0) + 0.4 * (grounded(P['foot' + trail]) ? 1 : 0);
        keepUpright('pelvis', 1.2 * M * grip * e, null, ['foot' + lead, 'foot' + trail, 'shin' + trail]);
        keepUpright('chest', 0.9 * M * grip * e, null, ['foot' + lead, 'foot' + trail, 'shin' + trail]);
        // Vindo do agachamento, o tronco ainda está inclinado para frente e endireita junto com as pernas:
        // o ajudante não briga com essa inclinação (só segura se ele for para trás, ou para frente demais)
        const riseLean = getUp.bothFeet ? 0.5 * (1 - smoothstep(getUp.riseFrom, STAND, height)) : 0;
        const slack = getUp.bothFeet ? 0.3 * (1 - smoothstep(getUp.riseFrom, 0.85 * STAND, height)) : 0;
        leanGoal.set(F.x * Math.sin(riseLean), Math.cos(riseLean), F.z * Math.sin(riseLean));
        if (grounded(P['foot' + lead], 0.01) || grounded(P['foot' + trail], 0.01)) spotUpright(SPOT_RISE * effort * M * e, 0.8 * SPOT_RISE * effort * M * e, slack, leanGoal);
        used = true;
        if (step >= 1) fixStance(dt, tempo, height, pel);
        if (step >= 1 && height > 0.92 * STAND && grounded(P.footL) && grounded(P.footR) && chestTilt < 0.25) {
          getUp.failures = 0;
          getUp.lastFailed = null;
          setState(STATES.STANDING);
          stability = 55;
        } else if (chestTilt > 1.0 + riseLean * 0.5 || (phaseTime > 0.6 && height < 0.35 * body.L.sy)) {
          setState(STATES.FALLEN, 'lost balance getting up');
          getUp.failures = (getUp.failures || 0) + 1;
          getUp.lastFailed = getUp.strategy;
          restTime = 1.5;
        }
        return used;
      }
      return used;
    }

    // ============================================================
    // 4. REAÇÃO POR REGIÃO ATINGIDA
    // ============================================================

    // O tronco (e a cabeça) tombam na direção do golpe, proporcional à força
    function addRecoil(dirX, dirZ, impulse, headHit) {
      P.pelvis.body.quaternion.conjugate(qA);
      v1.set(dirX, 0, dirZ);
      qA.vmult(v1, v2); // direção do golpe "do ponto de vista" dele
      const len = Math.hypot(v2.x, v2.z) || 1;
      const amount = clamp(impulse / 50, 0.05, 0.55);
      recoil.x = (v2.z / len) * amount;  // para frente / para trás
      recoil.z = (-v2.x / len) * amount; // para os lados
      recoil.head = headHit ? 2.2 : 0.7;
      recoil.t = 0.5;
    }

    function react(part, impulse, balanceScale) {
      const region = part.region;
      const R = REGIONS[region];
      hurt(region, impulse * R.damage);
      lastHit = REGION_NAMES[region];
      flinch[region] = Math.min(1, flinch[region] + impulse / 30);
      wobble = Math.max(wobble, Math.min(0.8, impulse / 40)); // o corpo todo bambeia
      // Abala o equilíbrio (golpe no quadril abala mais)
      stability -= impulse * R.balance * (part.kind === 'pelvis' ? 1.4 : 1) * (balanceScale || 1);

      if (region === 'head') {
        dizzy = Math.max(dizzy, 2 + impulse / 10);     // tontura
        if (impulse > 30 || health.head < 20) {         // nocaute
          if (state !== STATES.FALLEN && state !== STATES.DOWNED) setState(STATES.FALLEN, 'knocked out');
          restTime = 5;
          strength = LIMP;
        }
      } else if (region === 'torso') {
        hunch = 0.7;                                     // se curva com o golpe
      } else if (part.kind === 'thigh' || part.kind === 'shin') {
        buckle[part.side] = 0.7;                         // o joelho cede
      }
      // Apanhou enquanto levantava: cai de novo
      if (state === STATES.RECOVERING && impulse > 15) setState(STATES.FALLEN, 'hit while getting up');
    }

    // Golpe do jogador: um "raio" sai dos olhos dele; a parte acertada recebe o impulso no ponto do golpe
    const rayResult = new CANNON.RaycastResult();
    function strike(from, to, power) {
      rayResult.reset();
      world.raycastClosest(new CANNON.Vec3(from.x, from.y, from.z), new CANNON.Vec3(to.x, to.y, to.z),
        { collisionFilterMask: GROUP_BODY, collisionFilterGroup: GROUP_BODY, skipBackfaces: true }, rayResult);
      if (!rayResult.hasHit || !rayResult.body || !rayResult.body.part) return null;
      const b = rayResult.body;
      const part = b.part;
      const impulse = PUNCH * (power || 1);
      v1.set(to.x - from.x, to.y - from.y, to.z - from.z);
      v1.normalize();
      v1.scale(impulse, v1);
      v2.set(rayResult.hitPointWorld.x - b.position.x, rayResult.hitPointWorld.y - b.position.y, rayResult.hitPointWorld.z - b.position.z);
      b.applyImpulse(v1, v2); // empurra a parte no ponto exato (pode girar)
      react(part, impulse, 1);
      if (state === STATES.STANDING) addRecoil(to.x - from.x, to.z - from.z, impulse * (part.region === 'head' ? 1.4 : 1), part.region === 'head');
      return { region: part.region, name: REGION_NAMES[part.region] };
    }

    // O jogador encostando: andando = empurrão leve (ele dá passos); correndo = tranco
    function playerPush(player) {
      if (state !== STATES.STANDING) { touching = false; return; }
      let touchedNow = false;
      [P.chest, P.pelvis].forEach(function (part) {
        const b = part.body;
        const dx = b.position.x - player.x;
        const dz = b.position.z - player.z;
        const d = Math.hypot(dx, dz) || 0.001;
        if (d > PLAYER_RADIUS + 0.3) return;
        const nx = dx / d;
        const nz = dz / d;
        const speed = (player.vx || 0) * nx + (player.vz || 0) * nz; // quanto o jogador vem na direção dele
        if (speed <= 0.2) return;
        touchedNow = true;
        b.force.x += nx * PUSH * speed * 0.5;
        b.force.z += nz * PUSH * speed * 0.5;
        stability -= speed * 1.5 * STEP; // empurrão contínuo cansa o equilíbrio aos poucos
        if (!touching && speed > SHOVE_SPEED && state === STATES.STANDING) {
          // Tranco: impulso no tronco (um corpo mais pesado sente menos)
          const J = speed * 22;
          [[P.chest, 0.5], [P.spine, 0.3], [P.pelvis, 0.2]].forEach(function (pair) {
            v1.set(nx * J * pair[1], 0, nz * J * pair[1]);
            pair[0].body.applyImpulse(v1);
          });
          react(P.chest, J * 0.25, 2);
          if (state === STATES.STANDING) addRecoil(nx, nz, J * 0.5, false);
        }
      });
      touching = touchedNow;
    }

    // ============================================================
    // A CADA QUADRO DO JOGO
    // ============================================================
    let acc = 0;
    const tmpQ = new THREE.Quaternion();

    function update(dt, player, playerGroundY) {
      const dist = Math.hypot(player.x - P.pelvis.body.position.x, player.z - P.pelvis.body.position.z);
      if (dist > SLEEP_DISTANCE) { // muito longe: a física dele descansa
        acc = 0;
        return;
      }

      // Olha para o jogador quando ele chega perto (se não estiver tonto)
      let wantYaw = 0;
      let wantPitch = 0;
      if (state === STATES.STANDING && dist < 9 && dizzy <= 0) {
        P.chest.body.quaternion.vmult(AXIS_Z, v1);
        const chestYaw = Math.atan2(v1.x, v1.z);
        let diff = Math.atan2(player.x - P.head.body.position.x, player.z - P.head.body.position.z) - chestYaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        if (Math.abs(diff) < 2.2) wantYaw = clamp(diff, -1, 1);
        wantPitch = -Math.atan2(playerGroundY + 1.6 - P.head.body.position.y, Math.max(dist, 0.5)) * 0.6;
      }
      lookYaw += (wantYaw - lookYaw) * Math.min(1, dt * 4);
      lookPitch += (wantPitch - lookPitch) * Math.min(1, dt * 4);

      acc = Math.min(acc + dt, STEP * 8);
      const steps = Math.floor(acc / STEP);
      acc -= steps * STEP;
      for (let i = 0; i < steps; i++) {
        think(STEP);
        playerPush(player);
        world.step(STEP);
        scanContacts();
      }
      syncVisual();
    }

    // Os ossos da malha seguem os ossos da física
    function syncVisual() {
      blockers.forEach(function (o) {
        o.x = o.part.body.position.x;
        o.z = o.part.body.position.z;
      });
      parts.forEach(function (p) {
        const bone = visual.bones[p.index];
        const b = p.body;
        if (!p.parent) {
          bone.position.set(b.position.x, b.position.y, b.position.z);
          bone.quaternion.set(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
        } else {
          const a = P[p.parent].body;
          a.quaternion.conjugate(qA);
          v1.set(b.position.x - a.position.x, b.position.y - a.position.y, b.position.z - a.position.z);
          qA.vmult(v1, v2);
          bone.position.set(v2.x, v2.y, v2.z);
          qA.mult(b.quaternion, qB);
          bone.quaternion.set(qB.x, qB.y, qB.z, qB.w);
        }
        if (debugGroup.visible) {
          p.debugMesh.position.set(b.position.x, b.position.y, b.position.z);
          p.debugMesh.quaternion.copy(tmpQ.set(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w));
          // No "Physics view", a cor do colisor mostra o ferimento da região (verde → vermelho)
          p.debugMesh.material.color.copy(hurtColor).lerp(healthyColor, hp(p.region));
        }
      });
    }
    syncVisual();

    return {
      group: group,
      update: update,
      strike: strike,
      blockers: blockers, // o jogo usa para o jogador esbarrar nele
      setDebug: function (on) { debugGroup.visible = on; syncVisual(); },
      _setSpot: function (v, r, a) { SPOT = v; if (r !== undefined) SPOT_RISE = r; if (a !== undefined) SPOT_ANIM = a; }, // (testes)
      _getUp: function () { return { lead: getUp.lead, rollSide: getUp.rollSide, style: getUp.style, curl: getUp.curl, kneesUnder: getUp.kneesUnder, forward: getUp.forward, liftTime: getUp.liftTime }; }, // (testes)
      _hurt: function (region, amount) { hurt(region, amount); }, // (testes)
      _touching: function () { return parts.filter(function (p) { return p.touching; }).map(function (p) { return p.name; }); }, // (testes)
      _bodies: function () { const o = {}; parts.forEach(function (p) { o[p.name] = p.body; }); return o; }, // (testes)
      // (testes) empurrão no peito
      push: function (x, y, z) {
        v1.set(x, y, z);
        P.chest.body.applyImpulse(v1);
        wobble = Math.max(wobble, Math.min(0.8, v1.length() / 80));
        if (state === STATES.STANDING) addRecoil(x, z, v1.length() * 0.5, false);
      },
      info: function () {
        const prof = body.profile;
        let condition = state;
        if (state === STATES.RECOVERING) condition += ' (' + phase + ')';
        else if ((state === STATES.FALLEN || state === STATES.DOWNED) && fallReason) condition += ' (' + fallReason + ')';
        if (dizzy > 0 && state === STATES.STANDING) condition += ' · dizzy';
        return {
          state: state,
          phase: phase,
          condition: condition,
          bones: parts.length,
          colliders: parts.length,
          joints: joints.length,
          triangles: visual.triangles,
          heightM: prof.height,
          mass: M,
          build: prof.build < 0.33 ? 'slim' : prof.build < 0.66 ? 'medium' : 'heavy',
          fitness: prof.fitness,
          stability: Math.max(0, stability),
          invisibleHelp: helpAverage,
          support: SUPPORTS.filter(function (n) { return grounded(P[n], 0.01); }),
          health: Object.assign({}, health),
          lastHit: lastHit,
          height: P.pelvis.body.position.y - groundY,
          tilt: tilt(P.chest.body),
          facingUp: chestFacingUp(),
          x: P.pelvis.body.position.x,
          z: P.pelvis.body.position.z,
          // onde estão algumas partes agora (útil para mirar, olhar, testar...)
          points: {
            head: { x: P.head.body.position.x, y: P.head.body.position.y, z: P.head.body.position.z },
            chest: { x: P.chest.body.position.x, y: P.chest.body.position.y, z: P.chest.body.position.z },
            thighL: { x: P.thighL.body.position.x, y: P.thighL.body.position.y, z: P.thighL.body.position.z },
          },
        };
      },
    };
  }

  window.Ashes = window.Ashes || {};
  window.Ashes.createNPC = createNPC;
})();
