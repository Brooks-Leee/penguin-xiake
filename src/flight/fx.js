'use strict';
/* 火箭飞鼠：粒子特效——翼尖尾迹、火箭喷焰、金币闪光、穿环爆光、雪雾、气流线、撞击碎屑 */
const FX = (() => {
  const MAX = 6000;
  // 每个粒子 20 个浮点：位置3 速度3 寿命 总寿命 大小0 大小1 颜色3 不透明度 拉伸 阻力 重力 加性? 拉伸方向3
  const S = 20;

  function create(gl, mk) {
    const P = new Float32Array(MAX * S);
    let n = 0;
    const out = [new Float32Array(MAX * 12), new Float32Array(MAX * 12)];   // 0 加性，1 透明
    const cnt = [0, 0];
    const prog = mk(SHF.partVS, SHF.partFS, 'part');
    const bufs = [], vaos = [];
    for (let k = 0; k < 2; k++) {
      const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, out[k].byteLength, gl.DYNAMIC_DRAW);
      const v = gl.createVertexArray(); gl.bindVertexArray(v);
      for (let i = 0; i < 3; i++) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 48, i * 16); gl.vertexAttribDivisor(i, 1); }
      gl.bindVertexArray(null);
      bufs.push(b); vaos.push(v);
    }

    // o: {p, v, life, s0, s1, c:[r,g,b], a, stretch, drag, grav, add, dir}
    function emit(o) {
      if (n >= MAX) return;
      const i = n++ * S;
      P[i] = o.p[0]; P[i + 1] = o.p[1]; P[i + 2] = o.p[2];
      const v = o.v || [0, 0, 0]; P[i + 3] = v[0]; P[i + 4] = v[1]; P[i + 5] = v[2];
      P[i + 6] = 0; P[i + 7] = o.life || 1;
      P[i + 8] = o.s0 != null ? o.s0 : 0.5; P[i + 9] = o.s1 != null ? o.s1 : P[i + 8];
      P[i + 10] = o.c[0]; P[i + 11] = o.c[1]; P[i + 12] = o.c[2]; P[i + 13] = o.a != null ? o.a : 1;
      P[i + 14] = o.stretch || 0; P[i + 15] = o.drag || 0; P[i + 16] = o.grav || 0; P[i + 17] = o.add ? 1 : 0;
      const d = o.dir || v; P[i + 18] = d[0]; P[i + 19] = d[1];
      // 方向 z 塞进拉伸里不够位置，单独存一份
      dz[n - 1] = d[2];
    }
    const dz = new Float32Array(MAX);

    function update(dt) {
      let w = 0;
      for (let r = 0; r < n; r++) {
        const i = r * S;
        P[i + 6] += dt;
        if (P[i + 6] >= P[i + 7]) continue;
        const k = Math.exp(-P[i + 15] * dt);
        P[i + 3] *= k; P[i + 4] = P[i + 4] * k - P[i + 16] * dt; P[i + 5] *= k;
        P[i] += P[i + 3] * dt; P[i + 1] += P[i + 4] * dt; P[i + 2] += P[i + 5] * dt;
        if (w !== r) { P.copyWithin(w * S, i, i + S); dz[w] = dz[r]; }
        w++;
      }
      n = w;
    }

    // 填实例缓冲：大小随寿命插值，透明度淡入淡出
    function build(cam) {
      cnt[0] = cnt[1] = 0;
      for (let r = 0; r < n; r++) {
        const i = r * S, t = P[i + 6] / P[i + 7];
        const k = P[i + 17] > 0.5 ? 0 : 1, o = out[k], j = cnt[k]++ * 12;
        const fade = Math.min(1, t * 8) * (1 - t) * (1 - t * 0.3);
        o[j] = P[i]; o[j + 1] = P[i + 1]; o[j + 2] = P[i + 2]; o[j + 3] = P[i + 8] + (P[i + 9] - P[i + 8]) * t;
        o[j + 4] = P[i + 10]; o[j + 5] = P[i + 11]; o[j + 6] = P[i + 12]; o[j + 7] = P[i + 13] * fade;
        o[j + 8] = P[i + 18]; o[j + 9] = P[i + 19]; o[j + 10] = dz[r]; o[j + 11] = P[i + 14];
      }
    }

    function draw(setUniforms, camR, camU) {
      if (!n) return;
      gl.useProgram(prog.p); setUniforms(prog);
      gl.uniform3fv(prog.u.uCamR, camR); gl.uniform3fv(prog.u.uCamU, camU);
      gl.enable(gl.BLEND); gl.depthMask(false);
      for (const k of [1, 0]) {
        if (!cnt[k]) continue;
        if (k === 0) gl.blendFunc(gl.ONE, gl.ONE); else gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.bindBuffer(gl.ARRAY_BUFFER, bufs[k]); gl.bufferSubData(gl.ARRAY_BUFFER, 0, out[k], 0, cnt[k] * 12);
        gl.bindVertexArray(vaos[k]); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, cnt[k]);
      }
      gl.disable(gl.BLEND); gl.depthMask(true);
    }

    return { emit, update, build, draw, get count() { return n; }, clear() { n = 0; } };
  }

  // ---------- 常用效果 ----------
  const rnd = Math.random;
  const sph = (k) => { const u = rnd() * 2 - 1, a = rnd() * TAU, s = Math.sqrt(1 - u * u); return [Math.cos(a) * s * k, u * k, Math.sin(a) * s * k]; };

  function burst(fx, p, col, num, speed, o = {}) {
    for (let i = 0; i < num; i++) {
      const v = sph(speed * (0.4 + rnd() * 0.6));
      if (o.base) { v[0] += o.base[0]; v[1] += o.base[1]; v[2] += o.base[2]; }
      if (o.up) { v[1] = Math.abs(v[1]) + o.up * (0.5 + rnd() * 0.5); }
      fx.emit({ p: [p[0] + (rnd() - 0.5) * (o.spread || 0), p[1] + (rnd() - 0.5) * (o.spread || 0), p[2] + (rnd() - 0.5) * (o.spread || 0)], v,
        life: (o.life || 0.8) * (0.6 + rnd() * 0.6), s0: o.s0 || 0.3, s1: o.s1 || 0.05, c: col, a: o.a || 1, stretch: o.stretch || 0,
        drag: o.drag || 2, grav: o.grav || 0, add: o.add !== false, dir: v });
    }
  }

  // 穿环：沿着环一圈往外炸开
  function ringBurst(fx, ring, col) {
    const Z = ring.n, X = norm3([Z[2], 0, -Z[0]]), Y = [Z[1] * X[2] - Z[2] * X[1], Z[2] * X[0] - Z[0] * X[2], Z[0] * X[1] - Z[1] * X[0]];
    const N = 90;
    for (let i = 0; i < N; i++) {
      const a = i / N * TAU + rnd() * 0.05, c = Math.cos(a), s = Math.sin(a);
      const d = [X[0] * c + Y[0] * s, X[1] * c + Y[1] * s, X[2] * c + Y[2] * s];
      const p = [ring.p[0] + d[0] * ring.R, ring.p[1] + d[1] * ring.R, ring.p[2] + d[2] * ring.R];
      const sp = 6 + rnd() * 10;
      const v = [d[0] * sp + Z[0] * (rnd() * 4), d[1] * sp + Z[1] * (rnd() * 4), d[2] * sp + Z[2] * (rnd() * 4)];
      fx.emit({ p, v, life: 0.7 + rnd() * 0.5, s0: 0.5, s1: 0.1, c: col, a: 1, stretch: 1.5, drag: 2.2, add: true, dir: v });
    }
  }

  return { create, burst, ringBurst, sph };
})();
