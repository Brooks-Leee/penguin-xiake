'use strict';
/* 火箭飞鼠：地形。
   生成：CPU 先按航线算“最近航线点”网格和平滑的区域底座，GPU 逐像素雕出谷底、岩壁、群山，
   高度打包成 24 位存进 RGBA8，再读回 CPU——画面和碰撞用的是同一份数据。
   近景 8 千米见方（4 米一格），远景 64 千米见方（128 米一格），远处落成雾里的平原。
   渲染：CDLOD 四叉树挑节点，实例化画同一块网格，顶点按距离向粗一级平滑变形，不留裂缝 */
const Terrain = (() => {
  const LEAF = 32, LEVELS = 13, ROOT = LEAF * (1 << (LEVELS - 1));
  const NEAR_SIZE = 8192, FAR_SIZE = 65536, IDX = 256, BASE = 128;

  function create(gl, C, Q, mk) {
    const T = { LEAF, LEVELS };
    const near = { x0: -NEAR_SIZE / 2, z0: -NEAR_SIZE / 2, size: NEAR_SIZE, res: Q.nearRes };
    const far = { x0: -FAR_SIZE / 2, z0: -FAR_SIZE / 2, size: FAR_SIZE, res: Q.farRes };
    near.cell = near.size / near.res; far.cell = far.size / far.res;
    T.near = near; T.far = far;
    const vec4M = (M) => [M.x0, M.z0, M.cell, M.res];
    T.uNear = vec4M(near); T.uFar = vec4M(far);

    // ---------- CPU：航线纹理、最近点索引、区域底座 ----------
    function pathTexture() {
      const n = C.n, P = C.prm, d = new Float32Array(n * 5 * 4);
      const put = (row, i, a, b, c, e) => { const k = (row * n + i) * 4; d[k] = a; d[k + 1] = b; d[k + 2] = c; d[k + 3] = e; };
      for (let i = 0; i < n; i++) {
        put(0, i, C.x[i], C.z[i], C.floor[i], C.line[i]);
        put(1, i, P.Hw[i], P.w0[i], P.w1[i], P.kOut[i]);
        put(2, i, P.kLin[i], P.kDrop[i], P.rough[i], P.flatW[i]);
        put(3, i, P.W1[i], P.W2[i], P.forest[i], P.river[i]);
        put(4, i, P.off[i], C.psi[i], C.s[i], 0);
      }
      return GLU.tex(n, 5, gl.RGBA32F, gl.RGBA, gl.FLOAT, d, { filter: gl.NEAREST });
    }
    function idxGrid() {
      const g = new Float32Array(IDX * IDX), cs = near.size / IDX;
      for (let j = 0; j < IDX; j++) for (let i = 0; i < IDX; i++) {
        const x = near.x0 + (i + 0.5) * cs, z = near.z0 + (j + 0.5) * cs;
        let best = 1e18, bi = 0;
        for (let k = 0; k < C.n; k += 6) { const dx = C.x[k] - x, dz = C.z[k] - z, d = dx * dx + dz * dz; if (d < best) { best = d; bi = k; } }
        for (let k = Math.max(0, bi - 6); k <= Math.min(C.n - 1, bi + 6); k++) { const dx = C.x[k] - x, dz = C.z[k] - z, d = dx * dx + dz * dz; if (d < best) { best = d; bi = k; } }
        g[j * IDX + i] = bi;
      }
      return GLU.tex(IDX, IDX, gl.R32F, gl.RED, gl.FLOAT, g, { filter: gl.NEAREST });
    }
    // 底座：沿航线各点“谷底 + 周边抬升”的高斯加权平均（近处 450 米、远处 3500 米的核），处处光滑
    function baseGrid(x0, z0, size) {
      const out = new Float32Array(BASE * BASE * 4), cs = size / BASE, S1 = 450, S2 = 3500;
      const v = new Float32Array(C.n); for (let k = 0; k < C.n; k++) v[k] = C.floor[k] + C.prm.off[k];
      for (let j = 0; j < BASE; j++) for (let i = 0; i < BASE; i++) {
        const x = x0 + (i + 0.5) * cs, z = z0 + (j + 0.5) * cs;
        let sw = 0, sv = 0, bw = 0, bv = 0, md = 1e18;
        for (let k = 0; k < C.n; k += 2) {
          const dx = C.x[k] - x, dz = C.z[k] - z, d2 = dx * dx + dz * dz;
          if (d2 < md) md = d2;
          if (d2 < 9 * S1 * S1) { const w = Math.exp(-d2 / (S1 * S1)); sw += w; sv += w * v[k]; }
          if ((k & 7) === 0) { const w = Math.exp(-d2 / (S2 * S2)); bw += w; bv += w * v[k]; }
        }
        const den = sw + 1e-4 * bw, o = (j * BASE + i) * 4;
        out[o] = den > 1e-250 ? (sv + 1e-4 * bv) / den : 1500;
        out[o + 1] = Math.sqrt(md);
      }
      return GLU.tex(BASE, BASE, gl.RGBA32F, gl.RGBA, gl.FLOAT, out, { filter: gl.NEAREST });
    }

    // ---------- GPU 生成 ----------
    const decode = (px, n) => { const h = new Float32Array(n); for (let i = 0; i < n; i++) h[i] = (px[i * 4] * 65536 + px[i * 4 + 1] * 256 + px[i * 4 + 2]) * (5000 / 16777215) - 500; return h; };
    function runPass(fbo, res, strips) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.viewport(0, 0, res, res);
      gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE);
      gl.enable(gl.SCISSOR_TEST);
      const h = Math.ceil(res / strips);
      for (let y = 0; y < res; y += h) { gl.scissor(0, y, res, Math.min(h, res - y)); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.flush(); }
      gl.disable(gl.SCISSOR_TEST);
    }
    function colorFBO(texs) {
      const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      texs.forEach((t, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0));
      gl.drawBuffers(texs.map((t, i) => gl.COLOR_ATTACHMENT0 + i));
      return f;
    }
    const mipTex = (res) => GLU.tex(res, res, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, null, { filter: gl.LINEAR });
    function finishMips(t) {
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.generateMipmap(gl.TEXTURE_2D);
    }

    const steps = [];
    let pathT, idxT, baseNT, baseFT, genP, normP;
    steps.push(['勘测航线', () => {
      pathT = pathTexture(); idxT = idxGrid();
      baseNT = baseGrid(near.x0, near.z0, near.size);
      baseFT = baseGrid(far.x0, far.z0, far.size);
      genP = mk(SHF.fsVS, SHF.noise + SHF.genFS, 'gen');
      normP = mk(SHF.fsVS, SHF.noise + SHF.normalFS, 'normal');
    }]);
    function genMap(M, keepInfo) {
      const tH = GLU.tex(M.res, M.res, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, null, { filter: gl.NEAREST });
      const tI = mipTex(M.res);
      const f = colorFBO([tH, tI]);
      gl.useProgram(genP.p);
      const u = genP.u;
      gl.uniform4f(u.uMap, M.x0, M.z0, M.cell, M.res);
      gl.uniform4f(u.uNearR, near.x0, near.z0, near.size, IDX);
      gl.uniform4f(u.uBaseNR, near.x0, near.z0, near.size, BASE);
      gl.uniform4f(u.uBaseFR, far.x0, far.z0, far.size, BASE);
      gl.uniform4f(u.uLake, C.lake.x, C.lake.z, C.lake.r, C.lake.level);
      gl.uniform3f(u.uFade, 0, 0, 23000);
      gl.uniform1i(u.uNS, C.n);
      [[pathT, 'uPath'], [idxT, 'uIdx'], [baseNT, 'uBaseN'], [baseFT, 'uBaseF']].forEach(([t, name], i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(u[name], i); });
      runPass(f, M.res, Math.max(1, M.res / 256));
      const px = new Uint8Array(M.res * M.res * 4);
      gl.readBuffer(gl.COLOR_ATTACHMENT0);
      gl.readPixels(0, 0, M.res, M.res, gl.RGBA, gl.UNSIGNED_BYTE, px);
      M.h = decode(px, M.res * M.res);
      if (keepInfo) { gl.readBuffer(gl.COLOR_ATTACHMENT1); gl.readPixels(0, 0, M.res, M.res, gl.RGBA, gl.UNSIGNED_BYTE, px); M.info = px; }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteFramebuffer(f);
      finishMips(tI);
      M.tH = tH; M.tI = tI;
      // 法线
      const tN = mipTex(M.res), fn = colorFBO([tN]);
      gl.useProgram(normP.p);
      gl.uniform4f(normP.u.uMap, M.x0, M.z0, M.cell, M.res);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tH); gl.uniform1i(normP.u.uH, 0);
      runPass(fn, M.res, 1);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteFramebuffer(fn);
      finishMips(tN);
      M.tN = tN;
      M.pyr = pyramid(M.h, M.res);
    }
    steps.push(['雕刻远山', () => genMap(far, false)]);
    steps.push(['雕刻峡谷', () => genMap(near, true)]);
    steps.push(['收拾', () => { [pathT, idxT, baseNT, baseFT].forEach((t) => gl.deleteTexture(t)); gl.deleteProgram(genP.p); }]);
    T.steps = steps;

    // ---------- 烘焙：太阳阴影 + 环境光遮蔽（换太阳角度时重烘） ----------
    let bakeP = null;
    T.bake = function (sunDir) {
      if (!bakeP) bakeP = mk(SHF.fsVS, SHF.noise + SHF.height + SHF.bakeFS, 'bake');
      for (const [M, res] of [[near, Q.bakeRes], [far, far.res]]) {
        if (!M.tB || M.bakeRes !== res) { if (M.tB) gl.deleteTexture(M.tB); M.tB = mipTex(res); M.bakeRes = res; }
        const f = colorFBO([M.tB]);
        gl.useProgram(bakeP.p);
        T.bindHeights(bakeP, 0);
        gl.uniform4f(bakeP.u.uMap, M.x0, M.z0, M.size / res, res);
        gl.uniform3fv(bakeP.u.uSunDir, sunDir);
        runPass(f, res, Math.max(1, res / 128));
        gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteFramebuffer(f);
        finishMips(M.tB);
      }
    };
    // 把高度图和映射参数绑到程序上（从 unit 号起占两个）
    T.bindHeights = function (pr, unit) {
      gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, near.tH); gl.uniform1i(pr.u.uHN, unit);
      gl.activeTexture(gl.TEXTURE0 + unit + 1); gl.bindTexture(gl.TEXTURE_2D, far.tH); gl.uniform1i(pr.u.uHF, unit + 1);
      gl.uniform4fv(pr.u.uNearM, T.uNear); gl.uniform4fv(pr.u.uFarM, T.uFar);
      return unit + 2;
    };

    // ---------- CPU 查询（与着色器同一套插值） ----------
    function mapH(M, x, z) {
      const u = (x - M.x0) / M.cell - 0.5, v = (z - M.z0) / M.cell - 0.5, r = M.res - 1;
      const i = Math.floor(u), j = Math.floor(v), fx = u - i, fz = v - j;
      const i0 = clamp(i, 0, r), i1 = clamp(i + 1, 0, r), j0 = clamp(j, 0, r), j1 = clamp(j + 1, 0, r), h = M.h;
      const a = h[j0 * M.res + i0], b = h[j0 * M.res + i1], c = h[j1 * M.res + i0], d = h[j1 * M.res + i1];
      const ab = a + (b - a) * fx, cd = c + (d - c) * fx;
      return ab + (cd - ab) * fz;
    }
    function nearW(x, z) {
      const u = (x - near.x0) / near.size, v = (z - near.z0) / near.size;
      return smoothstep(16, 200, Math.min(u, v, 1 - u, 1 - v) * near.size);
    }
    T.heightAt = (x, z) => { const hf = mapH(far, x, z), w = nearW(x, z); return w > 0 ? hf + (mapH(near, x, z) - hf) * w : hf; };
    T.normalAt = (x, z, e = 2) => { const dx = T.heightAt(x - e, z) - T.heightAt(x + e, z), dz = T.heightAt(x, z - e) - T.heightAt(x, z + e); return norm3([dx, 2 * e, dz]); };
    // 近景信息图：r 林木 g 溪流 b 离航线距离
    T.infoAt = (x, z, ch) => {
      const M = near; if (!M.info) return 0;
      const i = Math.floor((x - M.x0) / M.cell), j = Math.floor((z - M.z0) / M.cell);
      if (i < 0 || j < 0 || i >= M.res || j >= M.res) return 0;
      return M.info[(j * M.res + i) * 4 + ch] / 255;
    };

    // ---------- 最小/最大高度金字塔（给四叉树节点算包围盒） ----------
    function pyramid(h, R) {
      const P = [{ res: R, mn: h, mx: h }];
      let r = R, mn = h, mx = h;
      while (r > 1) {
        const r2 = r >> 1, a = new Float32Array(r2 * r2), b = new Float32Array(r2 * r2);
        for (let j = 0; j < r2; j++) for (let i = 0; i < r2; i++) {
          const k0 = (2 * j) * r + 2 * i, k1 = k0 + r;
          a[j * r2 + i] = Math.min(mn[k0], mn[k0 + 1], mn[k1], mn[k1 + 1]);
          b[j * r2 + i] = Math.max(mx[k0], mx[k0 + 1], mx[k1], mx[k1 + 1]);
        }
        P.push({ res: r2, mn: a, mx: b }); r = r2; mn = a; mx = b;
      }
      return P;
    }
    function rangeMM(M, x0, z0, x1, z1, out) {
      const R = M.res - 1;
      const i0 = clamp(Math.floor((x0 - M.x0) / M.cell - 0.5), 0, R), i1 = clamp(Math.floor((x1 - M.x0) / M.cell - 0.5) + 1, 0, R);
      const j0 = clamp(Math.floor((z0 - M.z0) / M.cell - 0.5), 0, R), j1 = clamp(Math.floor((z1 - M.z0) / M.cell - 0.5) + 1, 0, R);
      let k = 0; while (((i1 - i0) >> k) > 1 || ((j1 - j0) >> k) > 1) k++;
      const L = M.pyr[Math.min(k, M.pyr.length - 1)];
      for (let j = j0 >> k; j <= j1 >> k; j++) for (let i = i0 >> k; i <= i1 >> k; i++) {
        const q = j * L.res + i; if (L.mn[q] < out[0]) out[0] = L.mn[q]; if (L.mx[q] > out[1]) out[1] = L.mx[q];
      }
    }
    const bb = [0, 0];
    function nodeMM(x0, z0, s) {
      bb[0] = 1e9; bb[1] = -1e9;
      const x1 = x0 + s, z1 = z0 + s, m = 210;
      const inside = x0 > near.x0 + m && z0 > near.z0 + m && x1 < near.x0 + near.size - m && z1 < near.z0 + near.size - m;
      const touch = x1 > near.x0 && z1 > near.z0 && x0 < near.x0 + near.size && z0 < near.z0 + near.size;
      if (!inside) rangeMM(far, x0, z0, x1, z1, bb);
      if (touch) rangeMM(near, x0, z0, x1, z1, bb);
      bb[0] -= 2; bb[1] += 2;
      return bb;
    }

    // ---------- 网格与实例缓冲 ----------
    const G = Q.grid;
    function gridMesh(n) {
      const v = new Float32Array((n + 1) * (n + 1) * 2); let k = 0;
      for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { v[k++] = i; v[k++] = j; }
      const idx = new Uint16Array(n * n * 6); k = 0;
      const id = (i, j) => j * (n + 1) + i;
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        idx[k++] = id(i, j); idx[k++] = id(i, j + 1); idx[k++] = id(i + 1, j);
        idx[k++] = id(i + 1, j); idx[k++] = id(i, j + 1); idx[k++] = id(i + 1, j + 1);
      }
      return { v, idx };
    }
    const meshes = [gridMesh(G), gridMesh(G / 2)];
    const MAXI = 6000;
    const lists = {};
    for (const pass of ['near', 'far']) for (const m of [0, 1]) {
      const inst = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, inst); gl.bufferData(gl.ARRAY_BUFFER, MAXI * 16, gl.DYNAMIC_DRAW);
      const v = GLU.vao([{ loc: 0, size: 2, data: meshes[m].v }, { loc: 1, size: 4, buf: inst, divisor: 1 }], meshes[m].idx);
      lists[pass + m] = { inst, vao: v.vao, data: new Float32Array(MAXI * 4), n: 0, count: meshes[m].idx.length };
    }
    // 每层的 LOD 距离与变形区间
    const ranges = [], morph = new Float32Array(14 * 4);
    for (let L = 0; L < LEVELS; L++) {
      ranges[L] = Q.r0 * Math.pow(2, L);
      const a = ranges[L] * 0.8, b = ranges[L] * 0.97;
      morph[L * 4] = a; morph[L * 4 + 1] = 1 / (b - a);
    }
    T.ranges = ranges;

    // ---------- 四叉树挑节点 ----------
    const planes = new Float32Array(16);
    let cx = 0, cy = 0, cz = 0, splitNear = 2600, splitFar = 1800;
    T.stats = { nodes: 0 };
    function frustum(vp) {
      for (let p = 0; p < 4; p++) {
        const r = p >> 1, s = p & 1 ? -1 : 1;
        for (let c = 0; c < 4; c++) planes[p * 4 + c] = vp[c * 4 + 3] + s * vp[c * 4 + r];
      }
    }
    function visible(x0, y0, z0, x1, y1, z1) {
      for (let p = 0; p < 4; p++) {
        const a = planes[p * 4], b = planes[p * 4 + 1], c = planes[p * 4 + 2], d = planes[p * 4 + 3];
        if (a * (a > 0 ? x1 : x0) + b * (b > 0 ? y1 : y0) + c * (c > 0 ? z1 : z0) + d < 0) return false;
      }
      return true;
    }
    const minD = (x0, y0, z0, x1, y1, z1) => Math.hypot(Math.max(x0 - cx, 0, cx - x1), Math.max(y0 - cy, 0, cy - y1), Math.max(z0 - cz, 0, cz - z1));
    const maxD = (x0, y0, z0, x1, y1, z1) => Math.hypot(Math.max(cx - x0, x1 - cx), Math.max(cy - y0, y1 - cy), Math.max(cz - z0, z1 - cz));
    function add(x0, z0, cell, L, m, y0, y1, s) {
      const x1 = x0 + s, z1 = z0 + s;
      const dn = minD(x0, y0, z0, x1, y1, z1), df = maxD(x0, y0, z0, x1, y1, z1);
      if (dn < splitNear) push(lists['near' + m], x0, z0, cell, L);
      if (df > splitFar) push(lists['far' + m], x0, z0, cell, L);
      T.stats.nodes++;
    }
    function push(l, x0, z0, cell, L) { if (l.n >= MAXI) return; const o = l.n * 4; l.data[o] = x0; l.data[o + 1] = z0; l.data[o + 2] = cell; l.data[o + 3] = L; l.n++; }
    // 返回 0 = 不在本层范围，1 = 已处理（画了或被视锥剔除）
    function visit(x0, z0, L) {
      const s = LEAF * (1 << L), m = nodeMM(x0, z0, s), y0 = m[0], y1 = m[1];
      const x1 = x0 + s, z1 = z0 + s;
      if (minD(x0, y0, z0, x1, y1, z1) > ranges[L]) return 0;
      if (!visible(x0, y0, z0, x1, y1, z1)) return 1;
      if (L === 0 || minD(x0, y0, z0, x1, y1, z1) > ranges[L - 1]) { add(x0, z0, s / G, L, 0, y0, y1, s); return 1; }
      const h = s / 2;
      for (let q = 0; q < 4; q++) {
        const qx = x0 + (q & 1) * h, qz = z0 + (q >> 1) * h;
        if (!visit(qx, qz, L - 1)) {
          // 子节点不在细一级的范围：用本层的分辨率画这一角
          const mm = nodeMM(qx, qz, h); const a = mm[0], b = mm[1];
          if (visible(qx, a, qz, qx + h, b, qz + h)) add(qx, qz, s / G, L, 1, a, b, h);
        }
      }
      return 1;
    }
    T.select = function (cam, vp, sNear, sFar) {
      cx = cam[0]; cy = cam[1]; cz = cam[2]; splitNear = sNear; splitFar = sFar;
      frustum(vp);
      for (const k in lists) lists[k].n = 0;
      T.stats.nodes = 0;
      visit(-ROOT / 2, -ROOT / 2, LEVELS - 1);
      for (const k in lists) { const l = lists[k]; if (!l.n) continue; gl.bindBuffer(gl.ARRAY_BUFFER, l.inst); gl.bufferSubData(gl.ARRAY_BUFFER, 0, l.data, 0, l.n * 4); }
    };
    T.draw = function (pr, pass) {
      gl.uniform4fv(pr.u.uMorph, morph);
      for (const m of [0, 1]) {
        const l = lists[pass + m]; if (!l.n) continue;
        gl.bindVertexArray(l.vao);
        gl.drawElementsInstanced(gl.TRIANGLES, l.count, gl.UNSIGNED_SHORT, 0, l.n);
      }
      gl.bindVertexArray(null);
    };
    return T;
  }
  return { create, NEAR_SIZE, FAR_SIZE };
})();
