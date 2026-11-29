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

    // Faz um motor girar B (em relação a A) em volta de "axis", na velocidade "speed", com força até "force"
    function runMotor(eq, axis, speed, force) {
      eq.axisA.copy(axis);
      eq.axisB.copy(axis);
      eq.targetVelocity = -speed;
      eq.maxForce = force;
      eq.minForce = -force;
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
      world.addConstraint(j.type === 'cone'
        ? new CANNON.ConeTwistConstraint(parent.body, p.body, { pivotA: pivotA, pivotB: pivotB, axisA: axis, axisB: axis.clone(), angle: j.swing, twistAngle: j.twist })
        : new CANNON.HingeConstraint(parent.body, p.body, { pivotA: pivotA, pivotB: pivotB, axisA: axis, axisB: axis.clone() }));
      j.motors = makeMotor(parent.body, p.body, j.type === 'cone' ? 3 : 1);
      j.target = new CANNON.Quaternion(); // pose que o músculo quer (em relação ao "pai")
      j.targetAngle = 0;                  // (para dobradiças)
      j.part = p;
      j.parent = parent;
      j.region = p.region;
      joints.push(j);
    });

    // Motores do "senso de equilíbrio": giram quadril e peito (presos ao chão, que não se mexe)
    const pelvisHelp = makeMotor(ground, P.pelvis.body, 2);
    const chestHelp = makeMotor(ground, P.chest.body, 2);

    // "Sola grudenta": prende cada pé apoiado no chão (até 500 N), como o atrito do sapato
    const pinBase = new CANNON.Body({ mass: 0 });
    world.addBody(pinBase);
    const footPins = {};
    ['L', 'R'].forEach(function (side) {
      const sole = new CANNON.Vec3(0, -P['foot' + side].box[1], 0.02);
      const constraint = new CANNON.PointToPointConstraint(P['foot' + side].body, sole, pinBase, new CANNON.Vec3(), 500);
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
    const PHASES = { ROLL: 'rolling over', PUSH_UP: 'hands and knees', KNEEL: 'kneeling', RISE: 'standing up' };
    let state = STATES.STANDING;
    let phase = null;
    let stateTime = 0;
    let phaseTime = 0;
    let stillTime = 0;
    let airTime = 0;
    let restTime = 2.5;     // quanto tempo fica no chão antes de tentar levantar
    let attempts = 0;
    let rollSide = 1;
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
    const flatBack = new CANNON.Vec3();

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
        // Caindo: estende os braços para frente para se proteger
        const protect = stateTime < 0.8;
        setTarget('spine', 0.1, 0, 0);
        setTarget('chest', 0.1, 0, 0);
        setTarget('head', protect ? 0.35 : 0, 0, 0);
        [1, -1].forEach(function (s) {
          const side = s > 0 ? 'L' : 'R';
          setTarget('upperArm' + side, protect ? -1.2 : -0.3, 0, (protect ? 0.3 : 0.2) * s);
          setTarget('forearm' + side, protect ? -0.3 : -0.4);
          setTarget('thigh' + side, -0.2, 0, 0.05 * s);
          setTarget('shin' + side, 0.3);
          setTarget('foot' + side, 0);
        });
      } else if (state === STATES.RECOVERING) {
        if (phase === PHASES.ROLL) {
          // Para rolar: dobra a perna e passa o braço do lado de cima por cima do corpo
          const top = rollSide > 0 ? 'R' : 'L';
          const bottom = rollSide > 0 ? 'L' : 'R';
          const across = rollSide > 0 ? 1 : -1; // braço de cima cruza para o lado da rolagem
          setTarget('spine', 0.2, 0.25 * rollSide, 0);
          setTarget('chest', 0.15, 0.25 * rollSide, 0);
          setTarget('head', 0.3, 0.6 * rollSide, 0);
          setTarget('upperArm' + top, -1.5, 0, 0.7 * across);
          setTarget('forearm' + top, -0.3);
          setTarget('upperArm' + bottom, -0.4, 0, 0.6 * across);
          setTarget('forearm' + bottom, -0.5);
          setTarget('thigh' + top, -1.2, 0, 0.2 * across);
          setTarget('shin' + top, 1.4);
          setTarget('thigh' + bottom, -0.2, 0, 0);
          setTarget('shin' + bottom, 0.3);
          setTarget('foot' + top, 0);
          setTarget('foot' + bottom, 0);
        } else if (phase === PHASES.PUSH_UP) {
          // De quatro: braços esticados para o chão, joelhos dobrados embaixo do corpo
          setTarget('spine', 0, 0, 0);
          setTarget('chest', 0, 0, 0);
          setTarget('head', -0.5, 0, 0);
          [1, -1].forEach(function (s) {
            const side = s > 0 ? 'L' : 'R';
            setTarget('upperArm' + side, -1.45, 0, 0.1 * s);
            setTarget('forearm' + side, -0.1);
            setTarget('thigh' + side, -1.5, 0, 0.05 * s);
            setTarget('shin' + side, 1.9);
            setTarget('foot' + side, 0.5);
          });
        } else {
          // Ajoelhado (um pé à frente) e depois de pé
          const k = phase === PHASES.RISE ? smoothstep(0, 1, phaseTime / phaseLength(0.9)) : 0;
          setTarget('spine', 0.2 * (1 - k), 0, 0);
          setTarget('chest', 0.1 * (1 - k), 0, 0);
          setTarget('head', 0, 0, 0);
          [1, -1].forEach(function (s) {
            const side = s > 0 ? 'L' : 'R';
            const front = side === 'L';
            setTarget('upperArm' + side, -0.6 + 0.54 * k, 0, 0.1 * s);
            setTarget('forearm' + side, -0.7 + 0.45 * k);
            setTarget('thigh' + side, (front ? -1.45 : -0.15) * (1 - k) - 0.03 * k, 0, 0.04 * s);
            setTarget('shin' + side, (front ? 1.45 : 1.65) * (1 - k) + 0.06 * k);
            setTarget('foot' + side, (front ? 0 : 0.6) * (1 - k));
          });
        }
      }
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

    // Equilíbrio do tronco: gira a parte de volta para "em pé", com força até "force".
    // "soft" = [a, b]: só ajuda quando a inclinação passa de "a" (força total em "b").
    // Assim, respirar, balançar e tombar com um golpe continuam livres e naturais.
    function keepUpright(motors, b, force, soft) {
      if (soft) force *= smoothstep(soft[0], soft[1], tilt(b));
      b.quaternion.vmult(UP, v1);
      runMotor(motors[0], AXIS_X, -v1.z * 6, force);
      runMotor(motors[1], AXIS_Z, v1.x * 6, force);
    }

    // De quatro: deixa as costas retas (cabeça para "target", na horizontal) e o peito virado para o chão
    function flattenTorso(motors, b, target, force) {
      b.quaternion.vmult(UP, v1);       // para onde aponta a cabeça
      b.quaternion.vmult(AXIS_Z, v2);   // para onde aponta o peito
      // giro = (cabeça → horizontal) + (peito → chão)
      const ax = 6 * (v1.y * target.z - v1.z * target.y) + 4 * v2.z;
      const az = 6 * (v1.x * target.y - v1.y * target.x) - 4 * v2.x;
      runMotor(motors[0], AXIS_X, ax, force);
      runMotor(motors[1], AXIS_Z, az, force);
    }

    // Força numa parte para levar até um ponto (como uma mola)
    function pull(b, x, y, z, k, d, useY) {
      b.force.x += k * (x - b.position.x) - d * b.velocity.x;
      b.force.z += k * (z - b.position.z) - d * b.velocity.z;
      if (useY) b.force.y += k * (y - b.position.y) - d * b.velocity.y;
    }

    // Ergue uma parte até uma altura (ajuda para levantar), com força até "max"
    function lift(b, height, k, d, max) {
      b.force.y += clamp(k * (groundY + height - b.position.y) - d * b.velocity.y, 0, max);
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
      step = null;
      unplant('L');
      unplant('R');
      if (next === STATES.FALLEN) {
        fallReason = reason || '';
        impactChecked = false;
        attempts = 0;
      }
    }

    function setPhase(next) {
      phase = next;
      phaseTime = 0;
    }

    // Ferido demora mais para levantar
    function phaseLength(base) {
      return base / (0.45 + 0.55 * averageHealth());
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
          pull(foot,
            step.fromX + (step.toX - step.fromX) * t,
            groundY + P.footL.box[1] + Math.sin(Math.PI * t) * 0.14,
            step.fromZ + (step.toZ - step.fromZ) * t,
            700, 25, true);
          if (step.t >= 1) step = null;
        }
      } else if (state === STATES.FALLEN || state === STATES.DOWNED) {
        // Caído: mole como um boneco de pano (os braços ainda tentam proteger no começo)
        strength = Math.max(LIMP, strength - dt * 4);
        musclePower = stateTime < 0.8 ? Math.max(strength, 0.35) : strength;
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
            setState(STATES.RECOVERING);
            setPhase(chestFacingUp() > 0.3 ? PHASES.ROLL : PHASES.PUSH_UP); // depende de como caiu!
            rollSide = Math.random() < 0.5 ? 1 : -1;
            restTime = 2.5;
          }
        } else if (state === STATES.DOWNED && legsHealth() > 0.35 && health.head > 20 && stateTime > 2) {
          setState(STATES.FALLEN);
          restTime = 0.5;
        }
      } else if (state === STATES.RECOVERING) {
        // 6. RECUPERAÇÃO PROCEDURAL: as etapas dependem da posição do corpo
        const e = smoothstep(0, 1, Math.min(1, stateTime / 0.6));
        strength = LIMP + (1 - LIMP) * e;
        musclePower = strength;
        const facing = chestFacingUp();
        const W = M * 9.82;
        const sy = body.L.sy;

        if (phase === PHASES.ROLL) {
          // Gira em volta da própria coluna até ficar de bruços
          P.chest.body.quaternion.vmult(UP, v2);
          runMotor(chestHelp[0], v2, 2.5 * rollSide, 1.2 * M);
          runMotor(chestHelp[1], AXIS_X, 0, 0);
          P.pelvis.body.quaternion.vmult(UP, v2);
          runMotor(pelvisHelp[0], v2, 2.5 * rollSide, 1.0 * M);
          runMotor(pelvisHelp[1], AXIS_X, 0, 0);
          if (facing < -0.6) setPhase(PHASES.PUSH_UP);
          else if (phaseTime > phaseLength(2.5)) { rollSide = -rollSide; phaseTime = 0; attempts++; }
        } else if (phase === PHASES.PUSH_UP) {
          // Apoia mãos e joelhos e ergue o corpo do chão, com as costas retas (paralelas ao chão)
          const k = smoothstep(0, 1, phaseTime / phaseLength(0.9));
          pel.quaternion.vmult(UP, v2); // direção da cabeça, deitada no chão
          const hx = v2.x;
          const hz = v2.z;
          const hl = Math.hypot(hx, hz) || 1;
          flatBack.set(hx / hl, 0, hz / hl);
          flattenTorso(chestHelp, chest, flatBack, 1.4 * M * e);
          flattenTorso(pelvisHelp, pel, flatBack, 1.4 * M * e);
          aligned = true;
          lift(chest, (0.25 + 0.4 * k) * sy, 20 * M, 3 * M, 0.45 * W);
          lift(pel, (0.2 + 0.35 * k) * sy, 20 * M, 3 * M, 0.4 * W);
          if (chest.position.y - groundY > 0.5 * sy && height > 0.45 * sy && phaseTime > 0.5) setPhase(PHASES.KNEEL);
          else if (facing > 0.6 && phaseTime > 0.4) setPhase(PHASES.ROLL); // virou de costas de novo
        } else if (phase === PHASES.KNEEL) {
          // Endireita o tronco, ajoelhado com um pé à frente
          const k = smoothstep(0, 1, phaseTime / phaseLength(0.8));
          upright = k;
          lift(chest, (0.65 + 0.45 * k) * sy, 20 * M, 3 * M, 0.5 * W);
          lift(pel, (0.5 + 0.1 * k) * sy, 20 * M, 3 * M, 0.5 * W);
          if (k >= 1 && chestTilt < 0.45) setPhase(PHASES.RISE);
        } else if (phase === PHASES.RISE) {
          // Estica as pernas e fica de pé, com os pés embaixo do quadril
          const k = smoothstep(0, 1, phaseTime / phaseLength(0.9));
          upright = 1;
          const goal = 0.6 * sy + (STAND - 0.6 * sy) * k;
          lift(pel, goal, 30 * M, 5 * M, 1.1 * W);
          lift(chest, goal + 0.4 * sy, 10 * M, 2 * M, 0.25 * W);
          const left = hipsLeft();
          pull(fL, pel.position.x + left.x * body.L.hipX, 0, pel.position.z + left.z * body.L.hipX, 6 * M * k, 0.4 * M, false);
          pull(fR, pel.position.x - left.x * body.L.hipX, 0, pel.position.z - left.z * body.L.hipX, 6 * M * k, 0.4 * M, false);
          if (k >= 1 && height > STAND * 0.9 && chestTilt < 0.3) {
            setState(STATES.STANDING);
            stability = 55;
          }
        }
        // Demorou demais: cai de novo e tenta outra vez
        if (state === STATES.RECOVERING && (stateTime > phaseLength(9) || attempts > 2)) {
          setState(STATES.FALLEN, 'failed to get up');
          restTime = 1.5;
        }
      }

      // Equilíbrio do tronco (no rolamento e de quatro, os motores já foram usados acima)
      if (flags.noHelp) upright = 0; // (teste) sem ajuda de equilíbrio
      if (!aligned && !(state === STATES.RECOVERING && phase === PHASES.ROLL)) {
        const standing = state === STATES.STANDING;
        keepUpright(pelvisHelp, pel, 1.7 * M * upright, standing ? [0.06, 0.3] : null);
        keepUpright(chestHelp, chest, 1.15 * M * upright, standing ? [0.35, 0.7] : null);
      }

      // Músculos: força geral × ferimento e susto de cada região (o tronco afrouxa na bambeada)
      const torsoShake = 1 - 0.6 * Math.min(1, wobble / 0.4);
      joints.forEach(function (j) {
        const shake = j.region === 'torso' || j.part.kind === 'thigh' ? torsoShake : 1;
        driveJoint(j, flags.noMuscles ? 0 : musclePower * regionPower(j.region) * shake);
      });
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
