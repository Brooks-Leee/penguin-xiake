'use strict';
/* 火箭飞鼠：玩法——光圈、金币、道具、林木、贴地加分、碰撞、检查点、计分 */
const Play = (() => {
  const RING_R = { ring: 8, boost: 9.5, lift: 12, item: 8.5, finish: 17 };
  const RING_PTS = { ring: 100, boost: 150, lift: 100, item: 120, finish: 500 };
  const ITEMS = {
    magnet: { name: '磁铁', dur: 12, tip: '金币自动飞过来' },
    double: { name: '双倍积分', dur: 12, tip: '所有得分翻倍' },
    shield: { name: '护盾', dur: 45, tip: '挡下一次撞击' },
    rocket: { name: '超级火箭', dur: 6, tip: '无限喷射，推力加大' },
  };
  const PROX_R = 18;          // 贴地判定距离
  const SPAN = 0.95;          // 机体半宽（碰撞用）

  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const len = (a) => Math.hypot(a[0], a[1], a[2]);

  // ---------- 布置：光圈、金币、林木 ----------
  function setup(C, T, opt = {}) {
    const W = { C, T, rings: [], coins: [], chains: [], trees: null };
    const rnd = rng(opt.seed || 20240611);
    // 光圈：放在理想线上，侧偏 / 上下偏按航线数据，碰到岩壁往中间挪，离地太近往上抬
    for (const r of C.rings) {
      const g = C.segByKey(r.seg), s = g.s0 + (g.s1 - g.s0) * r.u, R = RING_R[r.type];
      const a = Course.at(C, s), a0 = Course.at(C, s - 8), a1 = Course.at(C, s + 8);
      let lat = r.lat || 0, up = r.up || 0;
      const P = () => [a.x + a.rx * lat, a.line + up, a.z + a.rz * lat];
      for (let k = 0; k < 12; k++) {
        const p = P();
        const hl = T.heightAt(p[0] - a.rx * (R + 3), p[2] - a.rz * (R + 3)), hr = T.heightAt(p[0] + a.rx * (R + 3), p[2] + a.rz * (R + 3));
        if (Math.max(hl, hr) < p[1] - R * 0.2 || Math.abs(lat) < 0.5) break;
        lat *= 0.7;
      }
      let p = P();
      for (let k = -1; k <= 1; k++) {
        const h = T.heightAt(p[0] + a.fx * k * 6, p[2] + a.fz * k * 6);
        if (p[1] - R < h + 2.5) p[1] = h + 2.5 + R;
      }
      up = p[1] - a.line;
      const n = norm3([a1.x - a0.x, a1.line - a0.line, a1.z - a0.z]);
      W.rings.push({ i: W.rings.length, type: r.type, item: r.item || null, s, p, n, R, lat, up, hit: false, missed: false, hitT: -1, hitQ: 0 });
    }
    W.finish = W.rings.find((r) => r.type === 'finish');
    // 金币：两个光圈之间排一串，花样轮着来：直线、蛇形、螺旋、俯冲贴地、侧弧
    const pats = ['line', 'snake', 'dip', 'helix', 'arc', 'snake', 'dip', 'line', 'helix', 'arc'];
    let pi = 0;
    const anchors = [{ s: C.startS + 90, lat: 0, up: 0, R: 0 }].concat(W.rings);
    for (let k = 0; k < anchors.length - 1; k++) {
      const A = anchors[k], B = anchors[k + 1];
      if (B.type === 'finish') continue;
      const s0 = A.s + A.R * 1.6 + 14, s1 = B.s - B.R * 1.6 - 14;
      if (s1 - s0 < 45) continue;
      const pat = k === 0 ? 'line' : pats[pi++ % pats.length];
      const side = rnd() < 0.5 ? -1 : 1;
      const chain = { pat, total: 0, got: 0, coins: [] };
      for (let s = s0; s <= s1; s += 6.5) {
        const t = (s - s0) / (s1 - s0), a = Course.at(C, s);
        const w = smoothstep(A.s, B.s, s);
        let lat = lerp(A.lat, B.lat, w), up = lerp(A.up, B.up, w);
        if (pat === 'snake') lat += 7 * Math.sin((s - s0) / 85 * TAU);
        else if (pat === 'helix') { const th = (s - s0) / 55 * TAU * side; lat += 5 * Math.cos(th); up += 5 * Math.sin(th); }
        else if (pat === 'arc') lat += side * 13 * Math.sin(Math.PI * t);
        else if (pat === 'dip') {
          const g = T.heightAt(a.x + a.rx * lat, a.z + a.rz * lat);
          up -= Math.max(0, a.line + up - (g + 5)) * 0.85 * Math.sin(Math.PI * t) ** 1.5;
        }
        const p = [a.x + a.rx * lat, a.line + up, a.z + a.rz * lat];
        const g = T.heightAt(p[0], p[2]);
        if (p[1] < g + 3) p[1] = g + 3;
        const c = { p, home: p.slice(), s, got: false, fly: false, chain, spin: rnd() * TAU, gotT: -1 };
        chain.coins.push(c); W.coins.push(c);
      }
      chain.total = chain.coins.length;
      if (chain.total) W.chains.push(chain);
    }
    W.coins.sort((a, b) => a.s - b.s);
    W.coinS = Float32Array.from(W.coins, (c) => c.s);
    plantTrees(W, rnd, opt.treeDensity == null ? 1 : opt.treeDensity);
    return W;
  }

  // 林木：信息图里的林地势 × 随机，坡太陡不长；光圈和金币附近清出空当
  function plantTrees(W, rnd, density) {
    const { C, T } = W, [bx0, bz0, bx1, bz1] = C.bbox, M = 760, cell = 8.5;
    const xs = [];
    for (let z = bz0 - M; z < bz1 + M; z += cell) for (let x = bx0 - M; x < bx1 + M; x += cell) {
      const px = x + rnd() * cell, pz = z + rnd() * cell;
      const f = T.infoAt(px, pz, 0);
      if (f < 0.06 || rnd() > f * 1.1 * density) { rnd(); rnd(); continue; }
      const y = T.heightAt(px, pz);
      const sl = Math.hypot(T.heightAt(px + 3, pz) - T.heightAt(px - 3, pz), T.heightAt(px, pz + 3) - T.heightAt(px, pz - 3)) / 6;
      if (sl > 0.75 || y < C.lake.level + 2.5) { rnd(); rnd(); continue; }
      const h = (12 + rnd() * 15) * (0.65 + 0.35 * f) * (sl > 0.45 ? 0.8 : 1);
      const kind = y < 1250 && rnd() < 0.22 ? 1 : 0;         // 低处混些阔叶树
      xs.push(px, y - 0.6, pz, h, kind, rnd());
    }
    // 理想线附近的树矮一些，树梢离飞行线至少 7 米（太矮就不长了）
    let hint = null;
    for (let k = 0; k < xs.length; k += 6) {
      if (T.infoAt(xs[k], xs[k + 2], 2) * 400 > 34) continue;
      const nr = Course.nearest(C, xs[k], xs[k + 2], hint); hint = nr.s;
      if (Math.abs(nr.d) > 32) continue;
      const a = Course.at(C, nr.s);
      const lim = a.line - 7 + smoothstep(10, 32, Math.abs(nr.d)) * 10 - xs[k + 1];
      if (lim < 6) xs[k + 3] = 0; else xs[k + 3] = Math.min(xs[k + 3], lim);
    }
    for (let k = xs.length - 6; k >= 0; k -= 6) if (xs[k + 3] <= 0) xs.splice(k, 6);
    const n = xs.length / 6, data = new Float32Array(xs);
    const keep = new Uint8Array(n).fill(1);
    // 网格索引
    const G = 32, gx0 = bx0 - M, gz0 = bz0 - M, gw = Math.ceil((bx1 - bx0 + 2 * M) / G) + 1, gh = Math.ceil((bz1 - bz0 + 2 * M) / G) + 1;
    const buckets = new Map();
    const key = (i, j) => j * gw + i;
    for (let k = 0; k < n; k++) {
      const i = Math.floor((data[k * 6] - gx0) / G), j = Math.floor((data[k * 6 + 2] - gz0) / G), kk = key(i, j);
      let b = buckets.get(kk); if (!b) buckets.set(kk, (b = [])); b.push(k);
    }
    const each = (x, z, r, fn) => {
      const i0 = Math.floor((x - r - gx0) / G), i1 = Math.floor((x + r - gx0) / G), j0 = Math.floor((z - r - gz0) / G), j1 = Math.floor((z + r - gz0) / G);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const b = buckets.get(key(i, j)); if (b) for (const k of b) fn(k); }
    };
    const clearAround = (p, r, below) => each(p[0], p[2], r, (k) => {
      const dx = data[k * 6] - p[0], dz = data[k * 6 + 2] - p[2];
      if (dx * dx + dz * dz < r * r && data[k * 6 + 1] + data[k * 6 + 3] > p[1] - below) keep[k] = 0;
    });
    for (const r of W.rings) clearAround(r.p, r.R + 7, r.R + 3);
    for (const c of W.coins) clearAround(c.p, 5.5, 3);
    // 起跳台附近和理想线正下方太高的树也让开
    for (let s = 0; s < C.length; s += 10) { const a = Course.at(C, s); clearAround([a.x, a.line, a.z], 6, 4); }
    let m = 0;
    for (let k = 0; k < n; k++) if (keep[k]) { for (let q = 0; q < 6; q++) data[m * 6 + q] = data[k * 6 + q]; m++; }
    const trees = data.subarray(0, m * 6);
    // 重建索引（只留下的）
    const B2 = new Map();
    for (let k = 0; k < m; k++) {
      const i = Math.floor((trees[k * 6] - gx0) / G), j = Math.floor((trees[k * 6 + 2] - gz0) / G), kk = key(i, j);
      let b = B2.get(kk); if (!b) B2.set(kk, (b = [])); b.push(k);
    }
    W.trees = { data: trees, n: m, G, gx0, gz0, gw, buckets: B2,
      each(x, z, r, fn) {
        const i0 = Math.floor((x - r - gx0) / G), i1 = Math.floor((x + r - gx0) / G), j0 = Math.floor((z - r - gz0) / G), j1 = Math.floor((z + r - gz0) / G);
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const b = B2.get(j * gw + i); if (b) for (const k of b) fn(k); }
      } };
  }

  // 树的形状：树干 + 圆锥树冠（阔叶树是椭球）。返回点到树表面的距离（负 = 在里面），以及是否打到核心
  function treeDist(tr, k, p) {
    const d = tr.data, x = d[k * 6], y = d[k * 6 + 1], z = d[k * 6 + 2], h = d[k * 6 + 3], kind = d[k * 6 + 4];
    const dx = p[0] - x, dz = p[2] - z, rh = Math.hypot(dx, dz), yy = p[1] - y;
    if (yy > h + 2 || yy < -2) return { dist: Math.max(yy - h, -yy, rh - h * 0.25), core: false };
    let rc;
    if (kind < 0.5) { const c0 = h * 0.18; rc = yy < c0 ? 0.35 : h * 0.22 * clamp(1 - (yy - c0) / (h - c0), 0, 1) + 0.3; }
    else { const cy = h * 0.62, ry = h * 0.4, q = (yy - cy) / ry; rc = Math.abs(q) < 1 ? h * 0.27 * Math.sqrt(1 - q * q) : 0.3; }
    const dist = Math.max(rh - rc, yy - h);
    return { dist, core: rh < Math.max(0.5, rc * 0.4) && yy < h * 0.85 };
  }

  // ---------- 一局 ----------
  function newRun(W) {
    for (const r of W.rings) { r.hit = false; r.missed = false; r.hitT = -1; }
    for (const c of W.coins) { c.got = false; c.fly = false; c.p = c.home.slice(); c.gotT = -1; }
    for (const ch of W.chains) ch.got = 0;
    const C = W.C, f = Flyer.create();
    const a = Course.at(C, C.startS + 8);
    f.p = [a.x, W.T.heightAt(a.x, a.z) + 1.0, a.z]; f.psi = a.psi; f.gam = 0; f.V = 0; Flyer.derive(f);
    return {
      state: 'ready', t: 0, time: 0, score: 0, coins: 0, ringsHit: 0, perfect: 0, combo: 0, maxCombo: 0, mult: 1, maxSpeed: 0,
      crashes: 0, boost: 0.55, items: {}, f, s: C.startS, d: 0, sMax: C.startS, agl: 1, prox: 99, treeDist: 99,
      px: { on: false, pts: 0, t: 0, grace: 0, best: 0 }, nearCD: 0, lastSeg: null, liftT: 0, graceT: 0,
      shake: 0, crashT: 0, warnT: 0, warn: '', checkS: C.startS + 40, lastRingS: C.startS, coinStreak: 0, coinT: 0,
      finishT: 0, events: [], crashVel: [0, 0, 0], spin: [0, 0, 0],
    };
  }

  function addScore(R, pts) { const k = R.mult * (R.items.double > 0 ? 2 : 1); const v = Math.round(pts * k); R.score += v; return v; }

  // 起跳：从峰顶边缘往前蹬出去
  function jump(W, R) {
    const C = W.C, a = Course.at(C, C.startS + 14);
    Flyer.place(R.f, [a.x, W.T.heightAt(a.x, a.z) + 1.4, a.z], a.psi, 0.12, 9);
    R.state = 'fly'; R.graceT = 0.9; R.time = 0;
    R.events.push({ type: 'jump' });
  }

  function step(W, R, dt, inp) {
    const ev = R.events = [];
    const f = R.f, C = W.C;
    R.t += dt;
    R.shake = Math.max(0, R.shake - dt * 1.6);
    for (const k in R.items) if (R.items[k] > 0) { R.items[k] -= dt; if (R.items[k] <= 0) { R.items[k] = 0; ev.push({ type: 'itemEnd', item: k }); } }
    if (R.state === 'ready') return ev;
    if (R.state === 'crash') { crashStep(W, R, dt, ev); return ev; }
    if (R.state === 'fly') R.time += dt; else R.finishT += dt;
    if (R.state === 'finish' && R.finishT > CHUTE_T) { chuteStep(W, R, dt, ev); return ev; }
    // 火箭
    const sup = R.items.rocket > 0;
    const want = inp.boost && (sup || R.boost > 0.002);
    f.thrust = want ? (sup ? 1.4 : 1) : 0;
    R.boosting = want;
    if (want && !sup) R.boost = Math.max(0, R.boost - 0.2 * dt);
    R.boost = Math.min(1, R.boost + 0.012 * dt);
    // 风：上升气流段 + 上升光圈给的推力
    windAt(W, R, f.wind);
    R.liftT = Math.max(0, R.liftT - dt);
    const prev = f.p.slice();
    Flyer.step(f, dt, inp);
    const nr = Course.nearest(C, f.p[0], f.p[2], R.s); R.s = nr.s; R.d = nr.d;
    R.sMax = Math.max(R.sMax, R.s);
    const kmh = len(f.vel) * 3.6; R.maxSpeed = Math.max(R.maxSpeed, kmh);
    R.graceT = Math.max(0, R.graceT - dt); R.nearCD = Math.max(0, R.nearCD - dt);
    rings(W, R, prev, ev);
    coins(W, R, dt, ev);
    if (R.state !== 'fly' && R.state !== 'finish') return ev;
    collide(W, R, ev);
    if (R.state === 'crash') return ev;
    proximity(W, R, dt, ev);
    // 航段名
    const seg = Course.segAt(C, R.s);
    if (seg.key !== R.lastSeg) { R.lastSeg = seg.key; if (seg.name && R.state === 'fly' && R.time > 0.5) ev.push({ type: 'section', name: seg.name }); }
    if (R.state === 'fly') bounds(W, R, dt, ev);
    return ev;
  }

  // 过了终点开伞：伞衣一点点鼓起来，速度降到伞的滑翔速度，人从趴着转成吊在伞下；落地或者落进镜湖
  const CHUTE_T = 0.8;
  function chuteStep(W, R, dt, ev) {
    const f = R.f, T = W.T, L = W.C.lake;
    if (!R.chute) { R.chute = 1e-3; R.chuteT = 0; f.thrust = 0; R.boosting = false; ev.push({ type: 'chute', p: f.p.slice() }); }
    R.chuteT += dt;
    R.chute = Math.min(1, R.chute + dt / 1.2);
    const k = R.chute;
    const hs = Math.hypot(f.vel[0], f.vel[2]) || 1, hx = f.vel[0] / hs, hz = f.vel[2] / hs;
    const landed = !!R.landT;
    const tv = landed ? [0, 0, 0] : [hx * 9.5, -3.6, hz * 9.5];
    const a = 1 - Math.exp(-(landed ? 2.5 : 0.35 + 2.4 * k * k) * dt);
    for (let i = 0; i < 3; i++) f.vel[i] += (tv[i] - f.vel[i]) * a;
    for (let i = 0; i < 3; i++) f.p[i] += f.vel[i] * dt;
    const g = T.heightAt(f.p[0], f.p[2]);
    const water = g < L.level && Math.hypot(f.p[0] - L.x, f.p[2] - L.z) < L.r * 1.6;
    const floor = (water ? L.level - 0.55 : g + 0.95);
    if (f.p[1] < floor) {
      f.p[1] = floor; f.vel[1] = Math.max(0, f.vel[1]);
      if (!landed) { R.landT = R.t; ev.push({ type: 'land', p: [f.p[0], water ? L.level : g, f.p[2]], water }); }
    }
    R.agl = f.p[1] - Math.max(g, water ? L.level : g);
    // 姿态：航向跟着速度，俯仰回平，坡度收掉
    if (hs > 0.5) f.psi = Math.atan2(f.vel[0], f.vel[2]);
    f.gam = Math.atan2(f.vel[1], hs) * (1 - k); f.phi *= Math.exp(-dt * 3); f.cl = 0;
    f.V = len(f.vel);
    Flyer.derive(f);
  }

  function windAt(W, R, out) {
    let w = 0;
    const g = W.C.segByKey('updraft');
    if (R.s > g.s0 - 80 && R.s < g.s1 + 60) {
      const t = (R.s - g.s0) / (g.s1 - g.s0);
      w += 10 * smoothstep(-0.2, 0.08, t) * (1 - smoothstep(0.82, 1.12, t)) * (1 - smoothstep(150, 280, Math.abs(R.d)));
    }
    if (R.liftT > 0) w += 17 * Math.min(1, R.liftT / 1.3);
    out[0] = 0; out[1] = w; out[2] = 0;
    R.updraft = w;
  }

  function rings(W, R, a, ev) {
    const b = R.f.p;
    for (const r of W.rings) {
      if (r.hit || r.missed) continue;
      if (r.s > R.s + 120) break;
      const da = dot(sub(a, r.p), r.n), db = dot(sub(b, r.p), r.n);
      if (da < 0 && db >= 0) {
        const t = da / (da - db), q = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
        const off = len(sub(q, r.p));
        r.passOff = off; r.passV = [q[0] - r.p[0], q[1] - r.p[1], q[2] - r.p[2]];
        if (off <= r.R + 0.6) { hitRing(W, R, r, off / r.R, ev); continue; }
        if (r.type === 'finish' && off < 90) { finish(W, R, ev, false); continue; }
      }
      if (R.s > r.s + 28 && r.type !== 'finish') {
        r.missed = true; ev.push({ type: 'ringMiss', ring: r });
        if (R.combo > 0) ev.push({ type: 'comboLost', combo: R.combo });
        R.combo = 0; R.mult = 1;
      }
    }
  }

  function hitRing(W, R, r, q, ev) {
    r.hit = true; r.hitT = R.t; r.hitQ = q;
    if (r.type === 'finish') { const pts = addScore(R, RING_PTS.finish); ev.push({ type: 'ring', ring: r, pts, perfect: q < 0.35 }); finish(W, R, ev, true); return; }
    R.ringsHit++; R.combo++; R.maxCombo = Math.max(R.maxCombo, R.combo);
    const oldMult = R.mult;
    R.mult = Math.min(5, 1 + Math.floor(R.combo / 3));
    const perfect = q < 0.35;
    let pts = RING_PTS[r.type]; if (perfect) { pts *= 1.5; R.perfect++; }
    pts = addScore(R, pts);
    R.lastRingS = r.s; R.checkS = r.s + 5;
    const f = R.f;
    if (r.type === 'boost') { f.V = Math.min(f.V + 17, 100); R.boost = Math.min(1, R.boost + 0.35); }
    else if (r.type === 'lift') { R.liftT = 2.4; R.boost = Math.min(1, R.boost + 0.1); }
    else if (r.type === 'item') { giveItem(R, r.item, ev); }
    else R.boost = Math.min(1, R.boost + 0.1);
    ev.push({ type: 'ring', ring: r, pts, perfect, combo: R.combo, mult: R.mult, multUp: R.mult > oldMult });
  }

  function giveItem(R, k, ev) {
    R.items[k] = ITEMS[k].dur;
    if (k === 'rocket') R.boost = 1;
    ev.push({ type: 'item', item: k, name: ITEMS[k].name, tip: ITEMS[k].tip });
  }

  function finish(W, R, ev, gate) {
    if (R.state !== 'fly') return;
    R.state = 'finish'; R.finishT = 0;
    // 时间奖励
    const par = W.par || 120, bonus = Math.max(0, Math.round((par - R.time) * 25));
    R.timeBonus = bonus; R.score += bonus;
    ev.push({ type: 'finish', gate, time: R.time, bonus });
  }

  function coins(W, R, dt, ev) {
    const f = R.f, mag = R.items.magnet > 0, rad = mag ? 34 : 3.6;
    R.coinT += dt; if (R.coinT > 0.9) R.coinStreak = 0;
    let i = lowerBound(W.coinS, R.s - (mag ? 60 : 30));
    for (; i < W.coins.length; i++) {
      const c = W.coins[i];
      if (c.s > R.s + (mag ? 70 : 30)) break;
      if (c.got) continue;
      const dx = f.p[0] - c.p[0], dy = f.p[1] - c.p[1], dz = f.p[2] - c.p[2], d = Math.hypot(dx, dy, dz);
      if (mag && d < rad) c.fly = true;
      if (c.fly) { const k = Math.min(1, (len(f.vel) + 30) * dt / Math.max(d, 0.01)); c.p[0] += dx * k; c.p[1] += dy * k; c.p[2] += dz * k; }
      if (d < (c.fly ? 4.5 : rad)) {
        c.got = true; c.gotT = R.t; R.coins++; R.coinStreak++; R.coinT = 0;
        const pts = addScore(R, 10); R.boost = Math.min(1, R.boost + 0.012);
        c.chain.got++;
        ev.push({ type: 'coin', coin: c, pts, streak: R.coinStreak });
        if (c.chain.got === c.chain.total) { const b = addScore(R, 100); ev.push({ type: 'chain', pts: b, n: c.chain.total }); }
      }
    }
  }
  function lowerBound(a, v) { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < v) lo = m + 1; else hi = m; } return lo; }

  // 碰撞：地面（浅角度擦地只掉速，角度大才算撞）、树（擦过树梢掉速，撞到树干才算撞）
  function collide(W, R, ev) {
    const f = R.f, T = W.T;
    const g = T.heightAt(f.p[0], f.p[2]);
    R.agl = f.p[1] - g;
    if (R.agl < 0.75) {
      const N = T.normalAt(f.p[0], f.p[2], 1.5);
      const vn = dot(f.vel, N), sp = len(f.vel);
      if (R.graceT > 0 || -vn < 7 + sp * 0.04 || R.state === 'finish') {
        f.p[1] = g + 0.8;
        const v = [f.vel[0] - vn * N[0] * 1.25, f.vel[1] - vn * N[1] * 1.25, f.vel[2] - vn * N[2] * 1.25];
        setVel(f, v, R.graceT > 0 ? 1 : 0.9);
        if (R.graceT <= 0 && R.state === 'fly') { R.shake = Math.max(R.shake, 0.7); ev.push({ type: 'skim', p: f.p.slice(), speed: sp }); }
      } else return crash(W, R, ev, 'ground');
    }
    // 树
    R.treeDist = 99;
    if (W.trees && R.agl < 40) {
      let hit = null;
      W.trees.each(f.p[0], f.p[2], 16, (k) => {
        const t = treeDist(W.trees, k, f.p);
        R.treeDist = Math.min(R.treeDist, Math.max(0, t.dist));
        if (t.dist < SPAN * 0.5 && !hit) hit = { k, core: t.core };
      });
      if (hit && R.graceT <= 0 && R.state === 'fly') {
        if (hit.core) return crash(W, R, ev, 'tree');
        if (!R.brushT || R.t - R.brushT > 0.35) { R.brushT = R.t; f.V *= 0.94; R.shake = Math.max(R.shake, 0.5); ev.push({ type: 'brush', p: f.p.slice(), kind: W.trees.data[hit.k * 6 + 4] }); }
      }
    }
  }
  function setVel(f, v, k) {
    const a = [v[0] - f.wind[0], v[1] - f.wind[1], v[2] - f.wind[2]], s = len(a) || 1;
    f.V = s * k; f.gam = Math.asin(clamp(a[1] / s, -1, 1)); f.psi = Math.atan2(a[0], a[2]);
    Flyer.derive(f);
  }

  function crash(W, R, ev, why) {
    const f = R.f;
    if (R.items.shield > 0) {
      R.items.shield = 0; R.graceT = 1.4;
      const g = W.T.heightAt(f.p[0], f.p[2]);
      f.p[1] = Math.max(f.p[1], g + 2.5); f.gam = Math.max(f.gam, 0.3); f.V = Math.max(f.V * 0.85, 32); Flyer.derive(f);
      R.shake = 1; ev.push({ type: 'shield', p: f.p.slice() });
      return;
    }
    R.state = 'crash'; R.crashT = 0; R.crashes++;
    if (R.combo > 0) ev.push({ type: 'comboLost', combo: R.combo });
    R.combo = 0; R.mult = 1; R.shake = 1.4;
    R.crashVel = f.vel.slice(); R.crashS = R.s;
    R.spin = [(Math.random() - 0.5) * 14, (Math.random() - 0.5) * 10, (Math.random() - 0.5) * 14];
    if (R.px.on) { R.px.on = false; R.px.pts = 0; }
    ev.push({ type: 'crash', p: f.p.slice(), why, speed: len(f.vel) });
  }

  function crashStep(W, R, dt, ev) {
    const f = R.f;
    R.crashT += dt;
    // 翻滚着往前搓一段
    const k = Math.exp(-2.6 * dt);
    R.crashVel[0] *= k; R.crashVel[2] *= k; R.crashVel[1] = R.crashVel[1] * k - 9.81 * dt;
    for (let i = 0; i < 3; i++) f.p[i] += R.crashVel[i] * dt;
    const g = W.T.heightAt(f.p[0], f.p[2]);
    if (f.p[1] < g + 0.4) { f.p[1] = g + 0.4; R.crashVel[1] = Math.abs(R.crashVel[1]) * 0.25; }
    f.phi += R.spin[2] * dt; f.pitchVis += R.spin[0] * dt * 0.3;
    if (R.crashT > 1.9) respawn(W, R, ev);
  }

  function respawn(W, R, ev) {
    const C = W.C;
    let s = Math.max(R.lastRingS + 6, (R.crashS || R.s) - 160);
    s = clamp(Math.min(s, (R.crashS || R.s) - 50), C.startS + 120, C.finishS - 60);
    const a = Course.at(C, s), b = Course.at(C, s + 12);
    const gam = Math.min(Math.atan2(b.line - a.line, 12), -0.12);
    Flyer.place(R.f, [a.x, a.line + 4, a.z], a.psi, gam, 44);
    R.s = s; R.state = 'fly'; R.graceT = 2.2; R.time += 3; R.warnT = 0; R.warn = '';
    // 重生点之后没过的光圈恢复可穿
    for (const r of W.rings) if (r.missed && r.s > s) r.missed = false;
    ev.push({ type: 'respawn' });
  }

  // 出界、掉头：先提醒，几秒后送回航线
  function bounds(W, R, dt, ev) {
    const f = R.f, a = Course.at(W.C, R.s);
    const head = Math.cos(wrapAngle(f.psi - a.psi));
    let warn = '';
    if (Math.abs(R.d) > 420) warn = '偏离航线，快飞回来';
    else if (head < -0.2 && R.s < W.C.finishS) warn = '方向反了';
    if (warn) { R.warnT += dt; R.warn = warn; if (R.warnT > 3.5 || Math.abs(R.d) > 700) { R.crashS = R.s; respawn(W, R, ev); } }
    else { R.warnT = Math.max(0, R.warnT - dt * 2); R.warn = ''; }
  }

  // 贴地：竖直离地 + 水平 8 方向探岩壁 + 离树表面，取最近
  function proximity(W, R, dt, ev) {
    const f = R.f, T = W.T, p = f.p;
    let d = R.agl;
    const rs = [3, 6, 10, 14, 18];
    for (let k = 0; k < 8; k++) {
      const an = k * Math.PI / 4, cx = Math.cos(an), cz = Math.sin(an);
      for (const r of rs) {
        if (r >= d) break;
        if (T.heightAt(p[0] + cx * r, p[2] + cz * r) > p[1] - 0.5) { d = Math.min(d, r - 1.5); break; }
      }
    }
    d = Math.max(0, Math.min(d, R.treeDist));
    R.prox = d;
    const P = R.px;
    const sp = len(f.vel);
    if (d < PROX_R && sp > 22 && R.state === 'fly') {
      P.pts += dt * Math.pow(PROX_R - d, 1.55) * 0.75 * (sp / 45);
      P.t += dt; P.grace = 0.7; P.on = true;
      if (d < 4.5 && R.nearCD <= 0) { R.nearCD = 1.3; const pts = addScore(R, 60); ev.push({ type: 'nearMiss', pts }); }
    } else if (P.on) {
      P.grace -= dt;
      if (P.grace <= 0) {
        const raw = Math.round(P.pts);
        if (raw >= 15) { const pts = addScore(R, raw); P.best = Math.max(P.best, P.t); ev.push({ type: 'proxBank', pts, t: P.t }); }
        P.on = false; P.pts = 0; P.t = 0;
      }
    }
  }

  // 下一个还没过的光圈
  function nextRing(W, R) { for (const r of W.rings) if (!r.hit && !r.missed && r.s > R.s - 10) return r; return null; }

  // 一局里所有得分项的汇总（结算界面用）
  function totals(W) { return { rings: W.rings.filter((r) => r.type !== 'finish').length, coins: W.coins.length }; }

  return { setup, newRun, jump, step, nextRing, totals, ITEMS, RING_R, treeDist };
})();
