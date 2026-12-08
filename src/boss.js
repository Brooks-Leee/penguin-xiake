'use strict';
/* 心魔：黑化的企鹅侠客，盘腿坐在芦苇荡的大树下。出招前地上亮起红色范围，红色填满那一下落刀 */
function makeBoss(K) {
  const { W, P, rnd } = K;
  const AR = W.arena, SEAT = W.seat, KS = 1.3, MAXP = 100, HALF = Math.PI / 2;
  const FIGHT = new Set(['wake', 'stalk', 'atk', 'broken', 'rage']);
  // 剑的几个架势：rel 相对朝向（0 右、π/2 前、π 左），px/pz 握点偏移，back 竖劈时的肩宽，elev 仰角
  const POSE = {
    sit: { rel: HALF, px: 0, pz: 0.55, y: 0.3, back: 0, elev: -1.42 },
    idle: { rel: 0.95, px: 0, pz: 0.05, y: 0.58, back: 0, elev: -0.38 },
    guard: { rel: 2.3, px: -0.25, pz: 0.3, y: 0.72, back: 0, elev: 0.9 },
    recoil: { rel: HALF - 0.35, px: 0, pz: -0.1, y: 0.74, back: 0.2, elev: 1.75 },
    kneel: { rel: HALF, px: 0, pz: 0.5, y: 0.34, back: 0, elev: -1.42 },
    raise: { rel: HALF, px: 0, pz: 0.12, y: 0.95, back: 0.05, elev: HALF + 0.05 },
  };
  const tele = (s) => s * (B.p2 ? 0.8 : 1);
  // 招式：kind 0 圆、1 扇、2 长条；post 是被完美格挡时涨的架势
  const HITS = {
    sweep: () => [{ kind: 1, r: 3.3, half: 1.2, tele: tele(0.82), dmg: 22, post: 26, swing: 1, lunge: 1.6 }],
    combo: () => {
      const a = [], n = B.p2 ? 3 : 2;
      for (let i = 0; i < n; i++) a.push(i === 2 ? { kind: 1, r: 3.4, half: 0.5, tele: tele(0.5), dmg: 18, post: 24, chop: true, lunge: 1.4 }
        : { kind: 1, r: 3.0, half: 0.95, tele: tele(i ? 0.46 : 0.68), dmg: 15, post: 18, swing: i % 2 ? -1 : 1, lunge: 1.2 });
      return a;
    },
    thrust: () => [{ kind: 2, hw: 0.8, len: 8.5, tele: tele(0.92), dmg: 24, post: 32, dash: true }],
    leap: () => [{ kind: 0, r: 2.5, tele: tele(1.1), dmg: 26, post: 34, leap: true }],
    nova: () => [{ kind: 0, r: 4.6, tele: tele(1.35), dmg: 30, post: 0, nova: true, unblock: true }],
    counter: () => [{ kind: 1, r: 3.1, half: 1.15, tele: 0.5, dmg: 18, post: 24, swing: 1, lunge: 1.4 }],
    intro: () => [{ kind: 0, r: 2.5, tele: 1.5, dmg: 18, post: 34, leap: true }],
  };
  const REC = { sweep: 0.6, combo: 0.75, thrust: 0.7, leap: 0.85, nova: 0.95, counter: 0.55, intro: 0.9 };

  const B = { k: KS, max: 100, sw: {}, swT: POSE.sit, arcs: [] };
  const zones = [];
  let atk = null, met = false;

  function reset() {
    Object.assign(B, { x: SEAT.x, z: SEAT.z, y: W.heightAt(SEAT.x, SEAT.z), vx: 0, vz: 0, face: SEAT.face, spin: 0, spinT: 0, hop: 0, hopLock: false, bob: 0, pitch: 0.12, pitchT: 0.12, roll: 0, sq: 0, sqV: 0, sqT: 0, wet: 0,
      headYaw: 0, headPitch: 0, headT: 0.18, blink: 0.12, blinkT: 2, hatTilt: 0, flipL: 0.5, flipT: 0.5, flipR: 0.2, swingL: 0, swingR: 0, phase: 0, step: 0, walkAmt: 0, swim: 0, speed: 0,
      hp: B.max, post: 0, postT: 0, p2: false, state: 'sleep', t: 0, cd: 0, next: null, flash: 0, hitId: -1, streak: 0, sit: 1, sitT: 1, eye: 0.25, dis: 0, crit: false,
      strafe: 1, strafeT: 0, last: '', rageQ: false, roared: false, auraT: 0, chg: 0, guardT: 0, wakeT: 0, swR: 8, k: KS });
    B.sw = Object.assign({ glow: 0.1, tas: 0.5 }, POSE.sit); B.swT = POSE.sit; B.arcs.length = 0;
    atk = null; zones.length = 0;
  }
  reset();

  const T = () => K.time();
  const angP = () => Math.atan2(P.x - B.x, P.z - B.z);
  const distP = () => Math.hypot(P.x - B.x, P.z - B.z);
  const engaged = () => FIGHT.has(B.state);
  const hittable = () => engaged() || B.state === 'sleep';
  const setSw = (o) => { Object.assign(B.sw, o); B.swT = { rel: B.sw.rel, px: B.sw.px, pz: B.sw.pz, y: B.sw.y, back: B.sw.back, elev: B.sw.elev }; };
  const fadeZones = () => { for (const z of zones) if (z.fade < 0) z.fade = 0; };
  // 剑身上离握点 r 处的世界坐标（蓄力的红光往这里聚）
  function bladePt(r) {
    const a = B.face + B.sw.rel, c = Math.cos(B.sw.elev);
    return [B.x - Math.cos(a) * c * r * KS, B.y + B.hop + (B.bob + B.sw.y + Math.sin(B.sw.elev) * r) * KS, B.z + Math.sin(a) * c * r * KS];
  }
  function segDist(px, pz, ax, az, bx, bz) {
    const vx = bx - ax, vz = bz - az, l = vx * vx + vz * vz, t = l > 1e-6 ? clamp(((px - ax) * vx + (pz - az) * vz) / l, 0, 1) : 0;
    return Math.hypot(px - ax - vx * t, pz - az - vz * t);
  }
  function inside(h) {
    const z = h.z, dx = P.x - z.x, dz = P.z - z.z, R = 0.38;
    if (h.kind === 0) return Math.hypot(dx, dz) < h.r + R;
    const fx = Math.sin(z.ang), fz = Math.cos(z.ang), ly = dx * fx + dz * fz, lx = dx * fz - dz * fx;
    if (h.kind === 1) { const r = Math.hypot(dx, dz); return r < h.r + R && (r < 1 || Math.abs(Math.atan2(lx, ly)) < h.half + R / r); }
    return ly > -0.6 && ly < h.len + R && Math.abs(lx) < h.hw + R;
  }
  function puff(x, z, n) {
    const g = W.heightAt(x, z);
    for (let i = 0; i < n; i++) { const a = rnd(0, TAU), v = rnd(0.5, 2); K.emit({ x, y: g + rnd(0.2, 1.4), z, vx: Math.cos(a) * v, vy: rnd(0.2, 1.2), vz: Math.sin(a) * v, life: rnd(0.8, 1.6), size: rnd(0.2, 0.4), r: 0.03, g: 0.02, b: 0.035, a: 0.4, type: 5, grav: -0.2, drag: 2 }); }
  }
  function redRing(k, sp) { K.wave(B.x, B.z, k, sp, 1); }

  // ---------- 出招 ----------
  function startAtk(name) {
    atk = { name, hits: HITS[name](), i: 0, ph: 'tele', t: 0, rec: REC[name] };
    B.state = 'atk'; B.last = name; B.streak = 0; B.guardT = 0;
    beginHit();
  }
  function beginHit() {
    const h = atk.hits[atk.i];
    atk.ph = 'tele'; atk.t = 0;
    h.z = { kind: h.kind, x: B.x, z: B.z, ang: B.face, r: h.r || 0, len: h.len || 0, hw: h.hw || 0, half: h.half || 0, prog: 0, alpha: 0, danger: !!h.unblock, flash: 0, fade: -1 };
    if (h.leap) { [h.tx, h.tz] = leapAim(); h.z.x = h.tx; h.z.z = h.tz; h.up = false; }
    zones.push(h.z);
    Sound.play('bossCharge', B.x, B.z, 1, h.tele);
    if (h.unblock) { Sound.play('danger', B.x, B.z, 1); K.pop('危', B.x, B.y + 3, B.z, 'danger'); }
  }
  function next() {
    if (atk.i < atk.hits.length - 1) { atk.i++; beginHit(); }
    else { atk.ph = 'rec'; atk.t = 0; B.swT = POSE.idle; B.swR = 5; B.spinT = 0; B.sqT = 0; B.pitchT = 0.05; }
  }
  function chargeFx(k, dt, danger) {
    B.chg += dt * (16 + 40 * k);
    while (B.chg > 1) {
      B.chg -= 1;
      const p = bladePt(rnd(0.5, 1.5)), a = rnd(0, TAU), d = rnd(0.6, 1.3), oy = rnd(-0.5, 0.8), life = rnd(0.2, 0.32), ox = Math.cos(a) * d, oz = Math.sin(a) * d;
      K.emit({ x: p[0] + ox, y: p[1] + oy, z: p[2] + oz, vx: -ox / life, vy: -oy / life, vz: -oz / life, life, size: rnd(0.04, 0.08), r: danger ? 1.5 : 2.6, g: danger ? 0.04 : 0.22, b: danger ? 0.12 : 0.07, a: 0.95, type: 5, grav: 0, drag: 0 });
    }
  }
  // 跳劈落在企鹅身前一步，不砸到头顶上；红圈仍以落点为心，罩住企鹅
  function leapAim() {
    const dx = P.x - B.x, dz = P.z - B.z, d = Math.hypot(dx, dz) || 1, o = Math.min(1.1, d * 0.5);
    return [P.x - dx / d * o, P.z - dz / d * o];
  }
  function windup(h, k, dt) {
    B.sw.glow = Math.max(B.sw.glow, smoothstep(0.1, 0.95, k));
    if (h.swing) { B.swT = { rel: h.swing > 0 ? -0.6 : Math.PI + 0.6, px: 0, pz: -0.05, y: 0.62, back: 0, elev: 0.2 }; B.swR = 9; B.spinT = -0.55 * h.swing; B.sqT = -0.1 * k; B.pitchT = 0.12; }
    else if (h.chop) { B.swT = { rel: HALF, px: 0, pz: 0, y: 0.64, back: 0.28, elev: 2.55 }; B.swR = 10; B.spinT = 0; B.sqT = -0.08; B.pitchT = -0.15; }
    else if (h.dash) { B.swT = { rel: HALF + 0.22, px: -0.1, pz: -0.45, y: 0.56, back: 0, elev: 0.06 }; B.swR = 8; B.spinT = 0; B.sqT = -0.13 * k; B.pitchT = 0.32; }
    else if (h.leap) {
      // 先蹲一下，再高高跃起，落点就是红圈中心
      B.swT = { rel: HALF, px: 0, pz: 0, y: 0.64, back: 0.28, elev: 2.6 }; B.swR = 8; B.spinT = 0;
      const k0 = 0.22;
      if (k < k0) { B.sqT = -0.16; B.pitchT = 0.2; }
      else {
        if (!h.up) {
          h.up = true; B.sqV += 3; Sound.play('rise', B.x, B.z, 1, h.tele * (1 - k0));
          if (W.heightAt(B.x, B.z) < WL - 0.02) { K.drop(B.x, B.z, 0.5, -0.15); K.splash(B.x, B.z, 14, 1.1); }
        }
        const u = (k - k0) / (1 - k0), rem = Math.max(h.tele - atk.t, 1e-3), f = Math.min(1, dt / rem);
        B.hop = 12 * u * (1 - u); B.hopLock = true; B.sqT = 0.06; B.pitchT = -0.25 + 0.6 * u;
        B.x += (h.tx - B.x) * f; B.z += (h.tz - B.z) * f;
      }
    } else if (h.nova) { B.swT = POSE.raise; B.swR = 6; B.spinT = 0; B.hop = 0.35 * smoothstep(0.1, 0.8, k); B.hopLock = true; B.sqT = 0.08; B.pitchT = -0.12; }
    chargeFx(k, dt, h.unblock);
  }
  function strike(h) {
    atk.ph = 'act'; atk.t = 0; h.z.flash = 1; h.z.fade = 0; h.z.prog = 1;
    B.sw.glow = 1;
    const fx = Math.sin(B.face), fz = Math.cos(B.face);
    if (h.swing || h.chop) {
      Sound.play('bossSwing', B.x, B.z, 1);
      B.vx += fx * h.lunge * 2.4; B.vz += fz * h.lunge * 2.4; B.sqV += 2.4;
      h.s0 = B.sw.rel; h.s1 = h.swing > 0 ? Math.PI + 0.55 : -0.55;
      if (h.chop) { const x = B.x + fx * 2.4, z = B.z + fz * 2.4; if (W.heightAt(x, z) < WL - 0.02) { K.drop(x, z, 0.45, -0.18); K.splash(x, z, 12, 1); } else K.stamp(x, z, 1.2, 3, 0, 0, 12, 0); }
      resolve(h);
    } else if (h.dash) {
      Sound.play('bossSwing', B.x, B.z, 1.2);
      h.dx = fx; h.dz = fz; h.left = h.len - 1.0; h.hit = false; h.endT = -1;
      setSw({ rel: HALF, px: 0, pz: 0.35, y: 0.6, back: 0, elev: 0.02 }); B.pitchT = 0.4; B.sqT = 0.1;
    } else if (h.leap) {
      B.hop = 0; B.x = h.tx; B.z = h.tz; B.sqV -= 4; setSw({ rel: HALF, px: 0, pz: 0, y: 0.64, back: 0.28, elev: -0.42 }); B.pitchT = 0.45;
      const wet = W.heightAt(B.x, B.z) < WL - 0.02;
      Sound.play('slam', B.x, B.z, 1, wet);
      redRing(1, 1); redRing(0.55, 0.75);
      if (wet) { K.drop(B.x, B.z, 0.7, -0.3); K.splash(B.x, B.z, 30, 1.8); } else K.stamp(B.x, B.z, 2.4, 3, 0, 0, 20, 0);
      K.cam.shake = Math.max(K.cam.shake, 0.3); puff(B.x, B.z, 10);
      resolve(h);
    } else if (h.nova) {
      B.hop = 0; setSw(POSE.kneel); B.sqV -= 3; B.pitchT = 0.35;
      Sound.play('nova', B.x, B.z, 1);
      redRing(1.2, 1.9); redRing(0.8, 1.5); redRing(0.5, 1.1);
      K.drop(B.x, B.z, 1.2, -0.35); K.splash(B.x, B.z, 40, 2.2);
      K.cam.shake = Math.max(K.cam.shake, 0.4); K.FX.ab = Math.max(K.FX.ab, 0.6);
      for (let i = 0; i < 40; i++) { const a = rnd(0, TAU), v = rnd(4, 9); K.emit({ x: B.x, y: B.y + 0.4, z: B.z, vx: Math.cos(a) * v, vy: rnd(0.5, 2.5), vz: Math.sin(a) * v, life: rnd(0.3, 0.6), size: rnd(0.06, 0.12), r: 2.4, g: 0.2, b: 0.08, a: 1, type: 8, st: 0.25, grav: 3, drag: 2 }); }
      resolve(h);
    }
  }
  function resolve(h, force) {
    if (!force && !inside(h)) return;
    const r = K.hurt({ dmg: h.dmg, x: B.x, z: B.z, unblock: !!h.unblock, kind: h.swing || h.chop ? 'swing' : h.dash ? 'dash' : 'area' });
    if (r === 'perfect') parried(h);
    else if (r === 'block') { B.post = Math.min(MAXP - 1, B.post + h.post * 0.15); B.postT = T(); }
  }
  function act(h, dt) {
    const t = atk.t, y = B.y + B.hop + (B.bob + 0.62) * KS;
    if (h.swing) {
      // 横扫：一道暗红的新月刀光，剑气一直拖到红区边缘
      const ease = (q) => 1 - Math.pow(1 - Math.min(q, 1), 4), d = h.s1 - h.s0;
      setSw({ rel: h.s0 + d * ease(t / 0.2) }); B.spinT = 0.5 * h.swing;
      const tail = h.s0 + d * ease(Math.max(0, t - 0.07) / 0.2);
      B.arcs.push({ shape: 0, x: B.x, y, z: B.z, w: 0, tail: B.face + tail, head: B.face + B.sw.rel, r0: 0.8, r1: h.r, alpha: (1 - smoothstep(0.1, 0.3, t)) * 1.7 });
      if (t > 0.32) next();
    } else if (h.chop) {
      const e = (q) => 2.55 - 3.0 * Math.min(q, 1) * Math.min(q, 1);
      setSw({ elev: e(t / 0.13) });
      const A = B.face + B.sw.rel;
      B.arcs.push({ shape: 2, x: B.x - Math.sin(A) * 0.28 * KS, y: B.y + B.hop + (B.bob + B.sw.y) * KS, z: B.z - Math.cos(A) * 0.28 * KS, w: A, tail: e(Math.max(0, t - 0.05) / 0.13), head: B.sw.elev, r0: 0.8, r1: h.r, alpha: (1 - smoothstep(0.1, 0.28, t)) * 1.7 });
      if (t > 0.34) next();
    } else if (h.dash) {
      if (h.left > 0) {
        // 突刺：贴着红色长条冲过去，水面被犁开一道
        const step = Math.min(h.left, 30 * dt), x0 = B.x, z0 = B.z;
        h.left -= step; B.x += h.dx * step; B.z += h.dz * step;
        for (const c of W.colliders) if (Math.hypot(B.x - c.x, B.z - c.z) < c.r + 0.6) { B.x = x0; B.z = z0; h.left = 0; }
        if (!h.hit && segDist(P.x, P.z, x0, z0, B.x, B.z) < 1.0) { h.hit = true; resolve(h, true); if (!atk) return; }
        if (W.heightAt(B.x, B.z) < WL - 0.02) { K.drop(B.x, B.z, 0.35, -0.08); if (Math.random() < 0.6) K.splash(B.x, B.z, 3, 0.8); } else K.stamp(B.x, B.z, 0.7, 3, 0, 0, 6, 0);
        for (let i = 0; i < 3; i++) { const p = bladePt(rnd(0.6, 1.6)); K.emit({ x: p[0], y: p[1], z: p[2], vx: -h.dx * 2, vy: rnd(0, 0.5), vz: -h.dz * 2, life: rnd(0.2, 0.35), size: rnd(0.05, 0.09), r: 2.4, g: 0.2, b: 0.07, a: 0.9, type: 5, grav: 0, drag: 3 }); }
        if (h.left <= 0) h.endT = t;
      } else if (h.endT >= 0 && t - h.endT > 0.2) next();
    } else if (t > 0.3) next();
  }
  // 被完美格挡：剑被震飞、人往后仰，架势涨一截；满了就破防
  function parried(h) {
    B.post = Math.min(MAXP, B.post + h.post); B.postT = T();
    const a = angP(); B.vx = -Math.sin(a) * 4; B.vz = -Math.cos(a) * 4; B.sqV += 2.2; B.hop = 0;
    if (h.dash) h.left = 0;
    fadeZones(); B.sw.glow = 0;
    if (B.post >= MAXP) { breakPosture(); return; }
    const last = atk.i >= atk.hits.length - 1;
    atk.ph = 'recoil'; atk.t = 0; atk.recoil = last || h.dash || h.leap ? 0.9 : 0.32;
    if (last) atk.rec = 0.12;
    setSw(POSE.recoil); B.pitchT = -0.35; B.spinT = 0; B.sqT = 0;
  }
  function breakPosture() {
    atk = null; B.state = 'broken'; B.t = 2.6; B.post = MAXP; B.crit = true; fadeZones();
    B.swT = POSE.kneel; B.swR = 6; B.pitchT = 0.45; B.sitT = 0.5; B.spinT = 0; B.sqT = 0;
    K.pop('破防', B.x, B.y + 2.6, B.z, 'break'); K.slowMo(0.7, 0.35); K.FX.flash = Math.max(K.FX.flash, 0.3);
    puff(B.x, B.z, 16);
  }
  function deflect() {
    // 心魔把这一剑弹开，紧跟着回一刀
    B.streak = 0; B.face = angP(); setSw(POSE.guard); B.swR = 12; B.guardT = 0.35;
    K.deflected(B.x, B.z);
    B.cd = 0.15; B.next = 'counter';
  }
  function rage() {
    B.rageQ = false; B.p2 = true; B.state = 'rage'; B.t = 0; atk = null; fadeZones();
    Sound.play('roar', B.x, B.z, 1.1); redRing(1, 1.6); redRing(0.6, 1.1);
    K.cam.shake = Math.max(K.cam.shake, 0.3); K.banner('心魔 · 怒', '它动了真格', 2.2);
  }
  function wake() {
    B.state = 'wake'; B.t = 0; B.roared = false;
  }
  function die() {
    atk = null; fadeZones(); B.state = 'dead'; B.t = 0; B.hp = 0; B.vx = B.vz = 0;
    K.stop(0.16); K.slowMo(1.6, 0.25); K.FX.flash = 0.9; K.FX.fc = [1, 0.85, 0.55]; K.FX.ab = 1.3; K.cam.shake = Math.max(K.cam.shake, 0.45);
    Sound.play('bossDown', B.x, B.z, 1);
    K.banner('心魔已除', '它散成了金色的光点', 3.4);
  }
  function retreat() {
    puff(B.x, B.z, 14); reset(); puff(B.x, B.z, 14);
    K.toast('心魔退回了树下');
  }

  // ---------- 挨打 ----------
  function takeHit(dmg, sx, sz, id, kind) {
    if (!hittable() || B.hop > 1) return null;
    if (id === B.hitId) return null;
    B.hitId = id;
    const dx = B.x - sx, dz = B.z - sz, d = Math.hypot(dx, dz) || 1, nx = dx / d, nz = dz / d;
    if (B.state === 'sleep') wake();
    if (B.state === 'stalk' && kind !== 'slam' && B.guardT <= 0 && (B.streak >= 2 || Math.random() < (B.p2 ? 0.4 : 0.28))) { deflect(); return 'deflect'; }
    let m = 1, crit = false;
    if (B.state === 'broken') { m = B.crit ? 3 : 2; crit = B.crit; B.crit = false; }
    B.hp = Math.max(0, B.hp - dmg * m); B.flash = 1; B.streak++;
    if (B.state !== 'broken') { B.post = Math.min(MAXP - 1, B.post + (kind === 'slam' ? 12 : 5)); B.postT = T(); }
    if (B.state === 'stalk' || B.state === 'broken' || (atk && (atk.ph === 'rec' || atk.ph === 'recoil'))) {
      B.vx += nx * 2.4; B.vz += nz * 2.4; B.sqV -= 1.8;
      if (B.state === 'stalk') B.cd = Math.max(B.cd, 0.3);
    }
    const y = B.y + B.hop + 0.9 * KS;
    for (let i = 0; i < 14; i++) { const a = rnd(0, TAU), v = rnd(0.6, 2.4); K.emit({ x: B.x + nx * 0.3, y: y + rnd(-0.3, 0.4), z: B.z + nz * 0.3, vx: Math.cos(a) * v + nx * 1.5, vy: rnd(0, 1.2), vz: Math.sin(a) * v + nz * 1.5, life: rnd(0.6, 1.2), size: rnd(0.14, 0.3), r: 0.03, g: 0.015, b: 0.03, a: 0.45, type: 5, grav: -0.3, drag: 2.4 }); }
    for (let i = 0; i < (crit ? 22 : 10); i++) { const a = rnd(0, TAU), v = rnd(3, 7); K.emit({ x: B.x, y, z: B.z, vx: Math.cos(a) * v * 0.6 + nx * v * 0.6, vy: rnd(0.5, 3.5), vz: Math.sin(a) * v * 0.6 + nz * v * 0.6, life: rnd(0.25, 0.5), size: rnd(0.05, 0.09), r: 2.6, g: 0.3, b: 0.1, a: 1, type: 8, st: 0.25, grav: 8, drag: 1.5 }); }
    Sound.play('bossHit', B.x, B.z, 1, crit || kind === 'slam');
    K.stop(crit ? 0.14 : kind === 'slam' ? 0.09 : 0.055);
    if (crit) { K.pop('破绽', B.x, y + 1.3, B.z, 'break'); K.FX.flash = Math.max(K.FX.flash, 0.35); K.FX.fc = [1, 0.5, 0.35]; K.FX.ab = Math.max(K.FX.ab, 0.7); K.cam.shake = Math.max(K.cam.shake, 0.25); }
    if (B.hp <= 0) die();
    else if (!B.p2 && B.hp <= B.max / 2) B.rageQ = true;
    return 'hit';
  }

  // ---------- 每帧 ----------
  function stalk(dt) {
    if (B.rageQ) { rage(); return; }
    const d = distP(), a = angP();
    B.face = dampAngle(B.face, a, 6, dt);
    B.strafeT -= dt; if (B.strafeT < 0) { B.strafeT = rnd(1, 2.4); B.strafe = Math.random() < 0.5 ? -1 : 1; }
    const want = d > 2.9 ? 1 : d < 1.8 ? -0.7 : 0, fx = Math.sin(a), fz = Math.cos(a), sp = d > 6.5 ? 3.6 : 2.1, sw = d < 5 ? 0.55 : 0.15;
    B.vx = damp(B.vx, (fx * want + fz * B.strafe * sw) * sp, 5, dt); B.vz = damp(B.vz, (fz * want - fx * B.strafe * sw) * sp, 5, dt);
    B.guardT -= dt;
    B.swT = B.guardT > 0 ? POSE.guard : POSE.idle; B.swR = B.guardT > 0 ? 14 : 8; B.spinT = 0; B.sqT = 0; B.pitchT = 0.05;
    B.cd -= dt;
    if (B.cd > 0 || P.dead) return;
    if (B.next) { const n = B.next; B.next = null; startAtk(n); return; }
    const r = Math.random(); let n = null;
    if (d < 3.6) n = B.p2 && r < 0.22 ? 'nova' : r < 0.58 ? 'sweep' : 'combo';
    else if (d < 6) n = r < 0.45 ? 'thrust' : r < 0.75 ? 'leap' : null;
    else if (d < 10) n = r < 0.55 ? 'thrust' : 'leap';
    else n = 'leap';
    if (n && n === B.last && n !== 'leap' && Math.random() < 0.5) n = null;
    if (n) startAtk(n); else B.cd = 0.35;
  }
  function updAtk(dt) {
    const h = atk.hits[atk.i], z = h.z;
    atk.t += dt;
    if (atk.ph === 'tele') {
      const k = Math.min(atk.t / h.tele, 1), track = h.leap ? 0.55 : h.dash ? 0.72 : 0.62;
      if (k < track) {
        if (h.leap) { const [ax, az] = leapAim(); h.tx = damp(h.tx, ax, 5, dt); h.tz = damp(h.tz, az, 5, dt); }
        else B.face = dampAngle(B.face, angP(), 7, dt);
      }
      if (h.leap) { z.x = h.tx; z.z = h.tz; } else { z.x = B.x; z.z = B.z; z.ang = B.face; }
      z.prog = k; z.alpha = Math.min(1, atk.t / 0.12);
      windup(h, k, dt);
      if (k >= 1) strike(h);
    } else if (atk.ph === 'act') act(h, dt);
    else if (atk.ph === 'recoil') { if (atk.t > atk.recoil) { B.pitchT = 0.05; next(); } }
    else if (atk.ph === 'rec' && atk.t > atk.rec) { atk = null; B.state = 'stalk'; B.cd = rnd(0.45, 1.1) * (B.p2 ? 0.7 : 1); }
  }
  function move(dt) {
    const dash = atk && atk.ph === 'act' && atk.hits[atk.i].dash;
    if (B.state !== 'stalk' && !dash) { B.vx = damp(B.vx, 0, 6, dt); B.vz = damp(B.vz, 0, 6, dt); }
    let nx = B.x + B.vx * dt, nz = B.z + B.vz * dt;
    for (const c of W.colliders) { const dx = nx - c.x, dz = nz - c.z, d = Math.hypot(dx, dz), m = c.r + 0.6; if (d < m && d > 1e-4) { nx = c.x + (dx / d) * m; nz = c.z + (dz / d) * m; } }
    const ax = nx - AR.x, az = nz - AR.z, ad = Math.hypot(ax, az), lim = AR.r + 2.5;
    if (ad > lim && B.state !== 'sleep') { nx = AR.x + (ax / ad) * lim; nz = AR.z + (az / ad) * lim; }
    B.speed = Math.hypot(nx - B.x, nz - B.z) / Math.max(dt, 1e-4);
    B.x = nx; B.z = nz;
    if (B.hop < 0.8 && !P.dead && B.state !== 'sleep') {
      const dx = P.x - B.x, dz = P.z - B.z, d = Math.hypot(dx, dz), md = 1.0;
      if (d < md && d > 1e-4 && P.hop < 0.4) { const k = md - d; P.x += (dx / d) * k * 0.75; P.z += (dz / d) * k * 0.75; B.x -= (dx / d) * k * 0.25; B.z -= (dz / d) * k * 0.25; }
    }
    const g = W.heightAt(B.x, B.z);
    B.y = damp(B.y, g, 14, dt);
    if (B.speed > 0.6 && B.hop < 0.1) {
      B.wakeT = (B.wakeT || 0) - dt;
      if (B.wakeT < 0) { B.wakeT = 0.1; if (g < WL - 0.02) K.drop(B.x, B.z, 0.3, -0.03); else K.stamp(B.x, B.z, 0.55 * KS, 0, 0, 0, 1, 0.5); }
    }
  }
  function animate(dt) {
    const sp = Math.min(B.speed, 4), still = B.hop > 0.05 || B.sit > 0.15;
    B.walkAmt = damp(B.walkAmt, still ? 0 : clamp(sp / 2.2, 0, 1.4), 8, dt);
    B.phase += sp * dt * 4.6;
    const st = Math.floor(B.phase / Math.PI);
    if (st !== B.step) {
      B.step = st;
      if (B.walkAmt > 0.3) {
        const wet = W.heightAt(B.x, B.z) < WL - 0.01;
        Sound.play('bossStep', B.x, B.z, 0.8);
        if (wet) { K.drop(B.x, B.z, 0.2, -0.06); K.splash(B.x, B.z, 3, 0.55); }
      }
    }
    const sn = Math.sin(B.phase), wa = Math.min(B.walkAmt, 1);
    B.roll = damp(B.roll, sn * 0.12 * wa, 12, dt);
    B.bob = Math.abs(Math.cos(B.phase)) * 0.05 * wa + Math.sin(T() * 1.6) * 0.012;
    B.sit = damp(B.sit, B.sitT, 3.5, dt);
    if (!B.hopLock) B.hop = damp(B.hop, -0.22 * B.sit, 10, dt);
    B.pitch = damp(B.pitch, B.pitchT + 0.12 * B.sit, 8, dt);
    B.spin = damp(B.spin, B.spinT, 14, dt);
    B.sqV += (-(B.sq - B.sqT) * 150 - B.sqV * 10) * dt; B.sq = clamp(B.sq + B.sqV * dt, -0.18, 0.18);
    B.headPitch = damp(B.headPitch, -B.pitch * 0.8 + B.headT, 8, dt);
    B.hatTilt = damp(B.hatTilt, -B.pitch * 0.15, 6, dt);
    B.flipT = B.sit > 0.5 ? 0.55 : 0.25 + wa * 0.12;
    B.flipL = damp(B.flipL, B.flipT, 12, dt); B.swingL = damp(B.swingL, -sn * 0.4 * wa, 12, dt);
    B.flash = Math.max(0, B.flash - dt * 6);
    const kk = 1 - Math.exp(-B.swR * dt);
    for (const key of ['rel', 'px', 'pz', 'y', 'back', 'elev']) B.sw[key] += (B.swT[key] - B.sw[key]) * kk;
    B.sw.glow = Math.max(B.state === 'sleep' ? 0.1 : 0.2, B.sw.glow - dt * 1.6);
    if (B.state !== 'sleep' && B.state !== 'dead') { B.blinkT -= dt; if (B.blinkT < 0) B.blinkT = rnd(2.5, 5); B.blink = B.blinkT < 0.1 ? 0.15 : 1; }
  }
  function aura(dt) {
    const sleep = B.state === 'sleep', k = B.k / KS;
    B.auraT += dt * (sleep ? 5 : B.p2 ? 22 : 12) * k;
    while (B.auraT > 1) {
      B.auraT -= 1;
      const a = rnd(0, TAU), r = rnd(0.1, 0.55) * KS * k, y = B.y + B.hop + rnd(0.1, 1.2) * KS * k;
      K.emit({ x: B.x + Math.cos(a) * r, y, z: B.z + Math.sin(a) * r, vx: rnd(-0.2, 0.2), vy: rnd(0.3, 0.8), vz: rnd(-0.2, 0.2), life: rnd(1, 1.8), size: rnd(0.14, 0.28), r: 0.03, g: 0.018, b: 0.035, a: 0.3, type: 5, grav: -0.2, drag: 1.4 });
      if (Math.random() < (B.p2 ? 0.55 : 0.28)) K.emit({ x: B.x + Math.cos(a) * r, y, z: B.z + Math.sin(a) * r, vx: rnd(-0.3, 0.3), vy: rnd(0.6, 1.2), vz: rnd(-0.3, 0.3), life: rnd(0.8, 1.4), size: rnd(0.03, 0.05), r: 2.2, g: 0.22, b: 0.06, a: 0.9, type: 5, grav: -0.5, drag: 1.2 });
    }
  }
  function update(dt) {
    B.arcs.length = 0; B.hopLock = false;
    const t = T();
    switch (B.state) {
      case 'sleep':
        B.eye = 0.25 + 0.1 * Math.sin(t * 1.3); B.blink = 0.12; B.sitT = 1; B.swT = POSE.sit; B.headT = 0.18; B.pitchT = 0;
        if (!P.dead && (Math.hypot(P.x - AR.x, P.z - AR.z) < AR.r - 0.8 || distP() < 5.5)) wake();
        break;
      case 'wake':
        // 睁眼、吼一声、拔剑起身，然后一跃扑过来
        B.t += dt; B.eye = damp(B.eye, 1, 8, dt); B.face = dampAngle(B.face, angP(), 3, dt);
        if (B.t > 0.25 && !B.roared) {
          B.roared = true; Sound.play('roar', B.x, B.z, 1); redRing(0.8, 1.2); K.cam.shake = Math.max(K.cam.shake, 0.2);
          K.banner('心魔', '黑化的企鹅侠客', 2.4);
          if (!met) { met = true; K.toast(K.touch() ? '红色范围填满那一刻落刀 · 卡准时机按「挡」就是完美格挡' : '红色范围填满那一刻落刀 · 卡准时机按 L 或右键就是完美格挡', 6); }
        }
        if (B.t > 0.35) { B.sitT = 0; B.swT = POSE.idle; B.swR = 4; B.headT = 0; }
        if (B.t > 1.15) startAtk('intro');
        break;
      case 'stalk': stalk(dt); break;
      case 'atk': updAtk(dt); break;
      case 'broken':
        B.t -= dt; B.eye = 0.5 + 0.5 * Math.sin(t * 20);
        if (B.t <= 0) { B.state = 'stalk'; B.post = 0; B.sitT = 0; B.pitchT = 0; B.cd = 0.25; B.next = 'counter'; B.eye = 1; }
        break;
      case 'rage':
        B.t += dt; B.swT = POSE.raise; B.swR = 5; B.pitchT = -0.3; B.sw.glow = 1;
        chargeFx(1, dt, false);
        if (B.t > 1.4) { B.state = 'stalk'; B.cd = 0.3; B.pitchT = 0; }
        break;
      case 'win':
        B.face = dampAngle(B.face, angP(), 2, dt); B.swT = POSE.idle; B.swR = 3;
        break;
      case 'dead':
        B.t += dt;
        if (B.t < 1.0) { B.sitT = 0.6; B.pitchT = 0.6; B.swT = POSE.kneel; B.swR = 5; B.eye = damp(B.eye, 0, 3, dt); }
        else {
          // 一点点缩小、散成往上飘的金色光点
          B.dis = Math.min(1, (B.t - 1.0) / 1.5); B.k = KS * (1 - B.dis * B.dis);
          for (let i = 0; i < 3; i++) if (Math.random() < 1 - B.dis * 0.6) K.emit({ x: B.x + rnd(-0.6, 0.6), y: B.y + rnd(0.2, 1.6) * (B.k / KS + 0.2), z: B.z + rnd(-0.6, 0.6), vx: rnd(-0.3, 0.3), vy: rnd(0.4, 1.1), vz: rnd(-0.3, 0.3), life: rnd(2.5, 4.5), size: rnd(0.04, 0.07), r: 2.2, g: 1.6, b: 0.6, a: 0.9, type: 6, fluff: true, grav: -0.12, drag: 1.1, rot: rnd(0, TAU), vr: rnd(-2, 2) });
        }
        if (B.t > 2.6) { B.state = 'gone'; B.t = 0; }
        break;
      case 'gone':
        B.t += dt;
        if (B.t > 25 && Math.hypot(P.x - AR.x, P.z - AR.z) > AR.r + 5) reset();
        break;
    }
    if (B.state === 'gone') { zones.length = 0; return; }
    if (engaged() && !P.dead && Math.hypot(P.x - AR.x, P.z - AR.z) > AR.r + 13) retreat();
    move(dt); animate(dt); aura(dt);
    for (let i = zones.length - 1; i >= 0; i--) {
      const z = zones[i]; z.flash = Math.max(0, z.flash - dt * 6);
      if (z.fade >= 0) { z.fade += dt; z.alpha = Math.max(0, 1 - z.fade / 0.35); if (z.fade > 0.35) zones.splice(i, 1); }
    }
    if (engaged() && B.state !== 'broken' && t - B.postT > 1.8) B.post = Math.max(0, B.post - dt * (atk ? 3 : 8));
  }

  return {
    B, zones, update, takeHit, hittable, engaged, reset,
    visible: () => B.state !== 'gone',
    showBar: () => engaged() || B.state === 'win' || (B.state === 'dead' && B.t < 1.5),
    onPlayerDown: () => { atk = null; fadeZones(); if (engaged()) { B.state = 'win'; B.t = 0; } },
    wake: () => { if (B.state === 'sleep') wake(); },
  };
}
