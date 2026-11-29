// ============================================================
// ASHES — Personagem com "active ragdoll" (boneco de física com músculos)
//
// Como funciona:
//  - O corpo é feito de 14 pedaços com peso (os OSSOS), cada um com um
//    COLISOR (caixa ou esfera), ligados por 13 JUNTAS (ombro, joelho...).
//  - Cada junta tem um MÚSCULO (um "motor"): ele gira a junta em direção
//    a uma pose, usando no máximo a sua força. Força alta = firme;
//    força quase zero = mole, como um boneco de pano.
//  - Um "senso de equilíbrio" mantém o tronco em pé e o quadril em cima
//    dos pés. Se for empurrado, ele DÁ PASSOS; se o empurrão for forte,
//    ele CAI e depois SE LEVANTA sozinho.
//  - Uma MALHA visual (a "pele", com milhares de triângulos) é presa ao
//    esqueleto e acompanha os ossos.
//
// Medidas em metros, peso em quilos, força em N·m. A física usa o cannon-es (pasta lib).
// ============================================================
(function () {
  'use strict';

  const STEP = 1 / 120;          // a física calcula 120 vezes por segundo
  const STAND_HEIGHT = 0.95;     // altura do quadril em pé
  const MUSCLE_SPEED = 14;       // rapidez com que os músculos corrigem a pose
  const MAX_TURN = 10;           // giro máximo de uma junta (radianos por segundo)
  const LIMP = 0.05;             // força que sobra quando ele está "mole"
  const SLEEP_DISTANCE = 70;     // longe disso, a física dele "dorme" (poupa o celular)
  const PLAYER_RADIUS = 0.35;    // "largura" do jogador (igual ao game.js)
  const PUSH = 70;               // força do empurrão andando (N para cada m/s)
  const SHOVE_SPEED = 4.5;       // acima desta velocidade (correndo), o esbarrão derruba

  // ---------- As partes do corpo ----------
  // Coordenadas do personagem: x = esquerda dele, y = para cima, z = para a frente.
  // Pés no chão em y = 0. Cada parte: tamanho do colisor, centro, peso e a junta com o "pai".
  //   cone  = junta que gira para todo lado, até um limite (ombro, quadril, pescoço, coluna)
  //   hinge = dobradiça, gira só num sentido, entre min e max (cotovelo, joelho, tornozelo)
  //   power = força máxima do músculo (N·m)
  function bodyParts() {
    const parts = [
      { name: 'pelvis', parent: null, box: [0.16, 0.08, 0.1], center: [0, 0.96, 0], mass: 10 },
      { name: 'spine', parent: 'pelvis', box: [0.14, 0.1, 0.09], center: [0, 1.14, 0], mass: 8,
        joint: { type: 'cone', at: [0, 1.04, 0], axis: [0, 1, 0], swing: 0.45, twist: 0.35, power: 420 } },
      { name: 'chest', parent: 'spine', box: [0.18, 0.14, 0.11], center: [0, 1.38, 0], mass: 12,
        joint: { type: 'cone', at: [0, 1.24, 0], axis: [0, 1, 0], swing: 0.4, twist: 0.35, power: 360 } },
      { name: 'head', parent: 'chest', sphere: 0.12, center: [0, 1.66, 0.01], mass: 5,
        joint: { type: 'cone', at: [0, 1.53, 0], axis: [0, 1, 0], swing: 0.7, twist: 1.1, power: 60 } },
    ];
    [1, -1].forEach(function (s) { // s = 1: lado esquerdo, s = -1: lado direito
      const L = s > 0 ? 'L' : 'R';
      parts.push(
        { name: 'upperArm' + L, parent: 'chest', box: [0.05, 0.14, 0.05], center: [0.24 * s, 1.33, 0], mass: 2.5,
          joint: { type: 'cone', at: [0.225 * s, 1.48, 0], axis: [0, -1, 0], swing: 1.5, twist: 0.8, power: 60 } },
        { name: 'forearm' + L, parent: 'upperArm' + L, box: [0.045, 0.17, 0.045], center: [0.25 * s, 1.02, 0], mass: 2,
          joint: { type: 'hinge', at: [0.245 * s, 1.19, 0], axis: [1, 0, 0], min: -2.4, max: 0, power: 35 } },
        { name: 'thigh' + L, parent: 'pelvis', box: [0.07, 0.21, 0.07], center: [0.09 * s, 0.715, 0], mass: 8,
          joint: { type: 'cone', at: [0.09 * s, 0.925, 0], axis: [0, -1, 0], swing: 1.3, twist: 0.4, power: 460 } },
        { name: 'shin' + L, parent: 'thigh' + L, box: [0.055, 0.21, 0.055], center: [0.09 * s, 0.29, 0], mass: 4,
          joint: { type: 'hinge', at: [0.09 * s, 0.5, 0], axis: [1, 0, 0], min: 0, max: 2.4, power: 420 } },
        { name: 'foot' + L, parent: 'shin' + L, box: [0.05, 0.035, 0.12], center: [0.09 * s, 0.035, 0.04], mass: 1.2,
          joint: { type: 'hinge', at: [0.09 * s, 0.075, 0], axis: [1, 0, 0], min: -0.7, max: 0.7, power: 110 } }
      );
    });
    return parts;
  }

  function smoothstep(a, b, x) {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  }

  function clamp(v, a, b) {
    return Math.max(a, Math.min(b, v));
  }

  function createNPC(THREE, CANNON, opts) {
    const parts = bodyParts();
    const flags = opts.testFlags || {}; // só para testes
    const P = {};
    parts.forEach(function (p, i) { p.index = i; P[p.name] = p; });
    const groundY = opts.groundY;

    // Para onde ele está virado no mundo
    const UP = new CANNON.Vec3(0, 1, 0);
    const AXIS_X = new CANNON.Vec3(1, 0, 0);
    const AXIS_Z = new CANNON.Vec3(0, 0, 1);
    const BASIS = [AXIS_X, UP, AXIS_Z];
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
      const body = new CANNON.Body({ mass: 0, collisionFilterGroup: GROUP_WORLD, collisionFilterMask: GROUP_BODY });
      if (o.hw) {
        body.addShape(new CANNON.Box(new CANNON.Vec3(o.hw, 2, o.hd)));
        body.position.set(o.x, groundY + 2, o.z);
        body.quaternion.setFromAxisAngle(UP, Math.atan2(o.sin, o.cos));
      } else {
        body.addShape(new CANNON.Cylinder(o.r, o.r, 3, 10));
        body.position.set(o.x, groundY + 1.5, o.z);
      }
      world.addBody(body);
    });


    // ============================================================
    // 2. OSSOS COM PESO E COLISORES
    // ============================================================
    let totalMass = 0;
    parts.forEach(function (p) {
      const shape = p.sphere ? new CANNON.Sphere(p.sphere) : new CANNON.Box(new CANNON.Vec3(p.box[0], p.box[1], p.box[2]));
      const body = new CANNON.Body({
        mass: p.mass,
        shape: shape,
        linearDamping: 0.05,
        angularDamping: 0.3,
        collisionFilterGroup: GROUP_BODY,
        collisionFilterMask: GROUP_BODY | GROUP_WORLD,
      });
      body.position.copy(toWorld(p.center));
      body.quaternion.copy(startRotation);
      world.addBody(body);
      p.body = body;
      totalMass += p.mass;
    });

    // Um "motor" que gira o corpo B em relação ao corpo A (n eixos)
    function makeMotor(a, b, axes) {
      const constraint = new CANNON.Constraint(a, b);
      constraint.update = function () {}; // os eixos são atualizados por nós, a cada passo
      const motors = [];
      for (let i = 0; i < axes; i++) {
        const eq = new CANNON.RotationalMotorEquation(a, b, 0);
        constraint.equations.push(eq);
        motors.push(eq);
      }
      world.addConstraint(constraint);
      return motors;
    }

    // Faz um motor girar B (em relação a A) em volta do eixo "axis", na velocidade "speed", com força até "force"
    function runMotor(eq, axis, speed, force) {
      eq.axisA.copy(axis);
      eq.axisB.copy(axis);
      eq.targetVelocity = -speed;
      eq.maxForce = force;
      eq.minForce = -force;
    }

    // ============================================================
    // 3. JUNTAS E MÚSCULOS
    // ============================================================
    const joints = [];
    parts.forEach(function (p) {
      if (!p.joint) return;
      const parent = P[p.parent];
      const j = p.joint;
      const pivotA = new CANNON.Vec3(j.at[0] - parent.center[0], j.at[1] - parent.center[1], j.at[2] - parent.center[2]);
      const pivotB = new CANNON.Vec3(j.at[0] - p.center[0], j.at[1] - p.center[1], j.at[2] - p.center[2]);
      const axis = new CANNON.Vec3(j.axis[0], j.axis[1], j.axis[2]);
      world.addConstraint(j.type === 'cone'
        ? new CANNON.ConeTwistConstraint(parent.body, p.body, { pivotA: pivotA, pivotB: pivotB, axisA: axis, axisB: axis.clone(), angle: j.swing, twistAngle: j.twist })
        : new CANNON.HingeConstraint(parent.body, p.body, { pivotA: pivotA, pivotB: pivotB, axisA: axis, axisB: axis.clone() }));
      j.motors = makeMotor(parent.body, p.body, j.type === 'cone' ? 3 : 1);
      j.target = new CANNON.Quaternion(); // pose que o músculo quer (em relação ao "pai")
      j.targetAngle = 0;                  // (para dobradiças)
      j.part = p;
      j.parent = parent;
      joints.push(j);
    });

    // Motores de equilíbrio: mantêm quadril e peito "em pé" (presos ao chão, que não se mexe)
    const pelvisUpright = makeMotor(ground, P.pelvis.body, 2);
    const chestUpright = makeMotor(ground, P.chest.body, 2);

    // "Sola grudenta": prende cada pé no chão enquanto ele está apoiado (força máxima de 500 N)
    const pinBase = new CANNON.Body({ mass: 0 }); // ponto fixo no mundo (sem forma)
    world.addBody(pinBase);
    const footPins = {};
    ['L', 'R'].forEach(function (side) {
      const sole = new CANNON.Vec3(0, -0.035, 0.02);
      const constraint = new CANNON.PointToPointConstraint(P['foot' + side].body, sole, pinBase, new CANNON.Vec3(), 500);
      constraint.disable();
      world.addConstraint(constraint);
      footPins[side] = { constraint: constraint, sole: sole, on: false };
    });

    // ============================================================
    // 4. A MALHA VISUAL (a "pele") PRESA AO ESQUELETO
    // ============================================================
    const visual = buildSkinnedMesh(THREE, parts, opts.x, groundY, opts.z, opts.facing);
    const group = new THREE.Group();
    group.add(visual.mesh);

    // Modo de depuração: mostra colisores (verde) e esqueleto
    const debugGroup = new THREE.Group();
    debugGroup.visible = false;
    const debugMat = new THREE.MeshBasicMaterial({ color: '#4cff7a', wireframe: true, depthTest: false, transparent: true, opacity: 0.8 });
    parts.forEach(function (p) {
      const geo = p.sphere
        ? new THREE.SphereGeometry(p.sphere, 12, 8)
        : new THREE.BoxGeometry(p.box[0] * 2, p.box[1] * 2, p.box[2] * 2);
      const m = new THREE.Mesh(geo, debugMat);
      m.renderOrder = 10;
      debugGroup.add(m);
      p.debugMesh = m;
    });
    const skeletonHelper = new THREE.SkeletonHelper(visual.mesh);
    skeletonHelper.material.depthTest = false;
    skeletonHelper.renderOrder = 11;
    debugGroup.add(skeletonHelper);
    group.add(debugGroup);

    // ============================================================
    // 5. O "CÉREBRO": FICAR DE PÉ, DAR PASSOS, CAIR, LEVANTAR
    // ============================================================
    const STATES = { STANDING: 'Standing', STEPPING: 'Stepping', FALLEN: 'Fallen', GETTING_UP: 'Getting up' };
    let state = STATES.STANDING;
    let stateTime = 0;
    let stillTime = 0;
    let airTime = 0;
    let step = null;       // passo em andamento
    let strength = 1;      // força dos músculos (1 = normal, perto de 0 = mole)
    let getUpFrom = 0;
    let lookYaw = 0;
    let lookPitch = 0;
    let time = 0;
    let touching = false;  // o jogador está encostado nele?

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

    function setTarget(name, x, y, z) {
      const j = P[name].joint;
      if (j.type === 'hinge') j.targetAngle = x;
      else j.target.setFromEuler(x, y || 0, z || 0, 'YXZ');
    }

    // Pose de pé (com respiração); a perna que dá o passo dobra
    function updatePose() {
      const breath = Math.sin(time * 1.7);
      setTarget('spine', 0.01 * breath, 0, 0);
      setTarget('chest', -0.02 * breath, 0, 0);
      setTarget('head', lookPitch, lookYaw, 0);
      [1, -1].forEach(function (s) {
        const L = s > 0 ? 'L' : 'R';
        const sway = Math.sin(time * 0.9 + s) * 0.03;
        setTarget('upperArm' + L, -0.06 + sway, 0, 0.07 * s);
        setTarget('forearm' + L, -0.25);
        const lifting = step && step.side === L && step.t < 0.75;
        setTarget('thigh' + L, lifting ? -0.55 : -0.03, 0, 0.02 * s);
        setTarget('shin' + L, lifting ? 1.0 : 0.06);
        setTarget('foot' + L, lifting ? -0.35 : -0.03);
      });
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

    // Músculo: gira a junta em direção à pose desejada, com a força que ele tem
    function driveJoint(j, power) {
      const a = j.parent.body;
      const b = j.part.body;
      if (j.type === 'cone') {
        a.quaternion.mult(j.target, qA);   // orientação desejada
        b.quaternion.conjugate(qB);
        qA.mult(qB, qC);                   // quanto falta girar
        if (qC.w < 0) { qC.x = -qC.x; qC.y = -qC.y; qC.z = -qC.z; qC.w = -qC.w; }
        const sn = Math.sqrt(qC.x * qC.x + qC.y * qC.y + qC.z * qC.z);
        const k = sn > 1e-6 ? (2 * Math.atan2(sn, qC.w)) / sn : 2;
        v1.set(qC.x * k * MUSCLE_SPEED, qC.y * k * MUSCLE_SPEED, qC.z * k * MUSCLE_SPEED);
        const speed = v1.length();
        if (speed > MAX_TURN) v1.scale(MAX_TURN / speed, v1);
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
        runMotor(j.motors[0], v1, clamp(speed, -MAX_TURN, MAX_TURN), force);
      }
    }

    // Quanto uma parte está inclinada (0 = em pé, 1.57 = deitada)
    function tilt(body) {
      body.quaternion.vmult(UP, v1);
      return Math.acos(clamp(v1.y, -1, 1));
    }

    // Equilíbrio: gira a parte de volta para "em pé", com força até "force"
    function keepUpright(motors, body, force) {
      body.quaternion.vmult(UP, v1);
      // eixo para girar: de "cima do corpo" para "cima do mundo"
      runMotor(motors[0], AXIS_X, -v1.z * 6, force);
      runMotor(motors[1], AXIS_Z, v1.x * 6, force);
    }

    // Força numa parte para levar até um ponto (como uma mola)
    function pull(body, x, y, z, k, d, useY) {
      body.force.x += k * (x - body.position.x) - d * body.velocity.x;
      body.force.z += k * (z - body.position.z) - d * body.velocity.z;
      if (useY) body.force.y += k * (y - body.position.y) - d * body.velocity.y;
    }

    // Direção "para a esquerda dele" (pelo quadril)
    function hipsLeft() {
      P.pelvis.body.quaternion.vmult(AXIS_X, v2);
      const len = Math.hypot(v2.x, v2.z) || 1;
      return { x: v2.x / len, z: v2.z / len };
    }

    function setState(next) {
      state = next;
      stateTime = 0;
      stillTime = 0;
      step = null;
      unplant('L');
      unplant('R');
    }

    // Pé plantado: fica preso no chão (como a sola do sapato), até um limite de força.
    // Solta quando ele dá um passo, quando cai, ou se for arrastado com muita força.
    function plantFoot(side, foot) {
      const pin = footPins[side];
      if (foot.position.y - groundY > 0.08) { unplant(side); return; }
      foot.quaternion.vmult(pin.sole, v1);
      v1.vadd(foot.position, v1); // ponto da sola no mundo
      if (!pin.on || v1.distanceTo(pin.constraint.pivotB) > 0.12) {
        pin.constraint.pivotB.copy(v1);
        pin.constraint.enable();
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

    // O jogador empurrando: andando = empurrão leve (ele dá passos); correndo = tranco (ele cai)
    function playerPush(player) {
      if (state !== STATES.STANDING && state !== STATES.STEPPING) { touching = false; return; }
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
        if (!touching && speed > SHOVE_SPEED) {
          // tranco: o tronco é jogado para trás
          [[P.chest, 0.55], [P.spine, 0.4], [P.pelvis, 0.25]].forEach(function (pair) {
            pair[0].body.velocity.x += nx * speed * pair[1];
            pair[0].body.velocity.z += nz * speed * pair[1];
          });
        }
      });
      touching = touchedNow;
    }

    // Um passo da física
    function think(dt) {
      time += dt;
      stateTime += dt;
      const pel = P.pelvis.body;
      const chest = P.chest.body;
      const fL = P.footL.body;
      const fR = P.footR.body;
      const height = pel.position.y - groundY;
      const feetX = (fL.position.x + fR.position.x) / 2;
      const feetZ = (fL.position.z + fR.position.z) / 2;
      const footLow = Math.min(fL.position.y, fR.position.y) - groundY;
      const grounded = footLow < 0.12;
      airTime = grounded ? 0 : airTime + dt;
      // "Ponto de captura": para onde o corpo está indo (posição + velocidade)
      const captureX = pel.position.x + pel.velocity.x * 0.3;
      const captureZ = pel.position.z + pel.velocity.z * 0.3;
      const offX = captureX - feetX;
      const offZ = captureZ - feetZ;
      const offset = Math.hypot(offX, offZ);
      const chestTilt = tilt(chest);
      let upright = 0; // força do "ficar em pé" neste passo

      updatePose();

      if (flags.noBrain) {
        // (teste) sem cérebro: só músculos
      } else if (state === STATES.STANDING || state === STATES.STEPPING) {
        // ----- Em pé (ou dando um passo) -----
        strength = Math.min(1, strength + dt * 2);

        if (chestTilt > 0.8 || height < 0.6 || offset > 0.6 || airTime > 0.6) {
          setState(STATES.FALLEN); // perdeu o equilíbrio!
        } else {
          upright = 1;
          // As pernas seguram o quadril na altura certa (empurrando os pés contra o chão)
          let lift = 2500 * (STAND_HEIGHT - height) - 300 * pel.velocity.y;
          lift = clamp(lift, 0, totalMass * 9.82 * 1.5);
          // Equilíbrio: puxa o quadril para cima dos pés
          const bx = 1200 * (feetX - pel.position.x) - 200 * pel.velocity.x;
          const bz = 1200 * (feetZ - pel.position.z) - 200 * pel.velocity.z;
          pel.force.x += bx; pel.force.y += lift; pel.force.z += bz;
          // ... e a mesma força volta nos pés de apoio (o chão segura)
          const stance = step ? [step.side === 'L' ? fR : fL] : [fL, fR];
          stance.forEach(function (f) {
            f.force.x -= bx / stance.length;
            f.force.y -= lift / stance.length;
            f.force.z -= bz / stance.length;
          });

          // Empurrado para longe dos pés? Dá um passo!
          if (!step && offset > 0.14 && grounded) {
            const left = hipsLeft();
            const side = (offX * left.x + offZ * left.z) > 0 ? 'L' : 'R';
            const foot = side === 'L' ? fL : fR;
            const s = side === 'L' ? 1 : -1;
            unplant(side);
            step = {
              side: side,
              t: 0,
              fromX: foot.position.x,
              fromZ: foot.position.z,
              toX: captureX + offX * 0.25 + left.x * 0.11 * s,
              toZ: captureZ + offZ * 0.25 + left.z * 0.11 * s,
            };
            state = STATES.STEPPING;
          }
        }

        if (state !== STATES.FALLEN) {
          if (!step || step.side !== 'L') plantFoot('L', fL);
          if (!step || step.side !== 'R') plantFoot('R', fR);
        }

        if (step) {
          step.t += dt / 0.32;
          const foot = step.side === 'L' ? fL : fR;
          const t = Math.min(1, step.t);
          const x = step.fromX + (step.toX - step.fromX) * t;
          const z = step.fromZ + (step.toZ - step.fromZ) * t;
          const y = groundY + 0.035 + Math.sin(Math.PI * t) * 0.14;
          pull(foot, x, y, z, 700, 25, true);
          if (step.t >= 1) {
            step = null;
            state = STATES.STANDING;
          }
        }
      } else if (state === STATES.FALLEN) {
        // ----- Caído: fica mole como um boneco de pano -----
        strength = Math.max(LIMP, strength - dt * 6);
        stillTime = pel.velocity.length() < 0.4 ? stillTime + dt : 0;
        if (stateTime > 2.5 && stillTime > 1.0) {
          getUpFrom = height;
          setState(STATES.GETTING_UP);
        }
      } else if (state === STATES.GETTING_UP) {
        // ----- Levantando -----
        const r = Math.min(1, stateTime / 2.0);
        const e = smoothstep(0, 1, r);
        strength = LIMP + (1 - LIMP) * e;
        upright = e;
        // puxa os pés para baixo do quadril
        const left = hipsLeft();
        pull(fL, pel.position.x + left.x * 0.1, 0, pel.position.z + left.z * 0.1, 250 * e, 20, false);
        pull(fR, pel.position.x - left.x * 0.1, 0, pel.position.z - left.z * 0.1, 250 * e, 20, false);
        // ergue o quadril
        const goal = getUpFrom + (STAND_HEIGHT - getUpFrom) * e;
        const lift = clamp(totalMass * 9.82 * 0.8 * e + 1500 * (goal - height) - 500 * pel.velocity.y, 0, totalMass * 9.82 * 1.3);
        pel.force.y += lift * 0.7;
        chest.force.y += lift * 0.3;
        if (r >= 1 && chestTilt < 0.35 && height > 0.82) setState(STATES.STANDING);
        else if (stateTime > 5) setState(STATES.FALLEN); // não deu: tenta de novo
      }

      // Equilíbrio do tronco (desligado quando caído)
      keepUpright(pelvisUpright, pel, 120 * upright);
      keepUpright(chestUpright, chest, 80 * upright);

      // Músculos
      joints.forEach(function (j) {
        driveJoint(j, flags.noMuscles ? 0 : strength);
      });
    }

    // ============================================================
    // 6. A CADA QUADRO DO JOGO
    // ============================================================
    let acc = 0;
    const tmpQ = new THREE.Quaternion();

    function update(dt, player, playerGroundY) {
      const dist = Math.hypot(player.x - P.pelvis.body.position.x, player.z - P.pelvis.body.position.z);
      if (dist > SLEEP_DISTANCE) { // muito longe: a física dele descansa
        acc = 0;
        return;
      }

      // Olha para o jogador quando ele chega perto
      let wantYaw = 0;
      let wantPitch = 0;
      if ((state === STATES.STANDING || state === STATES.STEPPING) && dist < 9) {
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

      // Quantos passos de física cabem neste quadro
      acc = Math.min(acc + dt, STEP * 8);
      const steps = Math.floor(acc / STEP);
      acc -= steps * STEP;
      for (let i = 0; i < steps; i++) {
        think(STEP);
        playerPush(player);
        world.step(STEP);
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
          // posição e giro "em relação ao pai"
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
        }
      });
    }
    syncVisual();

    return {
      group: group,
      update: update,
      blockers: blockers, // o jogo usa para o jogador esbarrar nele
      setDebug: function (on) { debugGroup.visible = on; syncVisual(); },
      // Um "empurrão" no peito (usado nos testes)
      push: function (x, y, z) {
        P.chest.body.velocity.x += x;
        P.chest.body.velocity.y += y;
        P.chest.body.velocity.z += z;
      },
      info: function () {
        return {
          state: state,
          bones: parts.length,
          colliders: parts.length,
          joints: joints.length,
          triangles: visual.triangles,
          height: P.pelvis.body.position.y - groundY,
          tilt: tilt(P.chest.body),
          x: P.pelvis.body.position.x,
          z: P.pelvis.body.position.z,
        };
      },
    };
  }

  // ============================================================
  // A MALHA VISUAL: um aldeão de túnica, com rosto, cabelo e botas.
  // Cada pedaço é preso a um osso; perto das juntas, a pele é dividida
  // entre dois ossos, para dobrar suave (sem "rachar").
  // ============================================================
  function buildSkinnedMesh(THREE, parts, x, y, z, facing) {
    const index = {};
    parts.forEach(function (p) { index[p.name] = p.index; });

    const COLORS = {
      skin: '#d9a07a', tunic: '#56663a', belt: '#3a2817', pants: '#4b4034',
      boots: '#2e2219', hair: '#3b2a1c', eyes: '#1b1410',
    };
    const pieces = [];
    function add(geo, color, weights) { pieces.push({ geo: geo, color: new THREE.Color(COLORS[color]), weights: weights }); }
    const one = function (bone) { return function () { return [[index[bone], 1]]; }; };
    const half = function (a, b) { return function () { return [[index[a], 0.5], [index[b], 0.5]]; }; };
    // Pedaço vertical (braço/perna): divide o peso com o pai em cima e o filho embaixo
    function limb(bone, parent, topY, child, bottomY) {
      return function (vx, vy) {
        const wp = parent ? 0.5 * smoothstep(topY - 0.05, topY, vy) : 0;
        const wc = child ? 0.5 * (1 - smoothstep(bottomY, bottomY + 0.05, vy)) : 0;
        const w = [[index[bone], 1 - wp - wc]];
        if (wp) w.push([index[parent], wp]);
        if (wc) w.push([index[child], wc]);
        return w;
      };
    }

    // ----- Tronco (túnica): uma peça só, dividida entre quadril, barriga e peito -----
    const profile = [
      [0.0, 0.86], [0.15, 0.84], [0.165, 0.9], [0.17, 0.98], [0.158, 1.06], [0.15, 1.14], [0.158, 1.24],
      [0.18, 1.34], [0.19, 1.42], [0.178, 1.48], [0.14, 1.52], [0.07, 1.545], [0.0, 1.55],
    ].map(function (p) { return new THREE.Vector2(p[0], p[1]); });
    const torso = new THREE.LatheGeometry(profile, 28);
    torso.scale(1, 1, 0.62);
    add(torso, 'tunic', function (vx, vy) {
      const wPelvis = 1 - smoothstep(0.99, 1.09, vy);
      const wChest = smoothstep(1.19, 1.29, vy);
      const w = [];
      if (wPelvis > 0) w.push([index.pelvis, wPelvis]);
      if (1 - wPelvis - wChest > 0) w.push([index.spine, 1 - wPelvis - wChest]);
      if (wChest > 0) w.push([index.chest, wChest]);
      return w;
    });
    const belt = new THREE.TorusGeometry(0.163, 0.022, 6, 28);
    belt.rotateX(Math.PI / 2);
    belt.scale(1, 1, 0.64);
    belt.translate(0, 0.985, 0);
    add(belt, 'belt', one('pelvis'));

    // ----- Pescoço e cabeça -----
    add(new THREE.CylinderGeometry(0.052, 0.058, 0.13, 16, 2, true).translate(0, 1.565, 0), 'skin', limb('head', 'chest', 1.53, null, 0));
    const head = new THREE.SphereGeometry(0.115, 28, 20);
    head.scale(1, 1.1, 1.02);
    head.translate(0, 1.67, 0);
    add(head, 'skin', one('head'));
    const hair = new THREE.SphereGeometry(0.123, 28, 12, 0, Math.PI * 2, 0, Math.PI * 0.55);
    hair.rotateX(-0.3);
    hair.scale(1, 1.1, 1.03);
    hair.translate(0, 1.672, -0.006);
    add(hair, 'hair', one('head'));
    add(new THREE.ConeGeometry(0.018, 0.045, 8).rotateX(Math.PI / 2).translate(0, 1.655, 0.12), 'skin', one('head'));
    [1, -1].forEach(function (s) {
      add(new THREE.SphereGeometry(0.015, 10, 8).translate(0.042 * s, 1.685, 0.103), 'eyes', one('head'));
      add(new THREE.SphereGeometry(0.028, 10, 8).scale(0.45, 1, 0.75).translate(0.117 * s, 1.67, -0.005), 'skin', one('head'));
    });

    // ----- Braços e pernas -----
    [1, -1].forEach(function (s) {
      const L = s > 0 ? 'L' : 'R';
      // braço
      add(new THREE.SphereGeometry(0.07, 16, 12).translate(0.215 * s, 1.455, 0), 'tunic', half('chest', 'upperArm' + L));
      add(new THREE.CylinderGeometry(0.058, 0.05, 0.3, 18, 6, true).translate(0.24 * s, 1.33, 0), 'tunic', limb('upperArm' + L, 'chest', 1.47, 'forearm' + L, 1.19));
      add(new THREE.SphereGeometry(0.05, 14, 10).translate(0.245 * s, 1.19, 0), 'tunic', half('upperArm' + L, 'forearm' + L));
      add(new THREE.CylinderGeometry(0.046, 0.04, 0.27, 18, 6, true).translate(0.25 * s, 1.055, 0), 'skin', limb('forearm' + L, 'upperArm' + L, 1.19, null, 0));
      add(new THREE.SphereGeometry(0.05, 14, 10).scale(0.75, 1.3, 0.55).translate(0.252 * s, 0.885, 0.005), 'skin', one('forearm' + L));
      // perna
      add(new THREE.CylinderGeometry(0.078, 0.06, 0.42, 18, 8, true).translate(0.09 * s, 0.71, 0), 'pants', limb('thigh' + L, 'pelvis', 0.925, 'shin' + L, 0.5));
      add(new THREE.SphereGeometry(0.062, 14, 10).translate(0.09 * s, 0.5, 0.005), 'pants', half('thigh' + L, 'shin' + L));
      add(new THREE.CylinderGeometry(0.058, 0.053, 0.2, 18, 4, true).translate(0.09 * s, 0.395, 0), 'pants', limb('shin' + L, 'thigh' + L, 0.5, null, 0));
      add(new THREE.CylinderGeometry(0.057, 0.05, 0.23, 18, 4).translate(0.09 * s, 0.19, 0), 'boots', limb('shin' + L, null, 0, 'foot' + L, 0.08));
      add(new THREE.BoxGeometry(0.11, 0.08, 0.26, 3, 2, 6).translate(0.09 * s, 0.04, 0.045), 'boots', one('foot' + L));
    });

    // ----- Junta tudo numa malha só, com pesos dos ossos -----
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
        const w = p.weights(pos.getX(i), pos.getY(i), pos.getZ(i)).slice(0, 4);
        let sum = 0;
        w.forEach(function (e) { sum += e[1]; });
        w.forEach(function (e, k) { skinIndex[v * 4 + k] = e[0]; skinWeight[v * 4 + k] = e[1] / sum; });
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
    const place = new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), facing),
      new THREE.Vector3(1, 1, 1)
    );
    geo.applyMatrix4(place);

    // ----- O esqueleto (rig): um osso por parte, com a mesma hierarquia -----
    const bones = parts.map(function (p) {
      const bone = new THREE.Bone();
      bone.name = p.name;
      return bone;
    });
    const rot = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), facing);
    const inv = rot.clone().invert();
    parts.forEach(function (p, i) {
      const world = new THREE.Vector3(p.center[0], p.center[1], p.center[2]).applyMatrix4(place);
      if (!p.parent) {
        bones[i].position.copy(world);
        bones[i].quaternion.copy(rot);
      } else {
        const parent = parts.find(function (q) { return q.name === p.parent; });
        const parentWorld = new THREE.Vector3(parent.center[0], parent.center[1], parent.center[2]).applyMatrix4(place);
        bones[i].position.copy(world.sub(parentWorld).applyQuaternion(inv));
        bones[index[p.parent]].add(bones[i]);
      }
    });

    const material = new THREE.MeshLambertMaterial({ vertexColors: true });
    const mesh = new THREE.SkinnedMesh(geo, material);
    mesh.add(bones[0]);
    mesh.updateMatrixWorld(true);
    mesh.bind(new THREE.Skeleton(bones));
    mesh.frustumCulled = false; // ele se mexe muito: sempre desenha

    return { mesh: mesh, bones: bones, triangles: indexCount / 3 };
  }

  window.Ashes = window.Ashes || {};
  window.Ashes.createNPC = createNPC;
})();
