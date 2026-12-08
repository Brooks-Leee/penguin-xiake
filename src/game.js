'use strict';
/* 企鹅侠客：主循环——角色控制、草与水的交互、渲染管线与界面 */
(() => {
  const $ = (id) => document.getElementById(id);
  const canvas = $('c');
  const fail = (msg) => { const l = $('load'); l.classList.add('err'); l.classList.remove('gone'); l.textContent = msg; };
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: true, stencil: false, powerPreference: 'high-performance' });
  let finishModelSetup;
  const modelSetup = new Promise(resolve => { finishModelSetup = resolve; });
  window.PenguinGLB = {
    async add(source, options) {
      const addModel = await modelSetup;
      if (addModel instanceof Error) throw addModel;
      return addModel(source, options);
    },
  };
  if (!gl) {
    const error = new Error('这个浏览器不支持 WebGL2，换新版 Chrome、Edge 或 Safari 试试');
    finishModelSetup(error);
    fail(error.message);
    return;
  }
  GLU.gl = gl;
  const HDR = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
  gl.getExtension('OES_texture_float_linear');
  const RT = HDR ? { ifmt: gl.RGBA16F, type: gl.HALF_FLOAT } : { ifmt: gl.RGBA8, type: gl.UNSIGNED_BYTE };
  let DEFS = HDR ? '' : '#define ENC8\n';
  const mkProg = (vs, fs, name) => GLU.program(SH.head + DEFS + SH.common + vs, SH.head + DEFS + SH.common + fs, name);

  const QUAL = {
    high: { sp: 0.048, inner: 10.5, outerSp: 0.095, verts: 11, maxPx: 2.8e6, dpr: 1.75, msaa: 4, shadow: 1536, label: '高' },
    mid: { sp: 0.06, inner: 9.2, outerSp: 0.12, verts: 9, maxPx: 1.6e6, dpr: 1.35, msaa: 2, shadow: 1024, label: '中' },
    low: { sp: 0.075, inner: 8, outerSp: 0.15, verts: 7, maxPx: 0.9e6, dpr: 1, msaa: 0, shadow: 1024, label: '低' },
  };
  const store = { get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* 无存储也能玩 */ } } };
  const params = new URLSearchParams(location.search);
  const coarse = matchMedia('(pointer: coarse)').matches || /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  let qName = params.get('q') || store.get('pxq') || (coarse ? 'mid' : 'high');
  if (!QUAL[qName]) qName = 'mid';
  const DEFAULT_SETTINGS = { blur: 0.18, band: 0.085, sat: 1.08, time: 0.34, mtime: 0.3, wind: 1.0, vol: 0.75 };
  const S = { ...DEFAULT_SETTINGS, rain: false, music: true };
  try { Object.assign(S, JSON.parse(store.get('pxs') || '{}')); } catch (e) { /* 忽略坏存档 */ }
  S.rain = false;

  requestAnimationFrame(() => setTimeout(() => { try { start(); } catch (e) { finishModelSetup(e); console.error(e); fail('出错了：' + e.message); } }, 40));

  function start() {
    document.body.dataset.map = MAP;
    const W = buildWorld();
    const N = WORLD.n;
    const models = new Set();
    const modelAssets = new Map();

    async function addModel(source, { x = W.spawn.x, z = W.spawn.z, y, scale = 1, rotationY = 0, castShadow = true, tint = null } = {}) {
      // 发布到别处时文件可能换了网址：页面可以用 window.PX_ASSETS 把仓库里的相对路径映射过去
      if (typeof source === 'string' && window.PX_ASSETS && window.PX_ASSETS[source]) source = window.PX_ASSETS[source];
      const groundY = y ?? W.heightAt(x, z);
      if (![x, groundY, z, scale, rotationY].every(Number.isFinite) || scale <= 0) {
        throw new Error('GLB 模型的位置、正缩放和旋转需要为有限数值');
      }
      const key = typeof source === 'string' || source instanceof URL ? new URL(source, document.baseURI).href : source;
      let entry = modelAssets.get(key);
      if (!entry) {
        entry = { promise: GLB.load(key), refs: 0 };
        modelAssets.set(key, entry);
      }
      entry.refs++;
      let asset;
      try {
        asset = await entry.promise;
      } catch (error) {
        if (--entry.refs === 0) modelAssets.delete(key);
        throw error;
      }

      const transform = M4.create();
      M4.translate(transform, x, groundY, z);
      M4.rotY(transform, rotationY);
      M4.scale(transform, scale, scale, scale);
      const parts = asset.parts.map(part => {
        const matrix = M4.mul(M4.create(), transform, part.matrix);
        const determinant = matrix[0] * (matrix[5] * matrix[10] - matrix[6] * matrix[9]) -
          matrix[4] * (matrix[1] * matrix[10] - matrix[2] * matrix[9]) +
          matrix[8] * (matrix[1] * matrix[6] - matrix[2] * matrix[5]);
        return { ...part, matrix, mirrored: determinant < 0, normalMatrix: M4.normalMat(matrix) };
      });
      const model = { parts, castShadow, tint };   // tint：整体乘一层底色，[r, g, b]
      models.add(model);
      return {
        remove() {
          if (!models.delete(model)) return;
          if (--entry.refs === 0) {
            asset.dispose();
            modelAssets.delete(key);
          }
        },
      };
    }
    const QUEST_KILLS = 7;
    let bossWarp = false;
    if (W.marsh) DEFS += '#define MARSH\n';
    $('title').querySelector('span').textContent = W.name;
    $('timeLabel').textContent = W.marsh ? '夕阳高度' : '时辰';
    if (!W.marsh) {
      $('foeCount').textContent = '任务：击杀 0/' + QUEST_KILLS + ' 只前往 Boss 关';
      $('foeCount').hidden = false;
    }

    // ---------- 纹理与渲染目标 ----------
    const worldTex = GLU.tex(N, N, gl.RGBA16F, gl.RGBA, gl.FLOAT, W.tex);
    const noiseTex = GLU.tex(256, 256, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, makeNoiseData(256), { wrap: gl.REPEAT, mip: true });

    // 交互贴图双输出：A 弹簧场，B 割草/足印/残留倒伏
    const IN = { size: 640, world: 40, ox: 0, oz: 0, a: [], b: [], fbo: [], cur: 0 };
    for (let i = 0; i < 2; i++) {
      const ta = GLU.tex(IN.size, IN.size, RT.ifmt, gl.RGBA, RT.type, null), tb = GLU.tex(IN.size, IN.size, RT.ifmt, gl.RGBA, RT.type, null);
      const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, ta, 0);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, tb, 0);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
      gl.clearBufferfv(gl.COLOR, 0, HDR ? [0, 0, 0, 0] : [0.5, 0.5, 0.5, 0.5]);
      gl.clearBufferfv(gl.COLOR, 1, HDR ? [0, 0, 0, 0] : [0, 0, 0.5, 0.5]);
      IN.a.push(ta); IN.b.push(tb); IN.fbo.push(f);
    }

    // 水波模拟：池塘图固定罩住池塘；芦苇荡满地是水，窗口跟着企鹅走
    const SIM = { n: 512, ox: W.marsh ? W.spawn.x - 15 : POND.x - 15.5, oz: W.marsh ? W.spawn.z - 15 : POND.z - 14.5, size: 30, tex: [], fbo: [], cur: 0, on: HDR, follow: !!W.marsh };
    if (HDR) {
      for (let i = 0; i < 2; i++) { const t = GLU.tex(SIM.n, SIM.n, RT.ifmt, gl.RGBA, RT.type, null); const fb = GLU.fbo(t); SIM.tex.push(t); SIM.fbo.push(fb.f); if (!fb.ok) SIM.on = false; }
      for (const f of SIM.fbo) { gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); }
    }
    if (!SIM.on) { const t = GLU.tex(1, 1, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); SIM.tex = [t, t]; }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    const shadow = { size: 0, tex: null, fbo: null };
    function makeShadow(size) {
      if (shadow.size === size) return;
      if (shadow.tex) { gl.deleteTexture(shadow.tex); gl.deleteFramebuffer(shadow.fbo); }
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, size, size, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
      shadow.tex = t; shadow.fbo = GLU.fbo(null, t).f; shadow.size = size;
    }

    const SC = { w: 0, h: 0, q: '', ms: null, rb: [], tex: null, fbo: null, half: [], hw: 0, hh: 0 };
    function pickSamples(want) {
      if (!want) return 0;
      try { const s = gl.getInternalformatParameter(gl.RENDERBUFFER, RT.ifmt, gl.SAMPLES); let best = 0; for (const v of s || []) if (v <= want && v > best) best = v; return best; } catch (e) { return 0; }
    }
    function resize() {
      const q = QUAL[qName];
      let dpr = Math.min(window.devicePixelRatio || 1, q.dpr);
      // 大屏高倍率下限制总像素，画面交给移轴虚化，省下的是整条后期链
      const css = canvas.clientWidth * canvas.clientHeight;
      if (css * dpr * dpr > q.maxPx) dpr = Math.sqrt(q.maxPx / css);
      const w = Math.max(16, Math.round(canvas.clientWidth * dpr)), h = Math.max(16, Math.round(canvas.clientHeight * dpr));
      makeShadow(q.shadow);
      if (w === SC.w && h === SC.h && SC.q === qName) return;
      canvas.width = w; canvas.height = h; SC.w = w; SC.h = h; SC.q = qName;
      if (SC.ms) { gl.deleteFramebuffer(SC.ms); SC.rb.forEach((r) => gl.deleteRenderbuffer(r)); gl.deleteTexture(SC.tex); gl.deleteFramebuffer(SC.fbo); SC.half.forEach((x) => { gl.deleteTexture(x.t); gl.deleteFramebuffer(x.f); }); }
      const build = (samples) => {
        const fb = gl.createFramebuffer(), c = gl.createRenderbuffer(), d = gl.createRenderbuffer();
        gl.bindRenderbuffer(gl.RENDERBUFFER, c);
        if (samples) gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, RT.ifmt, w, h); else gl.renderbufferStorage(gl.RENDERBUFFER, RT.ifmt, w, h);
        gl.bindRenderbuffer(gl.RENDERBUFFER, d);
        if (samples) gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.DEPTH_COMPONENT24, w, h); else gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
        gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, c);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, d);
        const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
        if (!ok) { gl.deleteFramebuffer(fb); gl.deleteRenderbuffer(c); gl.deleteRenderbuffer(d); return false; }
        SC.ms = fb; SC.rb = [c, d]; return true;
      };
      if (!build(pickSamples(q.msaa))) build(0);
      SC.tex = GLU.tex(w, h, RT.ifmt, gl.RGBA, RT.type, null); SC.fbo = GLU.fbo(SC.tex).f;
      SC.hw = Math.ceil(w / 2); SC.hh = Math.ceil(h / 2);
      SC.half = [0, 1, 2, 3].map(() => { const t = GLU.tex(SC.hw, SC.hh, RT.ifmt, gl.RGBA, RT.type, null); return { t, f: GLU.fbo(t).f }; });
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    // ---------- 程序 ----------
    const PG = {
      terrain: mkProg(SH.terrainVS, SH.terrainFS, 'terrain'),
      grass: mkProg(SH.grassVS, SH.grassFS, 'grass'),
      grassTF: GLU.program(SH.head + DEFS + SH.common + SH.grassTF, SH.head + SH.nullFS, 'grassTF', ['tP0', 'tP1', 'tP2', 'tS', 'tA', 'tB']),
      reed: mkProg(SH.reedVS, SH.reedFS, 'reed'),
      reedD: mkProg(SH.reedVS, SH.depthFS, 'reedD'),
      flower: mkProg(SH.flowerVS, SH.flowerFS, 'flower'),
      props: mkProg(SH.propsVS, SH.propsFS, 'props'),
      propsD: mkProg(SH.propsVS, SH.depthFS, 'propsD'),
      model: mkProg(SH.modelVS, SH.modelFS, 'model'),
      modelD: mkProg(SH.modelVS, SH.modelDepthFS, 'modelD'),
      part: mkProg(SH.partVS, SH.partFS, 'part'),
      partD: mkProg(SH.partVS, SH.depthFS, 'partD'),
      koi: mkProg(SH.koiVS, SH.koiFS, 'koi'),
      lily: mkProg(SH.lilyVS, SH.lilyFS, 'lily'),
      lilyD: mkProg(SH.lilyVS, SH.depthFS, 'lilyD'),
      water: mkProg(SH.waterVS, SH.waterFS, 'water'),
      particle: mkProg(SH.particleVS, SH.particleFS, 'particle'),
      arc: mkProg(SH.arcVS, SH.arcFS, 'arc'),
      zone: mkProg(SH.zoneVS, SH.zoneFS, 'zone'),
      inter: mkProg(SH.fsq, SH.interFS, 'inter'),
      sim: mkProg(SH.fsq, SH.simFS, 'sim'),
      down: mkProg(SH.fsq, SH.downFS, 'down'),
      bokeh: mkProg(SH.fsq, SH.bokehFS, 'bokeh'),
      blur: mkProg(SH.fsq, SH.blurFS, 'blur'),
      comp: mkProg(SH.fsq, SH.compFS, 'comp'),
    };

    // ---------- 网格 ----------
    const terrainM = GLU.meshVAO(W.terrain);
    const propsM = GLU.meshVAO(W.props);
    // 草：每层一块缓冲，先用变换反馈逐片写参数（64 字节一片），再按实例读出来画
    const GB = 64, grassTFO = gl.createTransformFeedback();
    const grassL = [0, 1].map(() => {
      const buf = gl.createBuffer(), vao = gl.createVertexArray();
      gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      [[1, 3, 0], [2, 3, 12], [3, 3, 24], [4, 2, 36]].forEach(([l, n, o]) => { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, n, gl.FLOAT, false, GB, o); gl.vertexAttribDivisor(l, 1); });
      [[5, 4, 44], [6, 1, 60]].forEach(([l, n, o]) => { gl.enableVertexAttribArray(l); gl.vertexAttribIPointer(l, n, gl.UNSIGNED_INT, GB, o); gl.vertexAttribDivisor(l, 1); });
      gl.bindVertexArray(null); gl.bindBuffer(gl.ARRAY_BUFFER, null);
      return { buf, vao, cap: 0 };
    });
    const SPH = GLU.meshVAO(geoSphere(18, 28)), CONE = GLU.meshVAO(geoCone(44, 5)), CYL = GLU.meshVAO(geoCylinder(14));
    const TOR = GLU.meshVAO(geoTorus(1, 0.09, 40, 10)), BLADE = GLU.meshVAO(geoBlade());
    const emptyVAO = gl.createVertexArray();

    // 野花：茎 + 五瓣花头
    const flowerGeo = (() => {
      const o = { pos: [], nor: [], col: [], idx: [] };
      [0, 0.35, 0.7, 1].forEach((t) => { for (const s of [-1, 1]) { o.pos.push(s, t, 0); o.nor.push(0, 0, 1); o.col.push(0, 0, 0, 0); } });
      for (let i = 0; i < 3; i++) { const a = i * 2; o.idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      const pet = geoSphere(4, 6);
      for (let k = 0; k < 5; k++) { const m = M4.create(); M4.rotY(m, (k / 5) * TAU); M4.translate(m, 0, 0.05, 0.55); M4.rotX(m, -0.3); M4.scale(m, 0.42, 0.12, 0.6); pushGeo(o, pet, m, () => [1, 0, 0, 1]); }
      const mc = M4.create(); M4.translate(mc, 0, 0.1, 0); M4.scale(mc, 0.28, 0.2, 0.28); pushGeo(o, pet, mc, () => [0, 0, 0, 1]);
      return { pos: new Float32Array(o.pos), nor: new Float32Array(o.nor), col: new Float32Array(o.col), idx: new Uint16Array(o.idx) };
    })();
    const flowerInst = new Float32Array(W.flowers.length * 4);
    const FR = rng(77);
    W.flowers.forEach((f, i) => { flowerInst.set([f.x, f.z, (f.hue + 0.1 + FR() * 0.8) / 5, f.s], i * 4); });
    // 蒲公英：同一套花的弯折，花头换成绒球（实例 z = 吹散程度）
    const dandGeo = (() => {
      const o = { pos: [], nor: [], col: [], idx: [] };
      [0, 0.35, 0.7, 1].forEach((t) => { for (const s of [-1, 1]) { o.pos.push(s, t, 0); o.nor.push(0, 0, 1); o.col.push(0, 0, 0, 0); } });
      for (let i = 0; i < 3; i++) { const a = i * 2; o.idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      const m = M4.create(); M4.translate(m, 0, 1.1, 0); M4.scale(m, 1.35, 1.35, 1.35); pushGeo(o, geoSphere(7, 12), m, () => [1, 0, 0, 1]);
      return { pos: new Float32Array(o.pos), nor: new Float32Array(o.nor), col: new Float32Array(o.col), idx: new Uint16Array(o.idx) };
    })();
    const dandInst = new Float32Array(W.dandelions.length * 4);
    const dandBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, dandBuf); gl.bufferData(gl.ARRAY_BUFFER, dandInst, gl.DYNAMIC_DRAW);
    let dandDirty = true;
    const dandM = GLU.vao([{ loc: 0, size: 3, data: dandGeo.pos }, { loc: 1, size: 3, data: dandGeo.nor }, { loc: 2, size: 4, data: dandGeo.col }, { loc: 3, size: 4, buf: dandBuf, divisor: 1 }], dandGeo.idx);
    const flowerM = GLU.vao([{ loc: 0, size: 3, data: flowerGeo.pos }, { loc: 1, size: 3, data: flowerGeo.nor }, { loc: 2, size: 4, data: flowerGeo.col }, { loc: 3, size: 4, data: flowerInst, divisor: 1 }], flowerGeo.idx);

    // 睡莲叶 + 荷花（共用实例缓冲）
    const lilyGeo = (() => {
      const o = { pos: [0, 0.02, 0], nor: [0, 1, 0], col: [0.026, 0.075, 0.016, 1], idx: [] };
      const seg = 30, notch = 0.5;
      for (const [r, y] of [[0.55, 0.018], [1, 0.03]]) for (let i = 0; i <= seg; i++) { const a = notch / 2 + (i / seg) * (TAU - notch); o.pos.push(Math.cos(a) * r, y, Math.sin(a) * r); o.nor.push(...norm3([Math.cos(a) * 0.06 * r, 1, Math.sin(a) * 0.06 * r])); o.col.push(0.034, 0.096, 0.02, 1); }
      for (let i = 0; i < seg; i++) { const a = 1 + i, b = 1 + seg + 1 + i; o.idx.push(0, a, a + 1, a, b, a + 1, a + 1, b, b + 1); }
      return { pos: new Float32Array(o.pos), nor: new Float32Array(o.nor), col: new Float32Array(o.col), idx: new Uint16Array(o.idx) };
    })();
    const lotusGeo = (() => {
      const o = { pos: [], nor: [], col: [], idx: [] }, pet = geoSphere(6, 10);
      const ring = (n, len, lift, y, off) => { for (let k = 0; k < n; k++) { const m = M4.create(); M4.translate(m, 0, y, 0); M4.rotY(m, (k / n) * TAU + off); M4.rotX(m, -lift); M4.translate(m, 0, 0, len * 0.8); M4.scale(m, len * 0.42, 0.035, len); pushGeo(o, pet, m, (lp) => { const t = clamp(lp[2] * 0.5 + 0.5, 0, 1); return [lerp(0.78, 0.74, t), lerp(0.66, 0.24, t), lerp(0.68, 0.34, t), 0]; }); } };
      ring(8, 0.34, 0.45, 0.04, 0); ring(6, 0.27, 0.95, 0.06, 0.3); ring(5, 0.2, 1.3, 0.08, 0.1);
      const mc = M4.create(); M4.translate(mc, 0, 0.13, 0); M4.scale(mc, 0.09, 0.05, 0.09); pushGeo(o, pet, mc, () => [1, 0.7, 0.1, 0]);
      return { pos: new Float32Array(o.pos), nor: new Float32Array(o.nor), col: new Float32Array(o.col), idx: new Uint16Array(o.idx) };
    })();
    const lilyInst = new Float32Array(W.lilies.length * 8);
    const lilyBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, lilyBuf); gl.bufferData(gl.ARRAY_BUFFER, lilyInst, gl.DYNAMIC_DRAW);
    const instAttr = (buf) => [{ loc: 3, size: 4, buf, stride: 32, offset: 0, divisor: 1 }, { loc: 4, size: 4, buf, stride: 32, offset: 16, divisor: 1 }];
    const meshAttr = (g) => [{ loc: 0, size: 3, data: g.pos }, { loc: 1, size: 3, data: g.nor }, { loc: 2, size: 4, data: g.col }];
    const padM = GLU.vao([...meshAttr(lilyGeo), ...instAttr(lilyBuf)], lilyGeo.idx);
    const lotusM = GLU.vao([...meshAttr(lotusGeo), ...instAttr(lilyBuf)], lotusGeo.idx);

    // 锦鲤
    const koiGeo = (() => {
      const o = { pos: [], nor: [], col: [], idx: [] }, sp = geoSphere(8, 12), c = () => [0, 0, 0, 0];
      let m = M4.create(); M4.scale(m, 0.085, 0.065, 0.3); pushGeo(o, sp, m, c);
      m = M4.create(); M4.translate(m, 0, 0.01, -0.37); M4.scale(m, 0.012, 0.075, 0.12); pushGeo(o, sp, m, c);
      for (const s of [-1, 1]) { m = M4.create(); M4.translate(m, s * 0.09, -0.02, 0.08); M4.rotY(m, s * 0.6); M4.scale(m, 0.07, 0.008, 0.045); pushGeo(o, sp, m, c); }
      m = M4.create(); M4.translate(m, 0, 0.06, -0.02); M4.scale(m, 0.008, 0.035, 0.14); pushGeo(o, sp, m, c);
      return { pos: new Float32Array(o.pos), nor: new Float32Array(o.nor), idx: new Uint16Array(o.idx) };
    })();
    const koiInst = new Float32Array(W.koi.length * 8);
    const koiBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, koiBuf); gl.bufferData(gl.ARRAY_BUFFER, koiInst, gl.DYNAMIC_DRAW);
    const koiM = GLU.vao([{ loc: 0, size: 3, data: koiGeo.pos }, { loc: 1, size: 3, data: koiGeo.nor }, ...instAttr(koiBuf)], koiGeo.idx);

    // 高芦苇
    const reedGeo = (() => {
      const a = [], idx = [];
      const strip = (part, n, k) => { const base = a.length / 4; for (let i = 0; i <= n; i++) { const t = i / n; a.push(part, t, -1, k, part, t, 1, k); } for (let i = 0; i < n; i++) { const q = base + i * 2; idx.push(q, q + 1, q + 2, q + 1, q + 3, q + 2); } };
      strip(0, 14, 0); strip(1, 14, 0); strip(2, 6, 0); strip(2, 6, 1); strip(2, 6, 2);
      return { a: new Float32Array(a), idx: new Uint16Array(idx) };
    })();
    const reedN = W.reeds.length / 4;
    const reedM = GLU.vao([{ loc: 0, size: 4, data: reedGeo.a }, { loc: 3, size: 4, data: W.reeds, divisor: 1 }], reedGeo.idx);
    // 芦苇荡里高芦苇上万株，低画质只画一部分（位置本来就是乱序的，取前面一截照样均匀）
    const drawReeds = () => { const n = W.marsh ? Math.round(reedN * { high: 1, mid: 0.72, low: 0.42 }[qName]) : reedN; gl.bindVertexArray(reedM.vao); gl.drawElementsInstanced(gl.TRIANGLES, reedM.count, reedM.type, 0, n); };
    const foxN = W.foxtails.length / 4;
    const foxM = GLU.vao([{ loc: 0, size: 4, data: reedGeo.a }, { loc: 3, size: 4, data: W.foxtails, divisor: 1 }], reedGeo.idx);

    // 水面四边形
    const wq = W.marsh ? [-WORLD.half, -WORLD.half, WORLD.size] : [SIM.ox, SIM.oz, SIM.size];
    const waterM = GLU.vao([{ loc: 0, size: 2, data: new Float32Array([wq[0], wq[1], wq[0] + wq[2], wq[1], wq[0], wq[1] + wq[2], wq[0] + wq[2], wq[1] + wq[2]]) }]);

    // 粒子
    const PMAX = 2600;
    const pInst = new Float32Array(PMAX * 12);
    const pBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, pBuf); gl.bufferData(gl.ARRAY_BUFFER, pInst.byteLength, gl.DYNAMIC_DRAW);
    const partM = GLU.vao([{ loc: 0, size: 2, data: new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]) },
      { loc: 1, size: 4, buf: pBuf, stride: 48, offset: 0, divisor: 1 }, { loc: 2, size: 4, buf: pBuf, stride: 48, offset: 16, divisor: 1 }, { loc: 3, size: 4, buf: pBuf, stride: 48, offset: 32, divisor: 1 }]);

    // 剑气弧带
    const arcGeo = (() => { const p = [], idx = [], n = 48; for (let i = 0; i <= n; i++) p.push(i / n, 0, i / n, 1); for (let i = 0; i < n; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } return { p: new Float32Array(p), idx: new Uint16Array(idx) }; })();
    const arcM = GLU.vao([{ loc: 0, size: 2, data: arcGeo.p }], arcGeo.idx);
    // 心魔出招的地面红区：一张网格，顶点在着色器里贴到地形或水面上
    const zoneGeo = (() => { const n = 28, p = [], idx = []; for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) p.push((i / n) * 2 - 1, (j / n) * 2 - 1); for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = j * (n + 1) + i; idx.push(a, a + 1, a + n + 1, a + 1, a + n + 2, a + n + 1); } return { p: new Float32Array(p), idx: new Uint16Array(idx) }; })();
    const zoneM = GLU.vao([{ loc: 0, size: 2, data: zoneGeo.p }], zoneGeo.idx);

    // ---------- 状态 ----------
    const F = { vp: M4.create(), view: M4.create(), proj: M4.create(), inv: M4.create(), camPos: [0, 0, 0], time: 0, sunDir: [0, 1, 0], sunCol: [3, 3, 3], skyCol: [0.4, 0.5, 0.7], gndCol: [0.1, 0.1, 0.05], fogCol: [0.6, 0.7, 0.8], rain: 0, wind: [0.94, 0.34, 0.8], player: [0, 0, 0, 0.55], lightVP: M4.create(), lv: M4.create(), lp: M4.create(), shadowTexel: 1 / 2048, camR: [1, 0, 0], camU: [0, 1, 0] };
    // 跳劈的节奏：一蹬就起跳 → 空中滞空、剑举过顶蓄力发光 → 砸下 → 剑压在地上再收回
    const SLAM = { crouch: 0.07, apex: 0.3, hang: 0.48, hit: 0.56, hold: 0.72 };
    // 长按蓄力：蓄过 min 秒松手才会跳劈，蓄到 full 秒是满蓄，跳得更远、砸得更狠
    const CHG = { min: 0.3, full: 1.0 };
    // 三段连招：横斩 → 回斩 → 跳起滞空蓄力再下劈。剑的角度相对朝向：0 在右侧，π/2 在正前，π 在左侧
    const MOVES = [null,
      { dur: 0.5, wind: 0.11, a0: -0.3, a1: 3.4, pull: 0.45, rise: -0.05, lunge: 2.2, tw: 0.6, shake: 0.07 },
      { dur: 0.5, wind: 0.1, a0: 3.3, a1: -0.35, pull: 0.42, rise: 0.06, lunge: 1.8, tw: 0.6, shake: 0.07 },
      { dur: 1.02, wind: SLAM.hit, a0: 1.25, a1: 1.25, pull: 0, rise: 0, lunge: 0, tw: 0.4, shake: 0.3, slam: true },
    ];
    const waves = [];   // 跳劈落地的冲击波：一圈往外推，把草压倒、把水震起
    let hitStop = 0;    // 打中时的顿帧
    // 打斗的画面反馈：顿帧之外还有慢动作、闪白、径向冲击、受伤红边、倒地褪色、镜头推近
    const FX = { slowT: 0, slowD: 1, slowK: 1, flash: 0, fc: [1, 0.85, 0.55], ab: 0, hurt: 0, desat: 0, punch: 0 };
    const slowMo = (dur, k) => { if (FX.slowT > 0 && FX.slowK < k) return; FX.slowT = dur; FX.slowD = dur; FX.slowK = k; };
    const foes = [];    // 蘑菇小妖：在草里蹦跶，看见企鹅就蹦过来撞人，挨三下剑就散成孢子
    const P = { x: W.spawn.x, z: W.spawn.z, y: W.heightAt(W.spawn.x, W.spawn.z), vx: 0, vz: 0, face: W.camYaw, spin: 0, mode: 0, swim: 0, phase: 0, step: 0, speed: 0, walkAmt: 0,
      slashT: 9, slashDur: 0, combo: 0, slashQ: 0, so: 0, spinFrom: 0, hop: 0, sq: 0, sqV: 0, struck: false, jumped: false, sqT: 0, glow: 0, slashId: 0, kills: 0, slideT: 0, slideCD: 0, pitch: 0, roll: 0, bob: 0, headYaw: 0, headPitch: 0, blink: 1, blinkT: 2, lookT: 3, look: 0,
      flipL: 0.2, flipR: 0.2, swingL: 0, swingR: 0, wet: 0, lastA: 0, hatTilt: 0, wasSwim: 0, wadeT: 0, bobT: 0,
      hp: 100, guard: false, gPrev: false, gLast: -9, parryWin: 0, guardAmt: 0, parryFx: 0, iframe: 0, hurtT: 0, dead: false, deadT: 0, streak: 0, streakT: -9, stagger: 0,
      chg: 0, charging: false, chgFull: false, chgAcc: 0, chgStamp: 0, atkT: 0, slamPow: 0, slamE0: 0,
      beatHit: false, beatCombo: 0, beatMiss: 0, beatFxT: 0, musicEnergy: 0 };
    const cam = { yaw: W.camYaw, yawT: W.camYaw, pitch: W.camPitch || 0.84, dist: W.camDist || 19, distT: W.camDist || 19, x: P.x, y: P.y, z: P.z, shake: 0, fy: 0.5 };
    const keys = {}, act = { slash: false, slide: false }, joy = { x: 0, y: 0, guard: false, atk: false }, ms = { guard: false, atk: false };
    let T = 0;

    const C = {
      dark: srgb('#232a3d'), cream: srgb('#f5eedc'), orange: srgb('#f29a2e'), black: [0.008, 0.008, 0.012], white: [1, 1, 1], pink: srgb('#f3a2ab'),
      straw: srgb('#c19a55'), wood: srgb('#5b3b22'), indigo: srgb('#3f5cab'), sheath: srgb('#2b1d17'), gold: srgb('#caa24c'), hilt: srgb('#2f5e62'), steel: [0.8, 0.84, 0.9], jade: srgb('#46a892'),
    };

    // ---------- 交互指令队列 ----------
    const stamps = [], drops = [];
    const stamp = (x, z, r, kind, dx, dz, str, rate) => { if (stamps.length < 16) stamps.push([x, z, r, kind, dx, dz, str, rate]); };
    const drop = (x, z, r, s) => { if (drops.length < 24 && x > SIM.ox && z > SIM.oz && x < SIM.ox + SIM.size && z < SIM.oz + SIM.size) drops.push([x, z, r, s]); };
    const stArr = new Float32Array(64), sdArr = new Float32Array(64), drArr = new Float32Array(96);

    // ---------- 粒子 ----------
    const parts = [];
    const emit = (o) => { if (parts.length < PMAX - 40) parts.push(Object.assign({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 1, size: 0.05, r: 1, g: 1, b: 1, a: 1, rot: 0, vr: 0, type: 0, st: 1, grav: 9.8, drag: 0.4, rest: 0, seed: Math.random() * 10 }, o)); };
    const rnd = (a, b) => a + Math.random() * (b - a);
    function splash(x, z, n, power) {
      for (let i = 0; i < n; i++) {
        const a = Math.random() * TAU, s = rnd(0.4, 1.6) * power;
        emit({ x: x + Math.cos(a) * 0.15, y: WL + 0.05, z: z + Math.sin(a) * 0.15, vx: Math.cos(a) * s, vy: rnd(2.2, 4.2) * power, vz: Math.sin(a) * s, life: rnd(0.6, 1.1), size: rnd(0.025, 0.05), r: 0.75, g: 0.88, b: 0.95, a: 0.85, type: 0, grav: 9.8 });
      }
    }
    function clippings(x, z, n, ax, az) {
      for (let i = 0; i < n; i++) {
        const g = rnd(0.6, 1.1);
        emit({ x: x + rnd(-0.25, 0.25), y: W.heightAt(x, z) + rnd(0.1, 0.35), z: z + rnd(-0.25, 0.25), vx: ax * rnd(1.5, 3.5) + rnd(-1, 1), vy: rnd(2, 4.2), vz: az * rnd(1.5, 3.5) + rnd(-1, 1), life: rnd(2.5, 4.5), size: rnd(0.05, 0.09), r: 0.16 * g, g: 0.42 * g, b: 0.06 * g, type: 1, st: 0.22, grav: 6.5, drag: 1.6, rot: rnd(0, TAU), vr: rnd(-14, 14) });
      }
    }
    const PETAL = [[0.98, 0.62, 0.7], [0.95, 0.5, 0.6], [1, 0.78, 0.82]];
    const LEAF = [[0.62, 0.46, 0.1], [0.5, 0.42, 0.12], [0.7, 0.36, 0.08]];
    const FLOWER_RGB = [[0.95, 0.94, 0.9], [1, 0.82, 0.2], [0.98, 0.55, 0.7], [0.72, 0.62, 1], [1, 0.6, 0.25]];

    // ---------- 动作 ----------
    const slashing = () => P.slashT < P.slashDur;
    // 第三招扑出去肚皮贴地滑的那一段；最后 0.2 秒弹起来
    const airborne = () => slashing() && MOVES[P.combo].slam && P.slashT >= SLAM.crouch && P.slashT < SLAM.hit;
    function swordAngle() { return P.face + P.so; }
    function moveAngle(m, t) {
      const dir = Math.sign(m.a1 - m.a0), s0 = m.a0 - dir * m.pull;
      if (t < m.wind) return m.a0 - dir * m.pull * Math.sin((t / m.wind) * Math.PI / 2);   // 蓄力：先往反方向拉
      const k = Math.min((t - m.wind) / (m.dur - m.wind), 1);
      return s0 + (m.a1 - s0) * (1 - Math.pow(1 - k, 4));                                  // 出剑极快，收势渐缓
    }
    function startSlash(combo, wx, wz, mag, pow = 0, e0 = 0) {
      const body = P.face + P.spin;
      if (mag > 0.2) P.face = Math.atan2(wx, wz);
      else { const f = nearTarget(P.x, P.z, combo === 3 ? 4.5 + 2.5 * pow : 2.8, null); if (f) P.face = Math.atan2(f.x - P.x, f.z - P.z); }   // 没推方向时自动朝最近的小妖或心魔
      P.combo = combo; const m = MOVES[combo]; P.slashId = (P.slashId || 0) + 1; P.slamPow = pow; P.slamE0 = e0;
      P.slashT = 0; P.slashDur = m.dur; P.struck = false; P.jumped = false;
      P.spinFrom = wrapAngle(body - P.face);
      P.so = moveAngle(m, 0); P.lastA = swordAngle();
      P.sqV -= 1.4;   // 蓄力先压扁
      if (P.mode === 1) { P.mode = 0; }
      // 音乐律动判定：踩在拍点上出剑触发「合拍」，叠加连击与配乐能量
      const bt = Sound.beat();
      P.musicEnergy = Math.min(1, P.musicEnergy + 0.18);
      if (bt.onBeat) {
        P.beatHit = true; P.beatCombo++; P.beatMiss = 0; P.beatFxT = 0.22;
        P.musicEnergy = Math.min(1, P.musicEnergy + 0.28);
        const gx = P.x + Math.sin(P.face) * 0.9, gz = P.z + Math.cos(P.face) * 0.9, gy = P.y + P.hop + 0.85;
        emit({ x: gx, y: gy, z: gz, life: 0.18, size: bt.perfect ? 0.85 : 0.62, r: 2.0, g: 1.7, b: 1.05, a: 1.25, type: 9, grav: 0, drag: 0, rot: rnd(0, 0.5) });
        Sound.play('beatHit', P.x, P.z, bt.perfect ? 1.05 : 0.8, P.beatCombo);
      } else {
        P.beatHit = false;
        if (++P.beatMiss >= 2) P.beatCombo = 0;
      }
    }
    function strike(m) {
      // 出剑瞬间：前冲、震屏、剑风
      P.vx += Math.sin(P.face) * m.lunge; P.vz += Math.cos(P.face) * m.lunge; cam.shake = Math.max(cam.shake, m.shake);
      if (m.slam) { slamImpact(); return; }
      Sound.play('whoosh', P.x, P.z, 1, P.combo === 2);
      P.sqV += 2.2;   // 出剑一下拉长
      stamp(P.x + Math.sin(P.face) * 0.9, P.z + Math.cos(P.face) * 0.9, 2.4, 3, 0, 0, 8, 0);
      for (const l of W.lilies) { const dx = l.x - P.x, dz = l.z - P.z, d = Math.hypot(dx, dz); if (d < 2.4 && d > 0.01) { l.vx += (dx / d) * 1.6; l.vz += (dz / d) * 1.6; l.vr += rnd(-2, 2); } }
      for (const f of W.flies) if (Math.hypot(f.x - P.x, f.z - P.z) < 5) f.flee = 3;
    }
    function blowDandelion(d, ax, az) {
      if (d.blown > 0.5) return;
      d.blown = 1; d.t = T; dandDirty = true;
      Sound.play('puff', d.x, d.z, 0.7);
      const top = W.heightAt(d.x, d.z) + 0.55 * d.s;
      for (let i = 0; i < 16; i++) emit({ x: d.x + rnd(-0.06, 0.06), y: top + rnd(-0.04, 0.06), z: d.z + rnd(-0.06, 0.06), vx: ax * rnd(0.4, 1.2) + rnd(-0.5, 0.5), vy: rnd(0.3, 1.1), vz: az * rnd(0.4, 1.2) + rnd(-0.5, 0.5), life: rnd(5, 9), size: rnd(0.045, 0.065), r: 0.95, g: 0.95, b: 0.9, a: 0.9, type: 6, grav: -0.04, drag: 1.4, rot: rnd(0, TAU), vr: rnd(-2, 2) });
    }
    // 角度 fa 是否落在这一帧剑扫过的区间里
    const inSweep = (fa, a0, a1, pad) => { const span = a1 - a0; if (Math.abs(span) >= TAU) return true; const rel = wrapAngle(fa - a0) * Math.sign(span || 1); const r2 = rel < -pad ? rel + TAU : rel; return r2 >= -pad && r2 <= Math.abs(span) + pad; };
    function startSlide(wx, wz, mag) {
      let dx = wx, dz = wz;
      if (mag < 0.1) { dx = Math.sin(P.face); dz = Math.cos(P.face); }
      const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
      const sp = Math.max(Math.hypot(P.vx, P.vz) * 1.25, 5.6);
      P.vx = dx * sp; P.vz = dz * sp; P.mode = 1; P.slideT = 0; P.slideCD = 0.7; P.face = Math.atan2(dx, dz); P.sqV -= 1.6;
      Sound.play('slide', P.x, P.z, 1, P.swim > 0.3 || W.heightAt(P.x, P.z) < WL - 0.01);
      if (P.swim < 0.3) { clippings(P.x, P.z, 6, -dx * 0.3, -dz * 0.3); stamp(P.x, P.z, 1.8, 3, 0, 0, 6, 0); }
    }
    function sweepSword() {
      // 剑扫过的弧：割草、溅水、惊花
      const a1 = swordAngle(); let a0 = P.lastA; P.lastA = a1;
      const m = MOVES[P.combo];
      if (P.slashT < m.wind || P.slashT > m.wind + (m.dur - m.wind) * 0.55) return;
      const steps = Math.min(4, Math.ceil(Math.abs(a1 - a0) / 0.45));
      const sg = Math.sign(a1 - a0) || 1;
      for (let s = 1; s <= steps; s++) {
        const a = lerp(a0, a1, s / steps), dx = -Math.cos(a), dz = Math.sin(a);
        const tx = dz * sg, tz = -dx * sg;
        if (s === steps || s % 2 === 0) stamp(P.x + dx * 1.1, P.z + dz * 1.1, 1.3, 3, 0, 0, 5, 0);
        for (const r of [0.85, 1.35]) {
          const x = P.x + dx * r, z = P.z + dz * r, g = W.heightAt(x, z);
          if (g < WL - 0.02) { drop(x, z, 0.18, -0.05); if (Math.random() < 0.6) { splash(x, z, 3, 0.6); Sound.play('splash', x, z, 0.45); } }
          if (g < WL - 0.02 && !(W.reedAt(x, z) > 0.2)) continue;
          stamp(x, z, r < 1 ? 0.45 : 0.5, 1, 0, 0, 1, 1);
          const dens = Math.max(W.grassAt(x, z), W.reedAt(x, z));
          if (dens > 0.25) { clippings(x, z, Math.round(2 + dens * 3), dx * 0.6 + tx * 0.8, dz * 0.6 + tz * 0.8); Sound.play('cut', x, z, 0.5 + dens * 0.5); }
        }
      }
      for (const f of W.flowers) {
        if (T - f.cutT < 20) continue;
        const dx = f.x - P.x, dz = f.z - P.z, d = Math.hypot(dx, dz);
        if (d < 0.35 || d > 1.8) continue;
        const fa = Math.atan2(dz, -dx);
        if (inSweep(fa, a0, a1, 0.25)) cutFlower(f, dx, dz);
      }
      const bMul = P.beatHit ? 1.5 : 1;
      if (!m.slam && Boss && Boss.hittable()) {
        const dx = bossB.x - P.x, dz = bossB.z - P.z, d = Math.hypot(dx, dz);
        if (d < 2.55 && (d < 0.9 || inSweep(Math.atan2(dz, -dx), a0, a1, 0.5))) {
          Boss.takeHit((P.combo === 2 ? 4.5 : 4) * bMul, P.x, P.z, P.slashId, 'slash');
          if (P.beatHit) { pop(P.beatCombo > 1 ? '合拍 ×' + P.beatCombo : '合拍！', bossB.x, bossB.y + 1.8, bossB.z, 'perfect'); P.beatHit = false; }
        }
      }
      if (!m.slam) for (const e of foes) {
        if (e.hp <= 0 || e.pop < 1) continue;
        const dx = e.x - P.x, dz = e.z - P.z, d = Math.hypot(dx, dz);
        if (d < 2.1 && (d < 0.45 || inSweep(Math.atan2(dz, -dx), a0, a1, 0.45))) {
          hitFoe(e, P.beatHit ? 1.5 : 1, dx / (d || 1), dz / (d || 1), 4.5, 2.6, P.slashId);
          if (P.beatHit) { pop(P.beatCombo > 1 ? '合拍 ×' + P.beatCombo : '合拍！', e.x, W.heightAt(e.x, e.z) + 1.1, e.z, 'perfect'); P.beatHit = false; }
        }
      }
      for (const d of W.dandelions) {
        if (d.blown > 0.5) continue;
        const dx = d.x - P.x, dz = d.z - P.z, dd = Math.hypot(dx, dz);
        if (dd > 2.2) continue;
        if (dd < 0.5 || inSweep(Math.atan2(dz, -dx), a0, a1, 0.35)) blowDandelion(d, (dx / (dd || 1)) * 1.5, (dz / (dd || 1)) * 1.5);
      }
    }
    function cutFlower(f, dx, dz) {
      f.cutT = T;
      const c = FLOWER_RGB[f.hue];
      for (let i = 0; i < 6; i++) emit({ x: f.x, y: W.heightAt(f.x, f.z) + 0.45, z: f.z, vx: rnd(-1.2, 1.2) + dx, vy: rnd(1.5, 3), vz: rnd(-1.2, 1.2) + dz, life: rnd(3, 6), size: rnd(0.035, 0.05), r: c[0], g: c[1], b: c[2], type: 2, st: 1, grav: 1.2, drag: 2.2, rot: rnd(0, TAU), vr: rnd(-6, 6) });
    }
    function slamImpact() {
      // 剑砸进地面的那一下：顿帧、重震屏、压扁、两圈冲击波，落水就炸起水花
      const a = swordAngle(), x = P.x - Math.cos(a) * 1.35, z = P.z + Math.sin(a) * 1.35, g = W.heightAt(x, z);
      const pw = P.slamPow;
      cam.shake = Math.max(cam.shake, 0.32 + 0.2 * pw); P.sqV -= 3.6; hitStop = 0.09 + 0.05 * pw;
      Sound.play('slam', x, z, 1, g < WL - 0.02);
      if (pw > 0.4) {
        // 蓄力跳劈：多一记更沉的轰响，画面往里一冲，地上炸开一圈火星
        Sound.play('bigSlam', x, z, pw);
        FX.punch = Math.max(FX.punch, 0.7 * pw); FX.ab = Math.max(FX.ab, 0.6 * pw); FX.flash = Math.max(FX.flash, 0.2 * pw); FX.fc = [1, 0.88, 0.62];
        sparks(x, Math.max(g, WL) + 0.25, z, Math.round(22 * pw), true, 0, 0);
      }
      waves.push({ x, z, r: 0.25, t: 0, ph: 0, k: 1, id: P.slashId }, { x, z, r: 0.1, t: -0.09, ph: 1.3, k: 0.55, id: P.slashId });
      if (pw > 0.95) waves.push({ x, z, r: 0.2, t: 0, ph: 0.6, k: 0.8, id: P.slashId, tint: 2, sp: 1.35 });
      if (g < WL - 0.02) { drop(x, z, 0.6, -0.26); splash(x, z, 26, 1.7); }
      else {
        stamp(x, z, 1.4, 1, 0, 0, 1, 1); stamp(x, z, 2.3, 3, 0, 0, 20, 0); stamp(x, z, 0.8, 2, 0, 0, 1, 1);
        if (W.grassAt(x, z) > 0.2) clippings(x, z, 16, 0, 0);
        for (let i = 0; i < 30; i++) { const b = rnd(0, TAU), v = rnd(1.8, 4); emit({ x: x + Math.cos(b) * 0.3, y: g + 0.05, z: z + Math.sin(b) * 0.3, vx: Math.cos(b) * v, vy: rnd(0.4, 1.6), vz: Math.sin(b) * v, life: rnd(0.8, 1.4), size: rnd(0.12, 0.24), r: 0.6, g: 0.54, b: 0.4, a: 0.35, type: 5, grav: 0.3, drag: 2.4 }); }
        for (let i = 0; i < 14; i++) { const b = rnd(0, TAU), v = rnd(2, 5); emit({ x, y: g + 0.2, z, vx: Math.cos(b) * v, vy: rnd(0.5, 2.5), vz: Math.sin(b) * v, life: rnd(0.2, 0.4), size: rnd(0.04, 0.07), r: 1.5, g: 2.1, b: 2.8, a: 0.9, type: 5, grav: 2, drag: 1.5 }); }
      }
      for (const f of W.flowers) { if (T - f.cutT < 20) continue; const dx = f.x - x, dz = f.z - z, d = Math.hypot(dx, dz); if (d < 1.5) cutFlower(f, dx / (d || 1), dz / (d || 1)); }
      for (const l of W.lilies) { const dx = l.x - x, dz = l.z - z, d = Math.hypot(dx, dz); if (d < 3) { l.vx += (dx / (d || 1)) * 3; l.vz += (dz / (d || 1)) * 3; l.vr += rnd(-3, 3); } }
      for (const f of W.flies) if (Math.hypot(f.x - x, f.z - z) < 8) f.flee = 3;
      const sMul = P.beatHit ? 1.45 : 1;
      for (const e of foes) if (e.hp > 0 && e.pop >= 1) { const dx = e.x - x, dz = e.z - z, d = Math.hypot(dx, dz); if (d < 2.4 + pw) hitFoe(e, 2 * sMul, dx / (d || 1), dz / (d || 1), 7, 4.2, P.slashId); }
      if (Boss && Boss.hittable() && Math.hypot(bossB.x - x, bossB.z - z) < 2.6 + 0.8 * pw) {
        Boss.takeHit((9 + 6 * pw) * sMul, x, z, P.slashId, 'slam');
        if (P.beatHit) pop('重拍斩！', bossB.x, bossB.y + 2.0, bossB.z, 'perfect');
      }
      P.beatHit = false;
    }
    function updateWaves(dt) {
      for (let i = waves.length - 1; i >= 0; i--) {
        const w = waves[i];
        w.t += dt;
        if (w.t < 0) continue;
        if (w.t > 0.65) { waves.splice(i, 1); continue; }
        const r0 = w.r, fade = 1 - w.t / 0.65; w.r += 7 * (w.sp || 1) * Math.exp(-w.t * 3) * dt;
        if (w.deco) continue;
        // 冲击波扫过的一圈：草往外倒、水面起波，每帧换一组角度铺满整圈
        w.ph += 0.7;
        for (let k = 0; k < 5; k++) {
          const a = w.ph + (k / 5) * TAU, x = w.x + Math.cos(a) * w.r, z = w.z + Math.sin(a) * w.r;
          if (W.heightAt(x, z) < WL - 0.02) drop(x, z, 0.3, -0.07 * fade * w.k);
          else stamp(x, z, 0.6, 3, 0, 0, 8 * fade * w.k, 0);
        }
        for (const d of W.dandelions) {
          if (d.blown > 0.5) continue;
          const dx = d.x - w.x, dz = d.z - w.z, dd = Math.hypot(dx, dz);
          if (dd >= r0 - 0.4 && dd <= w.r + 0.4) blowDandelion(d, (dx / (dd || 1)) * 2, (dz / (dd || 1)) * 2);
        }
        for (const e of foes) {
          if (e.hp <= 0 || e.pop < 1 || e.waveId === w.id) continue;
          const dx = e.x - w.x, dz = e.z - w.z, dd = Math.hypot(dx, dz);
          if (dd >= r0 - 0.4 && dd <= w.r + 0.4) { e.waveId = w.id; hitFoe(e, 0, dx / (dd || 1), dz / (dd || 1), 5 * fade, 2.6 * fade, -1); }
        }
      }
    }
    // ---------- 蘑菇小妖 ----------
    const foeOK = (x, z) => { const h = W.heightAt(x, z); return h > (W.marsh ? -0.2 : 0.12) && h < 2.2 && Math.abs(x) < 42 && Math.abs(z) < 42 && !(W.arena && Math.hypot(x - W.arena.x, z - W.arena.z) < W.arena.r + 2); };
    function foeSpot(cx, cz, r0, r1) {
      for (let i = 0; i < 60; i++) {
        const a = rnd(0, TAU), r = rnd(r0, r1), x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
        if (!foeOK(x, z) || W.colliders.some((c) => Math.hypot(c.x - x, c.z - z) < c.r + 0.6) || foes.some((e) => e.hp > 0 && Math.hypot(e.x - x, e.z - z) < 3)) continue;
        return [x, z];
      }
      return [cx + r0, cz];
    }
    function spawnFoe(e, x, z) {
      Object.assign(e, { x, z, y: 0, vx: 0, vz: 0, vy: 0, air: false, face: rnd(0, TAU), hp: 3, state: 'idle', t: 0, hopCD: rnd(0.3, 1.5), flash: 0, sq: 0, sqV: 0, hitId: -1, waveId: -1, home: [x, z], pop: 0.001, respawn: 0, dying: 0, spin: 0, bumpCD: 0 });
    }
    for (let i = 0; i < 5; i++) {
      const e = { s: rnd(1.3, 1.5), red: i % 3 !== 2, seed: rnd(0, TAU) };
      foes.push(e); const sp = foeSpot(W.spawn.x, W.spawn.z, 6, 13); spawnFoe(e, sp[0], sp[1]);
    }
    // 芦苇荡大树下坐着心魔
    const Boss = W.arena ? makeBoss({ W, P, cam, FX, rnd, emit, stamp, drop, splash, slowMo, pop, banner, toast, deflected,
      time: () => T, hurt: hurtPlayer, stop: (v) => { hitStop = Math.max(hitStop, v); },
      wave: (x, z, k, sp, tint) => waves.push({ x, z, r: 0.2, t: 0, ph: 0, k, id: -3, sp, tint }),
      touch: () => document.body.classList.contains('touch') }) : null;
    const bossB = Boss ? Boss.B : null;
    function nearTarget(x, z, maxD, dirA) {
      const f = nearFoe(x, z, maxD, dirA);
      if (!Boss || !Boss.hittable() || bossB.hop > 1) return f;
      const d = Math.hypot(bossB.x - x, bossB.z - z);
      if (d < maxD && (!f || d < Math.hypot(f.x - x, f.z - z) + 1) && (dirA == null || Math.abs(wrapAngle(Math.atan2(bossB.x - x, bossB.z - z) - dirA)) < 1.1)) return bossB;
      return f;
    }
    function nearFoe(x, z, maxD, dirA) {
      let best = null, bd = maxD;
      for (const e of foes) {
        if (e.hp <= 0 || e.pop < 1) continue;
        const d = Math.hypot(e.x - x, e.z - z);
        if (d >= bd || (dirA != null && Math.abs(wrapAngle(Math.atan2(e.x - x, e.z - z) - dirA)) > 1.1)) continue;
        best = e; bd = d;
      }
      return best;
    }
    function hitFoe(e, dmg, dx, dz, kb, up, id) {
      if (id >= 0 && e.hitId === id) return;
      if (id >= 0) e.hitId = id;
      e.vx = dx * kb; e.vz = dz * kb; e.vy = up; e.air = true; e.flash = 1; e.sqV += 3; e.state = 'hurt'; e.t = 0.55;
      const g = W.heightAt(e.x, e.z) + 0.3;
      for (let i = 0; i < 6; i++) emit({ x: e.x, y: g, z: e.z, vx: rnd(-1.5, 1.5) + dx, vy: rnd(0.5, 2), vz: rnd(-1.5, 1.5) + dz, life: rnd(0.5, 0.9), size: rnd(0.05, 0.09), r: 0.95, g: 0.9, b: 0.75, a: 0.7, type: 5, grav: 1, drag: 2 });
      Sound.play('foeHit', e.x, e.z, dmg > 0 ? 1 : 0.5);
      if (dmg > 0) {
        e.hp -= dmg; hitStop = Math.max(hitStop, 0.05);
        if (e.hp <= 0) { e.dying = 0.5; e.vy = Math.max(e.vy, 3.5); }
      }
    }
    function poofFoe(e) {
      const g = W.heightAt(e.x, e.z) + 0.25;
      for (let i = 0; i < 22; i++) { const a = rnd(0, TAU), v = rnd(0.6, 2.2); emit({ x: e.x, y: g + rnd(0, 0.2), z: e.z, vx: Math.cos(a) * v, vy: rnd(0.3, 1.8), vz: Math.sin(a) * v, life: rnd(1, 2), size: rnd(0.08, 0.16), r: 0.92, g: 0.88, b: 0.74, a: 0.5, type: 5, grav: -0.2, drag: 2.2 }); }
      const cc = e.red ? [0.62, 0.08, 0.05] : [0.45, 0.26, 0.12];
      for (let i = 0; i < 8; i++) { const a = rnd(0, TAU); emit({ x: e.x, y: g + 0.15, z: e.z, vx: Math.cos(a) * rnd(1, 2.5), vy: rnd(1.5, 3.5), vz: Math.sin(a) * rnd(1, 2.5), life: rnd(1.5, 2.5), size: rnd(0.05, 0.08), r: cc[0], g: cc[1], b: cc[2], type: 2, st: 1, grav: 5, drag: 1, rot: rnd(0, TAU), vr: rnd(-8, 8) }); }
      e.pop = 0; e.respawn = rnd(7, 11); P.kills++;
      Sound.play('foePoof', e.x, e.z);
      const count = $('foeCount');
      count.hidden = false;
      if (W.marsh) {
        count.textContent = '击退 ' + P.kills + ' 只';
      } else {
        const done = Math.min(P.kills, QUEST_KILLS);
        count.textContent = '任务：击杀 ' + done + '/' + QUEST_KILLS + ' 只前往 Boss 关';
        if (!bossWarp && P.kills >= QUEST_KILLS) {
          bossWarp = true;
          banner('任务完成', '已击杀 ' + QUEST_KILLS + ' 只怪物，即将前往 Boss 关…', 2.4);
          setTimeout(() => { location.hash = 'marsh'; location.reload(); }, 2200);
        }
      }
    }
    function updateFoes(dt) {
      for (const e of foes) {
        if (e.pop <= 0) {
          e.respawn -= dt;
          if (e.respawn <= 0) { const sp = foeSpot(P.x, P.z, 8, 13); spawnFoe(e, sp[0], sp[1]); }
          continue;
        }
        if (e.pop < 1) { e.pop = Math.min(1, e.pop + dt * 2.5); if (e.pop >= 1) e.sqV += 2.5; }
        e.flash = Math.max(0, e.flash - dt * 5); e.bumpCD -= dt; e.t -= dt;
        e.sqV += (-(e.sq - (e.hopCD < 0.14 && !e.air ? -0.12 : 0)) * 220 - e.sqV * 12) * dt; e.sq = clamp(e.sq + e.sqV * dt, -0.25, 0.25);
        const dx = P.x - e.x, dz = P.z - e.z, d = Math.hypot(dx, dz);
        if (e.dying > 0) {
          e.spin += dt * 16; e.dying -= dt;
          if (e.dying <= 0) { poofFoe(e); continue; }
        } else if (e.state === 'hurt' && e.t <= 0) e.state = d < 7 ? 'chase' : 'idle';
        // 跳跃：落地时压扁，压一下草
        if (e.air) {
          e.vy -= 18 * dt; e.y += e.vy * dt;
          if (e.y <= 0) {
            e.y = 0; e.air = false; e.vy = 0; e.sqV -= 2.2; e.vx *= 0.35; e.vz *= 0.35; stamp(e.x, e.z, 0.6, 3, 0, 0, 2.5, 0);
            const wet = W.heightAt(e.x, e.z) < WL - 0.02;
            Sound.play('foeLand', e.x, e.z, 1, wet);
            if (wet) { drop(e.x, e.z, 0.2, -0.05); splash(e.x, e.z, 4, 0.45); }
          }
        } else {
          e.vx = damp(e.vx, 0, 10, dt); e.vz = damp(e.vz, 0, 10, dt);
          if (e.dying <= 0 && e.state !== 'hurt' && e.pop >= 1) {
            if (d < 7 && P.swim < 0.5) e.state = 'chase'; else if (d > 10) e.state = 'idle';
            e.hopCD -= dt;
            if (e.hopCD <= 0) {
              let hx, hz, v;
              if (e.state === 'chase') { hx = dx / (d || 1); hz = dz / (d || 1); v = Math.min(2.2, d * 2.4); e.hopCD = rnd(0.5, 0.7); }
              else {
                const a = rnd(0, TAU), bx = e.home[0] - e.x, bz = e.home[1] - e.z, bl = Math.hypot(bx, bz);
                hx = Math.cos(a) + (bl > 4 ? bx / bl * 1.5 : 0); hz = Math.sin(a) + (bl > 4 ? bz / bl * 1.5 : 0);
                const hl = Math.hypot(hx, hz) || 1; hx /= hl; hz /= hl; v = 0.9; e.hopCD = rnd(1.1, 2.4);
              }
              e.face = Math.atan2(hx, hz); e.vx = hx * v; e.vz = hz * v; e.vy = e.state === 'chase' ? 3.4 : 2.6; e.air = true; e.sqV += 2.4;
              Sound.play('foeHop', e.x, e.z, e.state === 'chase' ? 1 : 0.6);
            }
          }
        }
        // 撞企鹅：在地面上贴近就把企鹅顶开
        if (e.dying <= 0 && e.state === 'chase' && d < 0.9 && e.bumpCD <= 0 && !airborne() && P.guard && Math.cos(wrapAngle(Math.atan2(-dx, -dz) - P.face)) > -0.25) {
          // 举剑挡住了：小妖被弹飞；卡准了就是完美格挡
          const nx = dx / (d || 1), nz = dz / (d || 1), perfect = P.parryWin > 0;
          if (perfect) perfectParry({ x: e.x, z: e.z }, nx, nz); else blockHit({ x: e.x, z: e.z, dmg: 0 }, nx, nz);
          hitFoe(e, perfect ? 1 : 0, -nx, -nz, perfect ? 7 : 4, perfect ? 3.5 : 2.4, -1); e.bumpCD = 1.4;
        } else if (e.dying <= 0 && e.state === 'chase' && d < 0.9 && e.bumpCD <= 0 && !airborne() && !P.dead) {
          const nx = dx / (d || 1), nz = dz / (d || 1);
          P.vx += nx * 3.6; P.vz += nz * 3.6; P.sqV -= 1.6; cam.shake = Math.max(cam.shake, 0.08);
          Sound.play('bump', P.x, P.z);
          e.vx = -nx * 1.6; e.vz = -nz * 1.6; e.vy = 2.4; e.air = true; e.bumpCD = 1.4; e.sqV -= 2;
          for (let i = 0; i < 5; i++) emit({ x: e.x + nx * 0.3, y: W.heightAt(e.x, e.z) + 0.3, z: e.z + nz * 0.3, vx: rnd(-1, 1), vy: rnd(0.5, 1.5), vz: rnd(-1, 1), life: 0.6, size: rnd(0.04, 0.07), r: 1.2, g: 1.1, b: 0.8, a: 0.8, type: 5, grav: 0, drag: 3 });
        }
        // 移动与碰撞：不下水、不上山，绕开树石，彼此和企鹅之间不重叠
        let nx = e.x + e.vx * dt, nz = e.z + e.vz * dt;
        if (!foeOK(nx, nz)) { nx = e.x; nz = e.z; e.vx *= -0.3; e.vz *= -0.3; }
        for (const c of W.colliders) { const cx = nx - c.x, cz = nz - c.z, cd = Math.hypot(cx, cz), m = c.r + 0.25 * e.s; if (cd < m && cd > 1e-4) { nx = c.x + (cx / cd) * m; nz = c.z + (cz / cd) * m; } }
        for (const o of foes) { if (o === e || o.pop <= 0) continue; const ox = nx - o.x, oz = nz - o.z, od = Math.hypot(ox, oz); if (od < 0.7 && od > 1e-4) { nx += (ox / od) * (0.7 - od) * 0.5; nz += (oz / od) * (0.7 - od) * 0.5; } }
        const px = nx - P.x, pz = nz - P.z, pd = Math.hypot(px, pz);
        if (pd < 0.7 && pd > 1e-4 && P.hop < 0.3) { nx = P.x + (px / pd) * 0.7; nz = P.z + (pz / pd) * 0.7; }
        e.x = nx; e.z = nz;
        if (e.y < 0.25 && d < 14) stamp(e.x, e.z, 0.4 * e.s, 0, 0, 0, 0.9, 1 - Math.exp(-dt * 6));   // 身子把草挤开
        if (e.state === 'chase' && !e.air) e.face = dampAngle(e.face, Math.atan2(dx, dz), 6, dt);
      }
    }
    function drawFoes(u, depth) {
      for (const e of foes) {
        if (e.pop <= 0) continue;
        const k = e.s * (1 - Math.pow(1 - e.pop, 3)), sxz = k / Math.sqrt(1 + e.sq), sy = k * (1 + e.sq);
        const M = M4.create(); M4.translate(M, e.x, W.heightAt(e.x, e.z) + e.y - 0.02, e.z); M4.rotY(M, e.face);
        if (e.dying > 0) { M4.translate(M, 0, 0.3, 0); M4.rotX(M, e.spin); M4.translate(M, 0, -0.3, 0); }
        M4.scale(M, sxz, sy, sxz);
        const fl = e.flash, wt = (c) => [lerp(c[0], 1, fl * 0.7), lerp(c[1], 1, fl * 0.7), lerp(c[2], 1, fl * 0.7)], mat = [0.35, 0, fl * 1.4, 0];
        const capC = wt(e.red ? [0.62, 0.07, 0.04] : [0.42, 0.24, 0.11]), bodyC = wt([0.86, 0.8, 0.66]);
        part(u, SPH, M, 0, 0.22, 0, 0.17, 0.22, 0.16, bodyC, mat);
        part(u, SPH, M, 0, 0.46, 0, 0.28, 0.15, 0.28, capC, [0.5, 0, fl * 1.4, 0]);
        if (depth) continue;
        part(u, SPH, M, 0, 0.41, 0, 0.25, 0.05, 0.25, wt([0.78, 0.7, 0.58]), mat);
        if (e.red) for (let j = 0; j < 5; j++) { const a = e.seed + j * 1.26, r = j === 4 ? 0 : 0.17; part(u, SPH, M, Math.cos(a) * r, j === 4 ? 0.61 : 0.56, Math.sin(a) * r, 0.05, 0.022, 0.05, [0.95, 0.92, 0.86], mat); }
        for (const sd of [-1, 1]) {
          part(u, SPH, M, sd * 0.06, 0.27, 0.14, 0.03, 0.045, 0.02, [0.04, 0.03, 0.03], [0.6, 0, 0, 0]);
          part(u, SPH, M, sd * 0.052, 0.29, 0.157, 0.01, 0.012, 0.006, [1, 1, 1], [0, 0, 1.2, 0]);
          part(u, SPH, M, sd * 0.11, 0.22, 0.12, 0.03, 0.018, 0.012, [0.95, 0.5, 0.5], mat);
          part(u, SPH, M, sd * 0.075, 0.025, 0.02, 0.06, 0.035, 0.07, wt([0.72, 0.66, 0.52]), mat);
          if (e.state === 'chase' || e.state === 'hurt') part(u, SPH, M, sd * 0.065, 0.335, 0.14, 0.045, 0.011, 0.01, [0.1, 0.06, 0.05], MAT0, (m) => M4.rotZ(m, sd * 0.45));
        }
      }
    }
    function onStep(foot) {
      if (P.mode === 0 && P.swim > 0.5) { if (foot && P.speed > 0.4) Sound.play('stroke', P.x, P.z, 0.6 + 0.4 * Math.min(P.speed / 2.4, 1)); return; }
      if (P.mode !== 0 || P.speed < 0.3) return;
      P.sqV -= 0.45 * Math.min(P.speed / 3, 1);
      const s = foot ? 1 : -1, c = Math.cos(P.face), sn = Math.sin(P.face);
      const fx = P.x + c * 0.16 * s + sn * 0.12, fz = P.z - sn * 0.16 * s + c * 0.12;
      const g = W.heightAt(fx, fz), sk = 0.45 + 0.55 * Math.min(P.speed / 3.9, 1);
      const surf = g < WL - 0.01 ? 'water' : W.grassAt(fx, fz) > 0.45 || W.reedAt(fx, fz) > 0.3 ? 'grass' : 'dirt';
      Sound.play('step', fx, fz, sk, surf);
      if (g < WL - 0.01) { drop(fx, fz, 0.13, -0.05); if (P.speed > 2 || W.marsh) splash(fx, fz, W.marsh ? 2 : 3, 0.5); }
      else if (W.grassAt(fx, fz) < 0.45) {
        stamp(fx, fz, 0.13, 2, 0, 0, 1, 1);
        if (P.speed > 3.5) for (let i = 0; i < 2; i++) emit({ x: fx, y: g + 0.05, z: fz, vx: rnd(-0.4, 0.4), vy: rnd(0.3, 0.8), vz: rnd(-0.4, 0.4), life: 0.7, size: rnd(0.08, 0.14), r: 0.62, g: 0.52, b: 0.38, a: 0.35, type: 5, grav: 0.2, drag: 3 });
      }
    }

    // ---------- 挨打、格挡、完美格挡 ----------
    function sparks(x, y, z, n, hot, nx, nz) {
      // 刀剑相碰的火星：顺着飞的方向拉长，烫的发白、凉的发橙
      for (let i = 0; i < n; i++) {
        const a = rnd(0, TAU), up = rnd(0.15, 1), v = rnd(3, 8) * (hot ? 1.15 : 0.8);
        const dx = Math.cos(a) * (1 - up * 0.5) + nx * 0.9, dz = Math.sin(a) * (1 - up * 0.5) + nz * 0.9;
        emit({ x, y, z, vx: dx * v, vy: up * v * 0.9 + 1, vz: dz * v, life: rnd(0.25, 0.6), size: rnd(0.05, 0.1), r: hot ? 3.2 : 2.4, g: hot ? 2.4 : 1.2, b: hot ? 1.3 : 0.35, a: 1, type: 8, st: 0.22, grav: 9, drag: 1.6 });
      }
    }
    function hurtPlayer(o) {
      if (P.dead || P.iframe > 0) return 'miss';
      if (P.mode === 1 && P.slideT < 0.45) { pop('闪', P.x, P.y + 1.4, P.z, 'dim'); return 'dodge'; }
      if (P.hop > 0.55 && o.kind === 'swing') return 'miss';
      let dx = P.x - o.x, dz = P.z - o.z, d = Math.hypot(dx, dz);
      if (d < 0.05) { dx = -Math.sin(P.face); dz = -Math.cos(P.face); d = 1; }
      const nx = dx / d, nz = dz / d, front = d < 0.6 || Math.cos(wrapAngle(Math.atan2(-nx, -nz) - P.face)) > -0.25;
      if (P.guard && front && !o.unblock) {
        if (P.parryWin > 0) { perfectParry(o, nx, nz); return 'perfect'; }
        blockHit(o, nx, nz); return 'block';
      }
      takeDamage(o.dmg, nx, nz); return 'hit';
    }
    function perfectParry(o, nx, nz) {
      // 完美格挡：世界顿住一下再慢放，金色星芒、一圈气浪、满天火星，剑往上一挑
      const x = P.x - nx * 0.55, z = P.z - nz * 0.55, y = P.y + 0.95;
      P.streak = T - P.streakT < 3 ? P.streak + 1 : 1; P.streakT = T;
      hitStop = Math.max(hitStop, 0.11); slowMo(0.5, 0.3);
      FX.flash = Math.max(FX.flash, 0.5); FX.fc = [1, 0.82, 0.5]; FX.ab = 1; FX.punch = 1; cam.shake = Math.max(cam.shake, 0.2);
      P.parryFx = 1; P.vx += nx * 1.2; P.vz += nz * 1.2; P.sqV += 1.6; P.iframe = Math.max(P.iframe, 0.12);
      sparks(x, y, z, 34, true, -nx, -nz);
      emit({ x, y, z, life: 0.24, size: 1.3, r: 2.6, g: 2.2, b: 1.5, a: 2.4, type: 7, grav: 0, drag: 0, rot: rnd(0, 0.6) });
      waves.push({ x, z, y, r: 0.1, t: 0, ph: 0, k: 1, id: -2, tint: 2, sp: 0.7, deco: true }, { x: P.x, z: P.z, r: 0.2, t: 0, ph: 0, k: 0.6, id: -2, tint: 2, sp: 0.8 });
      if (W.heightAt(P.x, P.z) < WL - 0.02) { drop(P.x, P.z, 0.7, -0.22); splash(x, z, 10, 0.8); } else stamp(P.x, P.z, 1.8, 3, 0, 0, 12, 0);
      const onBeat = Sound.beat().onBeat;
      P.musicEnergy = 1;
      if (onBeat) { P.beatCombo++; P.beatFxT = 0.3; Sound.play('beatParry', x, z, 1.05); if (Boss && bossB) bossB.post = Math.min(100, bossB.post + 14); }
      Sound.play('parry', x, z, 1, P.streak - 1);
      pop(onBeat ? (P.streak > 1 ? '合拍弹反 ×' + P.streak : '合拍弹反！') : (P.streak > 1 ? '完美格挡 ×' + P.streak : '完美格挡'), x, y + 0.9, z, 'perfect');
    }
    function blockHit(o, nx, nz) {
      // 普通格挡：挡住了，但被震得往后滑，掉一点血
      const x = P.x - nx * 0.5, z = P.z - nz * 0.5, y = P.y + 0.9, chip = Math.round((o.dmg || 0) * 0.2);
      P.hp = Math.max(1, P.hp - chip); P.streak = 0;
      P.vx += nx * 3.4; P.vz += nz * 3.4; P.sqV -= 1.2; P.iframe = Math.max(P.iframe, 0.15);
      hitStop = Math.max(hitStop, 0.05); cam.shake = Math.max(cam.shake, 0.12); FX.ab = Math.max(FX.ab, 0.3);
      sparks(x, y, z, 12, false, -nx, -nz);
      Sound.play('block', x, z, 1);
      pop('格挡', x, y + 0.8, z, 'dim');
    }
    function takeDamage(dmg, nx, nz) {
      P.hp = Math.max(0, P.hp - dmg); P.iframe = 0.5; P.hurtT = 0.32; P.streak = 0;
      P.vx = nx * 5; P.vz = nz * 5; P.sqV -= 2.2;
      if (slashing()) { P.slashT = P.slashDur; P.combo = 0; P.hop = 0; }
      hitStop = Math.max(hitStop, 0.07); cam.shake = Math.max(cam.shake, 0.22); FX.hurt = 1;
      Sound.play('hurt', P.x, P.z, 1);
      const y = P.y + 0.8;
      for (let i = 0; i < 9; i++) { const c = i % 3 ? [0.04, 0.045, 0.07] : [0.9, 0.87, 0.78]; emit({ x: P.x, y, z: P.z, vx: rnd(-1.5, 1.5) + nx * 2, vy: rnd(1, 3), vz: rnd(-1.5, 1.5) + nz * 2, life: rnd(1.5, 2.5), size: rnd(0.05, 0.08), r: c[0], g: c[1], b: c[2], type: 2, st: 0.55, grav: 1.6, drag: 2.2, rot: rnd(0, TAU), vr: rnd(-8, 8) }); }
      sparks(P.x - nx * 0.3, y, P.z - nz * 0.3, 8, false, nx, nz);
      if (P.hp <= 0) {
        P.dead = true; P.deadT = 0; P.guard = false; slowMo(1.2, 0.3);
        if (Boss) Boss.onPlayerDown();
        banner('胜败乃兵家常事', '歇一口气，再去会会它', 2.8);
      }
    }
    function deflected(bx, bz) {
      // 心魔把这一剑弹开：剑被震回，人往后滑，一时出不了剑
      const dx = P.x - bx, dz = P.z - bz, d = Math.hypot(dx, dz) || 1, nx = dx / d, nz = dz / d;
      if (slashing() && !MOVES[P.combo].slam) { P.slashT = P.slashDur; P.combo = 0; P.spin = wrapAngle(P.spin); }
      P.vx += nx * 3.2; P.vz += nz * 3.2; P.sqV -= 1.5; P.stagger = 0.25;
      const x = P.x - nx * 0.9, z = P.z - nz * 0.9, y = P.y + 0.9;
      sparks(x, y, z, 14, false, nx, nz);
      hitStop = Math.max(hitStop, 0.06); cam.shake = Math.max(cam.shake, 0.12);
      Sound.play('deflect', x, z, 1);
      pop('被弹开', x, y + 0.9, z, 'dim');
    }
    function revive() {
      P.dead = false; P.hp = 100; P.hurtT = 0; P.iframe = 1; P.pitch = 0;
      P.x = W.spawn.x; P.z = W.spawn.z; P.vx = P.vz = 0; P.face = W.camYaw; P.y = W.heightAt(P.x, P.z); cam.x = P.x; cam.z = P.z;
      if (Boss) Boss.reset();
      toast('重整旗鼓，再去会会它');
    }

    // ---------- 更新 ----------
    function updatePlayer(dt) {
      if (P.dead) { P.deadT += dt; if (P.deadT > 3.4) revive(); }
      else if (!(Boss && Boss.engaged())) P.hp = Math.min(100, P.hp + dt * 12);
      P.hurtT -= dt; P.iframe -= dt; P.stagger -= dt; P.parryWin -= dt; P.parryFx = Math.max(0, P.parryFx - dt * 4);
      const lock = P.dead || P.hurtT > 0;
      let ix = 0, iz = 0;
      if (keys.KeyW || keys.ArrowUp) iz += 1;
      if (keys.KeyS || keys.ArrowDown) iz -= 1;
      if (keys.KeyA || keys.ArrowLeft) ix -= 1;
      if (keys.KeyD || keys.ArrowRight) ix += 1;
      ix += joy.x; iz += joy.y;
      if (lock) { ix = 0; iz = 0; }
      const il = Math.hypot(ix, iz); if (il > 1) { ix /= il; iz /= il; }
      const mag = Math.min(1, il);
      const fx = -Math.sin(cam.yaw), fz = -Math.cos(cam.yaw), rx = Math.cos(cam.yaw), rz = -Math.sin(cam.yaw);
      const wx = rx * ix + fx * iz, wz = rz * ix + fz * iz;
      const ground = W.heightAt(P.x, P.z);
      const depth = WL - ground;
      P.swim = damp(P.swim, smoothstep(0.3, 0.52, depth), 5, dt);
      const running = !keys.ShiftLeft && !keys.ShiftRight;
      P.slideCD -= dt;
      // 格挡：按住右键 / 触屏「挡」；刚按下的 0.2 秒是完美格挡的窗口，连按太快窗口会缩短
      const gHeld = !lock && (ms.guard || joy.guard) && P.swim < 0.5 && P.mode === 0;
      if (gHeld && !P.gPrev) {
        if (slashing() && !airborne()) { P.slashT = P.slashDur; P.spin = wrapAngle(P.spin); P.hop = 0; P.slashQ = 0; }
        if (!slashing()) { P.parryWin = T - P.gLast > 0.32 ? 0.2 : 0.1; P.gLast = T; Sound.play('guard', P.x, P.z, 0.8); }
      }
      P.gPrev = gHeld;
      P.guard = gHeld && !slashing();
      P.guardAmt = damp(P.guardAmt, P.guard ? 1 : 0, 22, dt);
      // 挥剑按键缓冲 0.3 秒；上一招出完剑后再按接下一招，三招一轮
      if (act.slash && !lock) P.slashQ = 0.3;
      P.slashQ -= dt;
      if (P.slashQ > 0 && P.swim < 0.6 && P.stagger <= 0 && !P.charging) {
        const m = MOVES[P.combo], busy = slashing();
        const canChain = P.combo > 0 && P.combo < 3 && P.slashT > m.wind + (m.dur - m.wind) * 0.3 && P.slashT < m.dur + 0.35;
        if (canChain) { startSlash(P.combo + 1, wx, wz, mag); P.slashQ = 0; }
        else if (!busy && !(P.combo === 3 && P.slashT < m.dur + 0.15)) { startSlash(1, wx, wz, mag); P.slashQ = 0; }
      }
      // 长按出剑键蓄力：点按照常出剑；按住 0.25 秒就收剑举过头顶聚气，越蓄越亮，松手跳起来劈下去
      const aHeld = !lock && (ms.atk || joy.atk);
      P.atkT = aHeld ? P.atkT + dt : 0;
      const canCharge = !lock && P.swim < 0.6 && P.mode === 0 && !gHeld && P.stagger <= 0;
      if (!P.charging && aHeld && P.atkT > 0.25 && canCharge) {
        const m = MOVES[P.combo];
        if (!slashing() || (!m.slam && P.slashT > m.wind + (m.dur - m.wind) * 0.4)) {
          if (slashing()) { P.slashT = P.slashDur; P.spin = wrapAngle(P.spin); }
          P.charging = true; P.chg = 0; P.chgFull = false; P.chgAcc = 0; P.chgStamp = 0; P.slashQ = 0; P.so = MOVES[3].a0; P.sqV -= 1;
        }
      }
      if (P.charging) {
        if (!canCharge) { P.charging = false; P.atkT = -1e9; }   // 被打断要重新按
        else if (!aHeld) {
          P.charging = false;
          if (P.chg >= CHG.min) startSlash(3, wx, wz, mag, clamp((P.chg - CHG.min) / (CHG.full - CHG.min), 0, 1), chgElev());
        } else {
          P.chg += dt;
          if (!P.chgFull && P.chg >= CHG.full) { P.chgFull = true; chargeFull(); }
          chargeFx(dt);
        }
      }
      if (act.slide && P.mode === 0 && P.slideCD <= 0 && !slashing() && !lock) { if (P.charging) { P.charging = false; P.atkT = -1e9; } startSlide(wx, wz, mag); }

      if (P.mode === 1) {
        P.slideT += dt;
        const sp = Math.hypot(P.vx, P.vz), nsp = Math.max(0, sp - (P.swim > 0.5 ? 3 : 1.7) * dt);
        let a = Math.atan2(P.vx, P.vz);
        if (mag > 0.1) a += clamp(wrapAngle(Math.atan2(wx, wz) - a), -1.7 * dt, 1.7 * dt);
        P.vx = Math.sin(a) * nsp; P.vz = Math.cos(a) * nsp;
        if (nsp < 1.4 || P.slideT > 2.6) P.mode = 0;
      } else {
        const maxS = P.swim > 0.5 ? 2.4 : P.guard ? 1.1 : P.charging ? 1.0 : running ? 3.9 : 2.1;
        const acc = P.swim > 0.5 ? 3 : 11;
        if (airborne()) { const k = P.slashT < SLAM.apex ? 0.6 : 7; P.vx = damp(P.vx, 0, k, dt); P.vz = damp(P.vz, 0, k, dt); if (mag > 0.2 && P.slashT > SLAM.apex) P.face = dampAngle(P.face, Math.atan2(wx, wz), 5, dt); }
        else {
          P.vx = damp(P.vx, wx * maxS, acc, dt); P.vz = damp(P.vz, wz * maxS, acc, dt);
          if (slashing()) { P.vx = damp(P.vx, 0, 6, dt); P.vz = damp(P.vz, 0, 6, dt); }
        }
      }
      let nx = P.x + P.vx * dt, nz = P.z + P.vz * dt;
      for (const c of W.colliders) {
        const dx = nx - c.x, dz = nz - c.z, d = Math.hypot(dx, dz), m = c.r + 0.36;
        if (d < m && d > 1e-4) { nx = c.x + (dx / d) * m; nz = c.z + (dz / d) * m; if (P.mode === 1) { P.vx *= 0.6; P.vz *= 0.6; } }
      }
      if (W.heightAt(nx, nz) > 2.3) { nx = P.x; nz = P.z; P.vx *= 0.3; P.vz *= 0.3; }
      nx = clamp(nx, -43, 43); nz = clamp(nz, -43, 43);
      P.speed = Math.hypot(nx - P.x, nz - P.z) / Math.max(dt, 1e-4);
      P.x = nx; P.z = nz;
      const chT = P.charging ? nearTarget(P.x, P.z, 7, null) : null;   // 蓄力时盯住最近的小妖或心魔
      if (chT) P.face = dampAngle(P.face, Math.atan2(chT.x - P.x, chT.z - P.z), 10, dt);
      if (P.speed > 0.3 && !slashing() && !P.guard && !lock && !chT) P.face = dampAngle(P.face, Math.atan2(P.vx, P.vz), P.mode === 1 ? 7 : 12, dt);
      if (P.guard && Boss && Boss.engaged()) P.face = dampAngle(P.face, Math.atan2(bossB.x - P.x, bossB.z - P.z), 16, dt);   // 举剑时自动对着心魔
      const g2 = W.heightAt(P.x, P.z);
      P.bobT += dt;
      const floatY = WL - 0.46 + Math.sin(P.bobT * 2.3) * 0.025;
      P.y = damp(P.y, Math.max(g2, lerp(g2, floatY, P.swim)), 14, dt);

      // 挥剑：剑角按招式曲线走，身体跟着拧；突刺先下蹲蓄力
      if (slashing()) {
        const m = MOVES[P.combo];
        P.slashT += dt;
        const t = Math.min(P.slashT, m.dur);
        P.so = moveAngle(m, t);
        if (!P.struck && P.slashT >= m.wind) { P.struck = true; strike(m); }
        const tw = clamp((P.so - Math.PI / 2) * m.tw, -1.05, 1.05);
        P.spin = lerp(P.spinFrom, tw, smoothstep(0, 0.07, t));
        P.hop = 0; P.sqT = 0; P.glow = m.slam ? P.slamPow : 0;
        if (m.slam) {
          const C = SLAM, hk = 1 + 0.3 * P.slamPow;
          if (t < C.crouch) { P.hop = -0.05 * (t / C.crouch); P.sqT = -0.12; }
          else if (t < C.apex) { const k = (t - C.crouch) / (C.apex - C.crouch); P.hop = -0.05 + 0.9 * hk * (1 - (1 - k) * (1 - k)); P.sqT = 0.08; }
          else if (t < C.hang) { const k = (t - C.apex) / (C.hang - C.apex); P.hop = 0.85 * hk + 0.07 * Math.sin(k * Math.PI); P.sqT = -0.05; slamCharge(k); }
          else if (t < C.hit) { const k = (t - C.hang) / (C.hit - C.hang); P.hop = 0.85 * hk * (1 - k * k); P.sqT = 0.1; }
          if (!P.jumped && t >= C.crouch) {
            // 起跳：朝前方的小妖飘过去，让落点正好砸在它身上
            P.jumped = true; P.sqV += 2.6; stamp(P.x, P.z, 1.4, 3, 0, 0, 5, 0);
            Sound.play('rise', P.x, P.z, 1, SLAM.hit - SLAM.crouch);
            const f = nearTarget(P.x, P.z, 4.5 + 2.5 * P.slamPow, P.face), fx = Math.sin(P.face), fz = Math.cos(P.face);
            let v = 2.2 + 1.8 * P.slamPow;
            if (f) { P.face = Math.atan2(f.x - P.x, f.z - P.z); v = clamp((Math.hypot(f.x - P.x, f.z - P.z) - (f === bossB ? 1.9 : 1.3)) / 0.3, 0, 7 + 5 * P.slamPow); }
            P.vx = Math.sin(P.face) * v; P.vz = Math.cos(P.face) * v;
            if (!f) { P.vx = fx * v; P.vz = fz * v; }
          }
        }
        sweepSword();
        if (!slashing()) { P.spin = wrapAngle(P.spin); P.hop = 0; }
      } else {
        P.slashT += dt;   // 招式结束后也要继续计时，连招窗口和冷却才会过期
        P.spin = damp(P.spin, 0, 9, dt);
        P.sqT = -0.06 * P.guardAmt;
        if (P.charging) { P.sqT = -0.1 + (P.chgFull ? 0.02 * Math.sin(T * 38) : 0); P.glow = smoothstep(0, CHG.full, P.chg); }
      }

      // 步伐与姿态
      P.walkAmt = damp(P.walkAmt, P.mode === 0 ? clamp(P.speed / 2.1, 0, 1.5) : 0, 8, dt);
      P.phase += P.speed * dt * (P.swim > 0.5 ? 2.6 : 6.2) + (P.swim > 0.5 ? dt * 2 : 0);
      const st = Math.floor(P.phase / Math.PI);
      if (st !== P.step) { P.step = st; onStep(st & 1); }
      const sn = Math.sin(P.phase), wa = Math.min(P.walkAmt, 1);
      const swimP = P.swim > 0.5;
      P.roll = damp(P.roll, P.mode === 0 && !swimP ? sn * 0.17 * wa : swimP ? sn * 0.08 : 0, 12, dt);
      P.bob = P.mode === 0 && !swimP ? Math.abs(Math.cos(P.phase)) * 0.06 * wa + Math.sin(T * 2.4) * 0.008 : 0;
      // 跳劈：起跳后仰，砸下时前扑
      const slamT = slashing() && MOVES[P.combo].slam ? P.slashT : -1;
      const slamP = slamT < 0 ? null : slamT < SLAM.crouch ? 0.15 : slamT < SLAM.hang ? -0.24 : slamT < SLAM.hold ? 0.4 : 0;
      let tp = P.mode === 1 ? 1.42 : slamP !== null ? slamP : P.charging ? -0.14 : swimP ? 1.2 : (running && !P.guard ? 0.2 : 0.09) * wa + P.guardAmt * 0.1;
      if (P.hurtT > 0) tp = -0.38;
      if (P.dead) tp = 1.45;   // 倒地：趴在水里
      P.pitch = damp(P.pitch, tp, P.mode === 1 || P.dead ? 10 : slamP !== null ? 16 : 6, dt);
      // 胖身子的果冻弹性：压扁、拉长、回弹
      P.sqV += (-(P.sq - P.sqT) * 190 - P.sqV * 11) * dt; P.sq = clamp(P.sq + P.sqV * dt, -0.16, 0.16);
      P.headPitch = damp(P.headPitch, -P.pitch * 0.8, 8, dt);
      P.hatTilt = damp(P.hatTilt, -P.pitch * 0.15 + (running ? -0.1 : 0), 6, dt);
      let fo = 0.18 + wa * 0.1, sw = sn * 0.45 * wa;
      if (swimP) { fo = 0.9 + Math.sin(P.phase * 1.6) * 0.35; sw = Math.cos(P.phase * 1.6) * 0.6; }
      if (P.mode === 1) { fo = 0.3; sw = -0.9; }
      let foR = fo, swR = sw;
      if (slashing() || P.charging) { fo = 1.0; sw = -0.5; } else if (P.guardAmt > 0.3) { fo = 0.8; sw = -0.3; }
      P.flipL = damp(P.flipL, fo, 14, dt); P.flipR = damp(P.flipR, foR, 18, dt);
      P.swingL = damp(P.swingL, -sw, 14, dt); P.swingR = damp(P.swingR, swR, 14, dt);
      P.wet = P.swim > 0.4 ? 1 : Math.max(0, P.wet - dt * 0.08);
      // 眨眼与东张西望
      P.blinkT -= dt; if (P.blinkT < 0) { P.blinkT = rnd(2, 5); } P.blink = P.blinkT < 0.12 ? 0.12 : 1;
      P.lookT -= dt; if (P.lookT < 0) { P.lookT = rnd(2, 5); P.look = P.speed < 0.3 ? rnd(-0.6, 0.6) : 0; }
      P.headYaw = damp(P.headYaw, P.speed < 0.3 && !slashing() ? P.look : 0, 4, dt);
      // 走过或滑过蒲公英，绒球被带散
      if (P.speed > 0.6 || P.mode === 1) {
        const rr = P.mode === 1 ? 0.9 : 0.5;
        for (const d of W.dandelions) if (d.blown < 0.5 && Math.abs(d.x - P.x) < rr && Math.abs(d.z - P.z) < rr && Math.hypot(d.x - P.x, d.z - P.z) < rr) blowDandelion(d, P.vx * 0.3, P.vz * 0.3);
      }

      // 草地留痕、水中尾迹
      const spd = Math.hypot(P.vx, P.vz);
      if (P.swim < 0.6) {
        const dx = spd > 0.1 ? P.vx / spd : 0, dz = spd > 0.1 ? P.vz / spd : 0, k = Math.min(spd / 2, 1);
        const belly = P.mode === 1;
        stamp(P.x, P.z, belly ? 0.8 : 0.52, 0, dx * k, dz * k, belly ? 1.3 : 0.95, 1 - Math.exp(-dt * (spd > 0.2 ? 9 : 2.5)));
      }
      if (P.swim > 0.45) {
        drop(P.x + Math.sin(P.face) * 0.25, P.z + Math.cos(P.face) * 0.25, 0.28, -(0.004 + 0.007 * Math.min(spd, 4)));
        if (Math.sin(P.bobT * 2.3) > 0.995) drop(P.x, P.z, 0.35, -0.03);
      } else if (g2 < WL - 0.02) {
        P.wadeT -= dt;
        if (spd > 0.4 && P.wadeT < 0) { P.wadeT = 0.1; drop(P.x, P.z, 0.22, -0.02); }
      }
      if (P.swim > 0.35 && P.wasSwim <= 0.35 && spd > 1.5) { drop(P.x, P.z, 0.45, -0.25); splash(P.x, P.z, 22, 1); }
      P.wasSwim = P.swim;
    }

    function updateCamera(dt) {
      cam.yaw = dampAngle(cam.yaw, cam.yawT, 6, dt);
      cam.dist = damp(cam.dist, cam.distT, 6, dt);
      const fight = !!Boss && Boss.engaged(), sep = Boss ? Math.hypot(bossB.x - P.x, bossB.z - P.z) : 0;
      cam.fight = damp(cam.fight || 0, fight ? 1 : 0, 2.5, dt);
      let tx = P.x + P.vx * 0.3, tz = P.z + P.vz * 0.3;
      if (Boss && cam.fight > 0.01) { const w = cam.fight * 0.38 * clamp(1 - (sep - 10) / 6, 0, 1); tx = lerp(tx, bossB.x, w); tz = lerp(tz, bossB.z, w); }
      cam.x = damp(cam.x, tx, 3.2, dt); cam.z = damp(cam.z, tz, 3.2, dt);
      cam.y = damp(cam.y, Math.max(P.y, WL) + 0.4, 3, dt);
      cam.shake = Math.max(0, cam.shake - dt);
      cam.near = W.poi ? damp(cam.near || 0, smoothstep(17, 7, Math.hypot(P.x - W.poi.x, P.z - W.poi.z)) * (1 - cam.fight), 1.5, dt) : 0;
      const nr = cam.near * cam.near * (3 - 2 * cam.near), pk = FX.punch * FX.punch * (3 - 2 * FX.punch);
      const pitch = cam.pitch - nr * 0.16 + cam.fight * 0.12, dist = (cam.dist + nr * 11 + cam.fight * (1 + clamp(sep, 0, 10) * 0.35)) * (1 - pk * 0.1);
      const sk = cam.shake * 0.25, cp = Math.cos(pitch), sp = Math.sin(pitch);
      const tgt = [cam.x + Math.sin(T * 61) * sk, cam.y + nr * 3.4, cam.z + Math.cos(T * 53) * sk];
      const eye = [tgt[0] + Math.sin(cam.yaw) * cp * dist, tgt[1] + sp * dist, tgt[2] + Math.cos(cam.yaw) * cp * dist];
      M4.lookAt(F.view, eye, tgt, [0, 1, 0]);
      M4.perspective(F.proj, 0.5, SC.w / SC.h, 1, 160);
      M4.mul(F.vp, F.proj, F.view);
      M4.invert(F.inv, F.vp);
      F.camPos = eye;
      F.camR = [F.view[0], F.view[4], F.view[8]]; F.camU = [F.view[1], F.view[5], F.view[9]];
      const h = M4.xform(F.vp, P.x, P.y + 0.75, P.z);
      cam.fy = damp(cam.fy, clamp(h[1] / h[3] * 0.5 + 0.5, 0.2, 0.8), 6, dt);
      // 移轴清晰带：打起来时放宽到企鹅和心魔都在里面
      let ff = clamp(h[1] / h[3] * 0.5 + 0.5, 0.2, 0.8), bx = 0;
      if (Boss && cam.fight > 0.01 && Boss.visible()) {
        const hb = M4.xform(F.vp, bossB.x, bossB.y + bossB.hop + 1, bossB.z);
        if (hb[3] > 0) { const fb = clamp(hb[1] / hb[3] * 0.5 + 0.5, 0.12, 0.88); bx = Math.abs(ff - fb) * 0.5 * cam.fight; ff = lerp(ff, (ff + fb) / 2, cam.fight); }
      }
      cam.ffy = damp(cam.ffy == null ? ff : cam.ffy, ff, 6, dt); cam.bandX = damp(cam.bandX || 0, bx, 6, dt);
      cam.px = h[0] / h[3] * 0.5 + 0.5; cam.pd = Math.hypot(P.x - eye[0], P.y + 0.6 - eye[1], P.z - eye[2]);
    }

    function updateEnv(dt) {
      F.rain = damp(F.rain, S.rain ? 1 : 0, 1.2, dt);
      const dim = 1 - F.rain * 0.62;
      if (W.marsh) {
        // 芦苇荡永远是傍晚：时辰滑块只管太阳离地平线多高，越低越橙
        const elev = lerp(0.05, 0.5, S.mtime), az = W.sunAz, warm = 1 - 0.65 * smoothstep(0.05, 0.5, elev);
        F.sunDir = norm3([Math.cos(elev) * Math.sin(az), Math.sin(elev), Math.cos(elev) * Math.cos(az)]);
        F.sunCol = mix3([2.5, 2.0, 1.2], [2.8, 1.55, 0.6], warm).map((v) => v * dim);
        F.skyCol = mix3(mix3([0.36, 0.36, 0.4], [0.46, 0.33, 0.26], warm), [0.42, 0.42, 0.44], F.rain * 0.7);
        F.gndCol = mix3([0.1, 0.08, 0.045], [0.12, 0.075, 0.04], warm);
        F.fogCol = mix3(mix3([0.78, 0.64, 0.48], [0.94, 0.6, 0.34], warm), [0.52, 0.5, 0.5], F.rain * 0.8);
        F.warm = warm;
      } else {
        const t = S.time, warm = Math.pow(1 - Math.sin(t * Math.PI), 1.4);
        const elev = 0.18 + Math.sin(t * Math.PI) * 0.8, az = lerp(-2.4, 2.4, t) + 0.6;
        F.sunDir = norm3([Math.cos(elev) * Math.sin(az), Math.sin(elev), Math.cos(elev) * Math.cos(az)]);
        F.sunCol = mix3([2.72, 2.44, 2.0], [2.8, 1.5, 0.75], warm).map((v) => v * dim);
        F.skyCol = mix3(mix3([0.34, 0.46, 0.63], [0.44, 0.35, 0.46], warm), [0.42, 0.46, 0.5], F.rain * 0.7);
        F.gndCol = mix3([0.13, 0.15, 0.07], [0.16, 0.1, 0.06], warm);
        F.fogCol = mix3(mix3([0.44, 0.55, 0.62], [0.72, 0.5, 0.4], warm), [0.5, 0.55, 0.58], F.rain * 0.8);
        F.warm = warm;
      }
      const wa = W.marsh ? -0.62 + Math.sin(T * 0.05) * 0.12 : 0.35 + Math.sin(T * 0.05) * 0.3;
      F.wind = [Math.cos(wa), Math.sin(wa), S.wind * (1 + F.rain * 0.5)];
      F.player = [P.x, P.y, P.z, P.mode === 1 ? 0.75 : 0.58];
      F.time = T;
      // 光源视锥跟着镜头，按纹素对齐防抖
      const fx = -Math.sin(cam.yaw), fz = -Math.cos(cam.yaw);
      const c = [cam.x + fx * 4, 0.3, cam.z + fz * 4], sd = F.sunDir;
      M4.lookAt(F.lv, [c[0] + sd[0] * 60, c[1] + sd[1] * 60, c[2] + sd[2] * 60], c, Math.abs(sd[1]) > 0.99 ? [0, 0, 1] : [0, 1, 0]);
      M4.ortho(F.lp, -27, 27, -27, 27, 10, 130);
      M4.mul(F.lightVP, F.lp, F.lv);
      const o = M4.xform(F.lightVP, 0, 0, 0), half = shadow.size / 2;
      F.lightVP[12] += (Math.round(o[0] * half) - o[0] * half) / half;
      F.lightVP[13] += (Math.round(o[1] * half) - o[1] * half) / half;
      F.shadowTexel = 1 / shadow.size;
    }

    // 声音：镜头当耳朵，附近有多少水、脚下是草还是水，换成各层音量
    const snd = { t: 0, water: 0 };
    function updateSound(dt) {
      snd.t -= dt;
      if (snd.t <= 0) {
        snd.t = 0.25; let n = 0;
        for (let i = 0; i < 12; i++) { const a = (i / 12) * TAU, r = i % 2 ? 3 : 6.5; if (W.heightAt(cam.x + Math.cos(a) * r, cam.z + Math.sin(a) * r) < WL - 0.05) n++; }
        snd.water = n / 12;
      }
      const g = W.heightAt(P.x, P.z), wet = g < WL - 0.01;
      Sound.listener(cam.x, cam.z, Math.cos(cam.yaw), -Math.sin(cam.yaw));
      P.musicEnergy = Math.max(0, P.musicEnergy - dt * 0.22);
      P.beatFxT = Math.max(0, P.beatFxT - dt);
      Sound.update({ wind: F.wind[2], rain: F.rain, water: snd.water, grass: W.grassAt(P.x, P.z), marsh: !!W.marsh, speed: P.speed,
        wade: wet && P.mode === 0 && P.swim < 0.5 ? 1 : 0, swim: P.swim, slide: P.mode === 1 ? clamp(Math.hypot(P.vx, P.vz) / 6, 0, 1) : 0, slideWet: wet, dusk: F.warm,
        fight: Boss && Boss.engaged() ? (bossB.p2 ? 2 : 1) : 0, charge: P.charging ? 0.15 + 0.85 * smoothstep(0, CHG.full, P.chg) : 0, energy: P.musicEnergy });
    }

    let petalAcc = 0, rainAcc = 0, fluffAcc = 0;
    function updateEntities(dt) {
      // 锦鲤
      W.koi.forEach((k, i) => {
        const dpx = k.x - P.x, dpz = k.z - P.z, dpl = Math.hypot(dpx, dpz);
        if (dpl < 3.4 && P.y < 0.35) k.flee = 1.6;
        k.flee -= dt;
        k.turn = damp(k.turn, (vnoise(T * 0.35, k.seed * 50, 3) - 0.5) * 2.6, 2, dt);
        k.h += k.turn * dt;
        if (k.flee > 0) k.h = dampAngle(k.h, Math.atan2(dpx, dpz), 5, dt);
        const lx = k.x + Math.sin(k.h) * 1.3, lz = k.z + Math.cos(k.h) * 1.3;
        if (WL - W.heightAt(lx, lz) < 0.6) k.h = dampAngle(k.h, Math.atan2(W.pondC.x - k.x, W.pondC.z - k.z) + Math.sin(T + i) * 0.8, 3.5, dt);
        for (const o of W.koi) { if (o === k) continue; const dx = k.x - o.x, dz = k.z - o.z, d = Math.hypot(dx, dz); if (d < 0.6 && d > 0.01) { k.x += (dx / d) * (0.6 - d) * dt * 3; k.z += (dz / d) * (0.6 - d) * dt * 3; } }
        const sp = k.flee > 0 ? 3.2 : 0.55 + 0.35 * Math.sin(T * 0.4 + k.seed * 20);
        k.x += Math.sin(k.h) * sp * dt; k.z += Math.cos(k.h) * sp * dt;
        if (WL - W.heightAt(k.x, k.z) < 0.35) { k.x -= Math.sin(k.h) * sp * dt * 1.5; k.z -= Math.cos(k.h) * sp * dt * 1.5; k.h += Math.PI * dt * 2; }
        k.ph += dt * (4 + sp * 7);
        k.rise -= dt;
        let ty = -0.4 - 0.12 * Math.sin(T * 0.3 + k.seed * 9);
        if (k.rise < 0 && k.flee <= 0) { ty = -0.13; if (!k.popped && k.y > -0.17) { k.popped = true; drop(k.x + Math.sin(k.h) * 0.3, k.z + Math.cos(k.h) * 0.3, 0.12, -0.06); Sound.play('plop', k.x, k.z, 0.35); } }
        if (k.rise < -2.2) { k.rise = rnd(6, 14); k.popped = false; }
        k.y = damp(k.y, Math.max(ty, W.heightAt(k.x, k.z) + 0.12), 1.6, dt);
        koiInst.set([k.x, k.y, k.z, k.h, k.ph, k.s, k.seed, 0], i * 8);
      });
      // 睡莲：被企鹅推开、彼此挤开、回到深水
      const inWater = P.y < 0.15;
      W.lilies.forEach((l, i) => {
        const dx = l.x - P.x, dz = l.z - P.z, d = Math.hypot(dx, dz), rr = l.s + 0.42;
        if (inWater && d < rr && d > 0.01) { const f = (rr - d) * 14; l.vx += (dx / d) * f * dt + P.vx * dt * 2; l.vz += (dz / d) * f * dt + P.vz * dt * 2; l.vr += (dx * P.vz - dz * P.vx) * dt * 0.6; if (Math.random() < dt * 6) drop(l.x, l.z, 0.18, -0.012); }
        for (let j = i + 1; j < W.lilies.length; j++) {
          const o = W.lilies[j], ex = l.x - o.x, ez = l.z - o.z, e = Math.hypot(ex, ez), m = (l.s + o.s) * 0.95;
          if (e < m && e > 0.001) { const f = (m - e) * 4 * dt; l.vx += (ex / e) * f; l.vz += (ez / e) * f; o.vx -= (ex / e) * f; o.vz -= (ez / e) * f; }
        }
        if (WL - W.heightAt(l.x, l.z) < 0.32) { const ex = W.pondC.x - l.x, ez = W.pondC.z - l.z, e = Math.hypot(ex, ez) || 1; l.vx += (ex / e) * dt * 1.2; l.vz += (ez / e) * dt * 1.2; }
        l.vx += (vnoise(l.x * 0.2, T * 0.05, 5) - 0.5) * dt * 0.12 + F.wind[0] * F.wind[2] * dt * 0.01;
        l.vz += (vnoise(l.z * 0.2, T * 0.05, 6) - 0.5) * dt * 0.12 + F.wind[1] * F.wind[2] * dt * 0.01;
        const k = Math.exp(-dt * 1.3); l.vx *= k; l.vz *= k; l.vr *= Math.exp(-dt * 1.8);
        l.x += l.vx * dt; l.z += l.vz * dt; l.rot += l.vr * dt;
        lilyInst.set([l.x, l.z, l.rot, l.s, l.flower, l.tint, l.ph, 0], i * 8);
      });
      // 蝴蝶
      for (const f of W.flies) {
        const dpx = f.x - P.x, dpz = f.z - P.z, dpl = Math.hypot(dpx, dpz);
        if (dpl < 2.3) f.flee = 2.5;
        f.flee = Math.max(0, f.flee - dt);
        f.wt -= dt;
        if (f.wt < 0 || f.tx === undefined) { f.wt = rnd(0.8, 3); f.tx = f.hx + rnd(-2.2, 2.2); f.tz = f.hz + rnd(-2.2, 2.2); }
        let tx = f.tx - f.x, tz = f.tz - f.z;
        if (f.flee > 0) { tx = dpx; tz = dpz; }
        const tl = Math.hypot(tx, tz) || 1, ms = f.flee > 0 ? 3 : 1.1;
        f.vx = damp(f.vx, (tx / tl) * ms + Math.sin(T * 3 + f.ph) * 0.5, 2.5, dt); f.vz = damp(f.vz, (tz / tl) * ms + Math.cos(T * 2.6 + f.ph) * 0.5, 2.5, dt);
        f.x += f.vx * dt; f.z += f.vz * dt;
        f.y = damp(f.y, W.heightAt(f.x, f.z) + 0.55 + (f.flee > 0 ? 1.3 : 0) + Math.sin(T * 2 + f.wt) * 0.15, 2, dt);
        f.ph += dt * (17 + f.flee * 6);
      }
      // 花瓣
      petalAcc += dt;
      if (petalAcc > 0.12) {
        petalAcc = 0;
        for (const b of W.blossoms) {
          if (Math.hypot(b.x - cam.x, b.z - cam.z) > 28 || Math.random() > 0.22) continue;
          const a = rnd(0, TAU), r = rnd(0, b.r), c = (b.leaf ? LEAF : PETAL)[(Math.random() * 3) | 0];
          emit({ x: b.x + Math.cos(a) * r, y: b.y + rnd(-0.3, 0.6), z: b.z + Math.sin(a) * r, vx: rnd(-0.3, 0.3), vz: rnd(-0.3, 0.3), life: rnd(8, 12), size: rnd(0.04, 0.06), r: c[0], g: c[1], b: c[2], type: 2, grav: 0.35, drag: 2.4, rot: rnd(0, TAU), vr: rnd(-3, 3) });
        }
      }
      // 芦苇荡：芦花被风扯下来，在夕照里慢慢飘
      if (W.marsh) {
        fluffAcc += dt * 7 * (0.4 + 0.6 * Math.min(F.wind[2], 1.6));
        while (fluffAcc > 1) {
          fluffAcc -= 1;
          const x = cam.x + rnd(-14, 14) - F.wind[0] * 6, z = cam.z + rnd(-12, 12) - F.wind[1] * 6;
          if (W.reedAt(x, z) < 0.25) continue;
          emit({ x, y: W.heightAt(x, z) + rnd(1.3, 2.1), z, vx: F.wind[0] * 0.6, vy: rnd(0, 0.3), vz: F.wind[1] * 0.6, life: rnd(6, 10), size: rnd(0.04, 0.06), r: 1.0, g: 0.86, b: 0.62, a: 0.5, type: 6, fluff: true, grav: -0.02, drag: 1.2, rot: rnd(0, TAU), vr: rnd(-2, 2) });
        }
      }
      // 雨
      if (F.rain > 0.05) {
        rainAcc += dt * 220 * F.rain;
        while (rainAcc > 1) {
          rainAcc -= 1;
          const x = cam.x + rnd(-16, 16), z = cam.z + rnd(-16, 16);
          emit({ x, y: W.heightAt(x, z) + rnd(4, 9), z, vx: F.wind[0] * 1.5, vy: -15, vz: F.wind[1] * 1.5, life: 2, size: 0.22, r: 0.75, g: 0.82, b: 0.9, a: 0.5, type: 4, st: 0.05, grav: 0, drag: 0 });
          if (Math.random() < 0.25) { const dx = SIM.ox + Math.random() * SIM.size, dz = SIM.oz + Math.random() * SIM.size; if (W.heightAt(dx, dz) < WL - 0.05) drop(dx, dz, 0.06, -0.025); }
        }
      }
      // 粒子积分
      for (let i = parts.length - 1; i >= 0; i--) {
        const p = parts[i];
        p.life -= dt;
        if (p.life <= 0) { parts[i] = parts[parts.length - 1]; parts.pop(); continue; }
        if (p.rest === 2) { p.x += (F.wind[0] * 0.08 + Math.sin(T + p.seed) * 0.03) * dt; p.z += F.wind[1] * 0.08 * dt; continue; }
        if (p.rest === 1) continue;
        p.vy -= p.grav * dt;
        const k = Math.exp(-p.drag * dt); p.vx *= k; p.vy *= k; p.vz *= k;
        if (p.type === 6) { p.vy += Math.sin(T * 1.7 + p.seed) * 0.35 * dt; p.vx += F.wind[0] * F.wind[2] * 0.9 * dt; p.vz += F.wind[1] * F.wind[2] * 0.9 * dt; }
        if (p.type === 2 || p.type === 1) { p.vx += (Math.sin(T * 2.3 + p.seed) * 0.9 + F.wind[0] * F.wind[2] * 0.6) * dt; p.vz += (Math.cos(T * 1.9 + p.seed) * 0.9 + F.wind[1] * F.wind[2] * 0.6) * dt; }
        p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; p.rot += p.vr * dt;
        const g = W.heightAt(p.x, p.z);
        if (p.y < Math.max(g, WL)) {
          if (p.type === 0 || p.type === 4 || p.type === 5 || p.type >= 7 || p.fluff) {
            if (g < WL && p.type !== 5 && Math.random() < (p.type === 4 ? 0.08 : 0.6)) drop(p.x, p.z, 0.06, -0.015);
            parts[i] = parts[parts.length - 1]; parts.pop(); continue;
          }
          if (g < WL) { p.rest = 2; p.y = WL + 0.012; p.life = Math.min(p.life, rnd(4, 8)); }
          else { p.rest = 1; p.y = g + 0.012; p.life = Math.min(p.life, rnd(2, 5)); }
          p.vr = 0;
        }
      }
    }

    // ---------- 绘制 ----------
    function use(pg, vp) {
      gl.useProgram(pg.p);
      const u = pg.u;
      gl.uniformMatrix4fv(u.uVP, false, vp || F.vp);
      gl.uniform3fv(u.uCamPos, F.camPos); gl.uniform1f(u.uTime, F.time);
      gl.uniform3fv(u.uSunDir, F.sunDir); gl.uniform3fv(u.uSunCol, F.sunCol); gl.uniform3fv(u.uSkyCol, F.skyCol);
      gl.uniform3fv(u.uGndCol, F.gndCol); gl.uniform3fv(u.uFogCol, F.fogCol); gl.uniform1f(u.uRain, F.rain);
      gl.uniform3fv(u.uWind, F.wind); gl.uniform4fv(u.uPlayer, F.player);
      gl.uniformMatrix4fv(u.uLightVP, false, F.lightVP); gl.uniform1f(u.uShadowTexel, F.shadowTexel);
      gl.uniform3f(u.uInterW, IN.ox, IN.oz, IN.world); gl.uniform3f(u.uSimW, SIM.ox, SIM.oz, SIM.size); gl.uniform1f(u.uSimOn, SIM.on ? 1 : 0);
      gl.uniform1i(u.uWorld, 0); gl.uniform1i(u.uNoise, 1); gl.uniform1i(u.uShadow, 2); gl.uniform1i(u.uInter, 3); gl.uniform1i(u.uSim, 4); gl.uniform1i(u.uInter2, 8);
      return u;
    }
    function bindTex(unit, t) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); }
    function drawModels(depth) {
      if (!models.size) return;
      const u = depth ? use(PG.modelD, F.lightVP) : use(PG.model);
      if (!depth) { gl.uniform4f(u.uPScr, cam.px, cam.fy, cam.pd, 1); gl.uniform2f(u.uRes, SC.w, SC.h); }
      gl.uniform1i(u.uAlbedo, 9);
      gl.uniform1i(u.uNormalMap, 10);
      gl.uniform1i(u.uMetalRough, 11);
      for (const model of models) {
        if (depth && !model.castShadow) continue;
        for (const { gpu, indexed, count, mat, matrix, mirrored, normalMatrix } of model.parts) {
          gl.frontFace(mirrored ? gl.CW : gl.CCW);
          if (mat.doubleSided) gl.disable(gl.CULL_FACE);
          else gl.enable(gl.CULL_FACE);
          gl.uniformMatrix4fv(u.uModel, false, matrix);
          gl.uniform1f(u.uAlphaCutoff, mat.alphaCutoff);
          if (!depth || mat.alphaCutoff >= 0) {
            const mt = model.tint, c = mat.tint;
            gl.uniform4f(u.uTint, mt ? c[0] * mt[0] : c[0], mt ? c[1] * mt[1] : c[1], mt ? c[2] * mt[2] : c[2], c[3]);
            bindTex(9, mat.color);
          }
          if (!depth) {
            gl.uniformMatrix3fv(u.uNormalMatrix, false, normalMatrix);
            gl.uniform3f(u.uSurface, mat.metal, mat.roughness, mat.normalScale);
            bindTex(10, mat.normal);
            bindTex(11, mat.metalRough);
          }
          gl.bindVertexArray(gpu.vao);
          if (indexed) gl.drawElements(gl.TRIANGLES, count, gpu.type, 0);
          else gl.drawArrays(gl.TRIANGLES, 0, count);
        }
      }
      gl.frontFace(gl.CCW);
      gl.disable(gl.CULL_FACE);
    }
    function fsq() { gl.bindVertexArray(emptyVAO); gl.drawArrays(gl.TRIANGLES, 0, 3); }

    const tmpM = M4.create();
    const MAT0 = [0.3, 0, 0, 0];
    function part(u, mesh, base, tx, ty, tz, sx, sy, sz, col, mat, rot) {
      tmpM.set(base); M4.translate(tmpM, tx, ty, tz); if (rot) rot(tmpM); M4.scale(tmpM, sx, sy, sz);
      gl.uniformMatrix4fv(u.uModel, false, tmpM); gl.uniform3fv(u.uColor, col); gl.uniform4fv(u.uMat, mat || MAT0);
      mesh.draw();
    }
    const PAL = {
      hero: { body: C.dark, belly: C.cream, sash: C.indigo, eye: C.black, cheek: C.pink, beak: C.orange, straw: C.straw, ring: C.wood, feet: C.orange, sheath: C.sheath, gold: C.gold, hilt: C.hilt, blade: C.steel, pat: 2, tassel: C.jade },
      // 心魔：乌黑的身子、暗红的腰带和眼睛、黑斗笠、黑剑
      dark: { body: srgb('#0c0a10'), belly: srgb('#2b2631'), sash: srgb('#6e0f1d'), eye: [1, 0.07, 0.03], eyeEm: 3.2, beak: srgb('#4e3a2a'), straw: srgb('#2a2320'), ring: srgb('#5c0d18'), feet: srgb('#3e2c20'), sheath: srgb('#120c0c'), gold: srgb('#3a3335'), hilt: srgb('#1a1214'), blade: [0.1, 0.09, 0.1], pat: 3, tassel: srgb('#9a1426') },
    };
    function heroSword() {
      if (slashing()) {
        const m = MOVES[P.combo], gw = m.slam ? (P.slashT < SLAM.hang ? P.glow : 1 - smoothstep(SLAM.hit, SLAM.hit + 0.2, P.slashT)) : 0;
        return { rel: P.so, px: 0, pz: 0, y: 0.64 + swordRise(m, P.so), back: m.slam ? 0.28 : 0, elev: m.slam ? swordElev(P.slashT) : 0, glow: gw, tas: Math.sign(m.a1 - m.a0) * 0.9 };
      }
      if (P.charging) {
        // 蓄力：剑慢慢举过头顶，越蓄越亮，蓄满后微微发颤
        return { rel: P.so + (P.chgFull ? Math.sin(T * 47) * 0.03 : 0), px: 0, pz: 0, y: 0.64, back: 0.28, elev: chgElev(), glow: P.glow, tas: 0.9 };
      }
      if (P.guardAmt > 0.25 || P.parryFx > 0.05) {
        // 格挡架势：剑斜横在身前；完美格挡那一下剑往上一挑、亮一下
        const f = P.parryFx * P.parryFx, g = Math.min(1, P.guardAmt * 1.3);
        return { rel: lerp(1.3, 2.3, g) - f * 0.45, px: -0.25 * g, pz: 0.3 * g + f * 0.08, y: 0.66 + 0.06 * g + f * 0.12, back: 0, elev: lerp(-0.2, 0.9, g) + f * 0.55, glow: f * 1.2, tas: 0.6 };
      }
      return null;
    }
    function drawActor(u, A, L, sw, k) {
      const R0 = M4.create(); M4.translate(R0, A.x, A.y + A.hop, A.z); if (k !== 1) M4.scale(R0, k, k, k); M4.rotY(R0, A.face + A.spin);
      const Bm = M4.clone(R0); M4.translate(Bm, 0, A.bob + 0.45, 0); M4.rotX(Bm, A.pitch); M4.rotZ(Bm, A.roll); M4.translate(Bm, 0, -0.45, 0);
      const sxz = 1 / Math.sqrt(1 + A.sq); M4.scale(Bm, sxz, 1 + A.sq, sxz);
      const fl = A.flash || 0, tw = fl ? (c) => [lerp(c[0], 1, fl * 0.55), lerp(c[1], 0.42, fl * 0.55), lerp(c[2], 0.38, fl * 0.55)] : (c) => c;
      const wet = A.wet, gloss = [0.55, 0, fl * 1.2, wet];
      part(u, SPH, Bm, 0, 0.52, 0, 0.44, 0.5, 0.42, tw(L.body), gloss);
      part(u, SPH, Bm, 0, 0.47, 0.15, 0.36, 0.42, 0.3, tw(L.belly), [0.2, 0, fl * 1.2, wet]);
      part(u, TOR, Bm, 0, 0.47, 0, 0.445, 0.55, 0.43, L.sash, [0.25, 0, 0, 0]);
      // 腰带结与飘带（心魔的更长）
      part(u, SPH, Bm, -0.2, 0.47, -0.38, 0.07, 0.06, 0.05, L.sash, [0.25, 0, 0, 0]);
      const fw = Math.sin(T * 7) * 0.12, drag = Math.min(A.speed, 5) * 0.12, ln = L.eyeEm ? 1.6 : 1;
      for (const s of [-1, 1]) part(u, SPH, Bm, -0.2 + s * 0.03, 0.45, -0.41, 0.045, 0.14 * ln, 0.016, L.sash, [0.25, 0, 0, 0], (m) => { M4.rotZ(m, s * 0.3); M4.rotX(m, -0.3 - drag + fw * s); M4.translate(m, 0, -0.12 * ln, 0); });
      // 头部
      const Hd = M4.clone(Bm); M4.translate(Hd, 0, 0.82, 0); M4.rotY(Hd, A.headYaw); M4.rotX(Hd, A.headPitch); M4.translate(Hd, 0, -0.82, 0);
      part(u, SPH, Hd, 0, 1.0, 0.03, 0.34, 0.33, 0.34, tw(L.body), gloss);
      part(u, SPH, Hd, 0, 0.965, 0.19, 0.27, 0.235, 0.2, tw(L.belly), [0.2, 0, fl * 1.2, 0]);
      for (const s of [-1, 1]) {
        if (L.eyeEm) {
          // 心魔：眼角上挑的红眼，压着两道怒眉
          const e = A.eye == null ? 1 : A.eye;
          part(u, SPH, Hd, s * 0.105, 1.03, 0.36, 0.062, 0.032 * Math.max(A.blink, 0.3), 0.04, L.eye, [0, 0, L.eyeEm * e, 0], (m) => M4.rotZ(m, s * 0.35));
          part(u, SPH, Hd, s * 0.1, 1.1, 0.345, 0.075, 0.017, 0.03, [0.01, 0.01, 0.012], MAT0, (m) => M4.rotZ(m, s * 0.5));
        } else {
          part(u, SPH, Hd, s * 0.1, 1.03, 0.36, 0.055, 0.075 * A.blink, 0.04, L.eye, [1, 0, 0, 0]);
          if (A.blink > 0.5) part(u, SPH, Hd, s * 0.1 + 0.018, 1.06, 0.392, 0.018, 0.022, 0.012, C.white, [0, 0, 1.4, 0]);
          part(u, SPH, Hd, s * 0.175, 0.94, 0.33, 0.05, 0.028, 0.02, L.cheek, [0, 0, 0.12, 0]);
        }
      }
      part(u, SPH, Hd, 0, 0.935, 0.395, 0.085, 0.05, 0.09, L.beak, [0.5, 0, 0.05, 0]);
      // 斗笠
      const Ht = M4.clone(Hd); M4.translate(Ht, 0, 1.17, 0); M4.rotX(Ht, -0.1 + A.hatTilt); M4.rotZ(Ht, 0.07);
      part(u, CONE, Ht, 0, 0, 0, 0.58, 0.27, 0.58, L.straw, [0.12, 1, 0, 0]);
      part(u, TOR, Ht, 0, 0.01, 0, 0.53, 0.1, 0.53, L.ring, [0.2, 0, 0, 0]);
      part(u, SPH, Ht, 0, 0.27, 0, 0.045, 0.036, 0.045, L.ring, [0.4, 0, 0, 0]);
      // 鳍（剑在手里时右鳍跟剑一起画）
      for (const s of [-1, 1]) {
        if (s < 0 && sw) continue;
        const out = s < 0 ? A.flipR : A.flipL, swg = s < 0 ? A.swingR : A.swingL;
        part(u, SPH, Bm, s * 0.36, 0.8, 0, 0.085, 0.27, 0.16, tw(L.body), gloss, (m) => { M4.rotZ(m, s * out); M4.rotX(m, swg); M4.translate(m, 0, -0.24, 0); });
      }
      // 脚
      for (const s of [-1, 1]) {
        const ph = A.phase + (s > 0 ? 0 : Math.PI), wa = Math.min(A.walkAmt, 1) + (A.swim > 0.5 ? 0.8 : 0);
        const lift = Math.max(0, Math.sin(ph)) * 0.08 * wa, fwd = Math.cos(ph) * 0.07 * wa;
        part(u, SPH, Bm, s * 0.16, 0.035 + lift, 0.13 + fwd, 0.11, 0.045, 0.16, L.feet, [0.3, 0, 0.03, 0], (m) => M4.rotX(m, -lift * 2.5));
      }
      if (sw) {
        // 剑在手里：先转到朝向，再挪到握点、转到剑角、抬仰角
        const Sa = M4.create(); M4.translate(Sa, A.x, A.y + A.hop, A.z); if (k !== 1) M4.scale(Sa, k, k, k);
        M4.translate(Sa, 0, A.bob + sw.y, 0); M4.rotY(Sa, A.face); if (sw.px || sw.pz) M4.translate(Sa, sw.px, 0, sw.pz); M4.rotY(Sa, sw.rel);
        if (sw.back) M4.translate(Sa, 0, 0, -sw.back);
        if (sw.elev) M4.rotZ(Sa, -sw.elev);
        part(u, SPH, Sa, -0.36, 0.0, 0, 0.17, 0.085, 0.13, tw(L.body), gloss);
        const Sw = M4.clone(Sa); M4.translate(Sw, -0.62, 0, 0); M4.rotZ(Sw, Math.PI / 2); M4.rotY(Sw, Math.PI / 2);
        part(u, CYL, Sw, 0, -0.2, 0, 0.026, 0.2, 0.026, L.hilt, [0.3, 0, 0, 0]);
        part(u, CYL, Sw, 0, -0.01, 0, 0.075, 0.025, 0.05, L.gold, [0.8, 0, 0, 0]);
        part(u, BLADE, Sw, 0, 0.015, 0, 0.06, 0.95, 0.014, L.blade, [0.9, L.pat, 0.12 + sw.glow * 2.6, 0]);
        // 剑穗跟着甩
        part(u, SPH, Sw, 0, -0.24, 0, 0.022, 0.1, 0.018, L.tassel, [0.2, 0, 0.05, 0], (mm) => { M4.rotX(mm, sw.tas); M4.translate(mm, 0, -0.09, 0); });
      } else {
        const Bk = M4.clone(Bm); M4.translate(Bk, 0.0, 0.64, -0.45); M4.rotX(Bk, 0.22); M4.rotZ(Bk, 0.75);
        part(u, CYL, Bk, 0, -0.42, 0, 0.038, 0.84, 0.028, L.sheath, [0.4, 0, 0, 0]);
        part(u, CYL, Bk, 0, 0.42, 0, 0.07, 0.022, 0.05, L.gold, [0.8, 0, 0, 0]);
        part(u, CYL, Bk, 0, 0.44, 0, 0.026, 0.2, 0.026, L.hilt, [0.3, 0, 0, 0]);
        part(u, SPH, Bk, 0, 0.66, 0, 0.034, 0.034, 0.034, L.gold, [0.8, 0, 0, 0]);
        part(u, SPH, Bk, 0, 0.66, 0, 0.022, 0.1, 0.018, L.tassel, [0.2, 0, 0.05, 0], (m) => { M4.rotZ(m, -0.75 + Math.sin(T * 5) * 0.15 + A.roll); M4.translate(m, 0, -0.09, 0); });
      }
    }
    const drawPenguin = (u) => drawActor(u, P, PAL.hero, heroSword(), 1);
    const drawBoss = (u) => { if (Boss && Boss.visible() && bossB.k > 0.02) drawActor(u, bossB, PAL.dark, bossB.sw, bossB.k); };
    function drawLilies(isDepth) {
      gl.bindBuffer(gl.ARRAY_BUFFER, lilyBuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, lilyInst);
      gl.bindVertexArray(padM.vao); gl.drawElementsInstanced(gl.TRIANGLES, padM.count, padM.type, 0, W.lilies.length);
      if (!isDepth) { gl.bindVertexArray(lotusM.vao); gl.drawElementsInstanced(gl.TRIANGLES, lotusM.count, lotusM.type, 0, W.lilies.length); }
    }
    function grassLayer(L, layer, origin, sp, n, salt, wm, verts) {
      // 逐片参数：只跑一遍，不再每个顶点重复算一次草丛、弯折和颜色
      const cnt = n * n;
      if (L.cap < cnt) { L.cap = Math.ceil(cnt * 1.25); gl.bindBuffer(gl.ARRAY_BUFFER, L.buf); gl.bufferData(gl.ARRAY_BUFFER, L.cap * GB, gl.DYNAMIC_COPY); gl.bindBuffer(gl.ARRAY_BUFFER, null); }
      let u = use(PG.grassTF);
      gl.uniform2f(u.uOrigin, origin[0], origin[1]); gl.uniform1f(u.uSpacing, sp); gl.uniform1i(u.uGridN, n); gl.uniform1ui(u.uSalt, salt);
      gl.uniform1i(u.uLayer, layer); gl.uniform1f(u.uWidthMul, wm);
      gl.uniform2fv(u.uFocus, grassF.focus); gl.uniform1f(u.uInnerHalf, grassF.inner); gl.uniform2fv(u.uOuterC, grassF.oc); gl.uniform1f(u.uOuterHalf, grassF.oh);
      gl.bindVertexArray(emptyVAO);
      gl.enable(gl.RASTERIZER_DISCARD);
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, grassTFO);
      gl.bindBufferRange(gl.TRANSFORM_FEEDBACK_BUFFER, 0, L.buf, 0, cnt * GB);
      gl.beginTransformFeedback(gl.POINTS); gl.drawArrays(gl.POINTS, 0, cnt); gl.endTransformFeedback();
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null); gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
      gl.disable(gl.RASTERIZER_DISCARD);
      u = use(PG.grass); gl.uniform1i(u.uVerts, verts);
      gl.bindVertexArray(L.vao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, verts, cnt);
    }
    const grassF = { focus: [0, 0], inner: 0, oc: [0, 0], oh: 0 };
    function drawGrass() {
      const q = QUAL[qName];
      const fwd = [-Math.sin(cam.yaw), -Math.cos(cam.yaw)];
      grassF.oh = clamp(cam.dist * 1.0, 16, 30); grassF.oc = [cam.x + fwd[0] * cam.dist * 0.28, cam.z + fwd[1] * cam.dist * 0.28];
      grassF.focus = [cam.x, cam.z]; grassF.inner = q.inner;
      const wm = clamp(q.sp / 0.05, 1, 1.5);
      let sp = q.sp, n = Math.ceil((q.inner * 2) / sp) + 1;
      grassLayer(grassL[0], 0, [Math.floor((cam.x - q.inner) / sp) * sp, Math.floor((cam.z - q.inner) / sp) * sp], sp, n, 1, wm, q.verts);
      const oh = grassF.oh, oc = grassF.oc;
      sp = q.outerSp; n = Math.ceil((oh * 2) / sp) + 1;
      grassLayer(grassL[1], 1, [Math.floor((oc[0] - oh) / sp) * sp, Math.floor((oc[1] - oh) / sp) * sp], sp, n, 2, 1.8 * wm, 5);
    }
    function drawParticles() {
      let n = 0;
      const put = (x, y, z, s, r, g, b, a, rot, type, st) => { const o = n * 12; pInst[o] = x; pInst[o + 1] = y; pInst[o + 2] = z; pInst[o + 3] = s; pInst[o + 4] = r; pInst[o + 5] = g; pInst[o + 6] = b; pInst[o + 7] = a; pInst[o + 8] = rot; pInst[o + 9] = type; pInst[o + 10] = st; pInst[o + 11] = 0; n++; };
      for (const p of parts) {
        if (n >= PMAX) break;
        const rot = p.type === 8 ? Math.atan2(p.vx * F.camU[0] + p.vy * F.camU[1] + p.vz * F.camU[2], p.vx * F.camR[0] + p.vy * F.camR[1] + p.vz * F.camR[2]) - Math.PI / 2 : p.rot;
        put(p.x, p.y, p.z, p.size, p.r, p.g, p.b, p.a * Math.min(1, p.life / 0.6), rot, p.type, p.st);
      }
      for (const f of W.flies) {
        if (n >= PMAX) break;
        const sx = f.vx * F.camR[0] + f.vz * F.camR[2], sy = f.vx * F.camU[0] + f.vz * F.camU[2];
        put(f.x, f.y, f.z, 0.12, f.col[0], f.col[1], f.col[2], 1, Math.atan2(sy, sx) - Math.PI / 2, 3, 0.25 + 0.75 * Math.abs(Math.cos(f.ph)));
      }
      if (!n) return;
      gl.bindBuffer(gl.ARRAY_BUFFER, pBuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, pInst, 0, n * 12);
      const u = use(PG.particle);
      gl.uniform3fv(u.uCamR, F.camR); gl.uniform3fv(u.uCamU, F.camU);
      gl.bindVertexArray(partM.vao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
    }
    function swordElev(t) {
      // 跳劈的剑仰角：0 水平朝前，正值往上抬，过 π/2 就举到脑后
      const C = SLAM;
      if (t < C.apex) return lerp(P.slamE0, 2.2, smoothstep(0, C.apex, t));   // 蓄力后起跳时剑已经举着
      if (t < C.hang) return 2.2 + 0.45 * smoothstep(C.apex, C.hang, t);
      if (t < C.hit) { const k = (t - C.hang) / (C.hit - C.hang); return 2.65 - 3.07 * k * k; }
      return -0.42 * (1 - smoothstep(C.hold, MOVES[3].dur, t));
    }
    function bladeAt(e, r) {
      // 跳劈时剑身上离肩 r 处的世界坐标
      const A = swordAngle(), c = Math.cos(e);
      return [P.x - Math.sin(A) * 0.28 - Math.cos(A) * c * r, P.y + P.hop + P.bob + 0.64 + Math.sin(e) * r, P.z - Math.cos(A) * 0.28 + Math.sin(A) * c * r];
    }
    const chgElev = () => 2.35 * smoothstep(0, 0.22, P.chg);
    function chargeFx(dt) {
      // 蓄力：细锐光丝往剑上聚，蓄满后剑身偶有锐利星芒，脚边尘叶被吸过来
      const lv = Math.min(1, P.chg / CHG.full), e = chgElev(), gy = Math.max(W.heightAt(P.x, P.z), WL);
      P.chgAcc += dt * (18 + 44 * lv);
      while (P.chgAcc > 1) {
        P.chgAcc--;
        const b = bladeAt(e, rnd(0.6, 1.6)), d = rnd(0.32, 0.65), a1 = rnd(0, TAU), a2 = rnd(-1, 1);
        const ox = Math.cos(a1) * d, oy = a2 * d * 0.6, oz = Math.sin(a1) * d, life = rnd(0.14, 0.24), gold = P.chgFull && Math.random() < 0.5;
        emit({ x: b[0] + ox, y: b[1] + oy, z: b[2] + oz, vx: -ox / life, vy: -oy / life, vz: -oz / life, life, size: rnd(0.08, 0.14) * (1 + lv * 0.35), r: gold ? 1.75 : 1.05, g: gold ? 1.5 : 1.45, b: gold ? 0.9 : 2.0, a: 1.0, type: 8, st: 0.16, grav: 0, drag: 0 });
        if (P.chgFull && Math.random() < 0.14) {
          const g = bladeAt(e, rnd(0.85, 1.55));
          emit({ x: g[0], y: g[1], z: g[2], life: 0.14, size: rnd(0.2, 0.36), r: 1.8, g: 1.65, b: 1.2, a: 1.15, type: 9, grav: 0, drag: 0, rot: rnd(0, 0.4) });
        }
        if (Math.random() < 0.45) {
          const a = rnd(0, TAU), r = rnd(1.1, 1.9), l2 = rnd(0.35, 0.5);
          emit({ x: P.x + Math.cos(a) * r, y: gy + rnd(0.05, 0.3), z: P.z + Math.sin(a) * r, vx: -Math.cos(a) * r / l2, vy: rnd(0.4, 1.2), vz: -Math.sin(a) * r / l2, life: l2, size: rnd(0.05, 0.09), r: 0.95, g: 0.88, b: 0.7, a: 0.3 + 0.3 * lv, type: 5, grav: 0, drag: 0 });
        }
      }
      P.chgStamp -= dt;
      if (P.chgStamp < 0 && P.swim < 0.3) { P.chgStamp = 0.12; stamp(P.x, P.z, 1.1 + 0.5 * lv, 3, 0, 0, 2 + 4 * lv, 0); }
    }
    function chargeFull() {
      // 蓄满：剑尖一道锐利八角剑芒 + 细火星迸射，脚下一圈干脆的金环，“叮”一声
      const b = bladeAt(chgElev(), 1.5);
      emit({ x: b[0], y: b[1], z: b[2], life: 0.24, size: 1.35, r: 1.85, g: 1.7, b: 1.25, a: 1.35, type: 9, grav: 0, drag: 0, rot: 0 });
      emit({ x: b[0], y: b[1], z: b[2], life: 0.17, size: 0.72, r: 2.0, g: 1.9, b: 1.5, a: 1.2, type: 9, grav: 0, drag: 0, rot: Math.PI / 4 });
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * TAU + rnd(-0.18, 0.18), up = rnd(-0.45, 0.75), sp = rnd(2.2, 4.0);
        emit({ x: b[0], y: b[1], z: b[2], vx: Math.cos(a) * sp, vy: up * sp, vz: Math.sin(a) * sp, life: rnd(0.14, 0.24), size: rnd(0.12, 0.2), r: 1.9, g: 1.65, b: 1.05, a: 1.15, type: 8, st: 0.14, grav: 1.5, drag: 4 });
      }
      waves.push({ x: P.x, z: P.z, r: 0.2, t: 0, ph: 0, k: 0.42, id: -2, tint: 2, sp: 0.75, deco: true });
      FX.flash = Math.max(FX.flash, 0.04); FX.fc = [1, 0.94, 0.78]; P.sqV += 1.2;
      Sound.play('chargeFull', P.x, P.z, 1);
    }
    function slamCharge(k) {
      // 滞空蓄力：剑身越来越亮，光点往剑上聚
      P.glow = Math.max(P.slamPow, smoothstep(0, 0.8, k));
      const e = swordElev(P.slashT);
      for (let i = 0; i < 3; i++) {
        const b = bladeAt(e, rnd(0.65, 1.6)), d = rnd(0.25, 0.5), a1 = rnd(0, TAU), a2 = rnd(-1, 1);
        const ox = Math.cos(a1) * d, oy = a2 * d * 0.6, oz = Math.sin(a1) * d, life = rnd(0.18, 0.3);
        emit({ x: b[0] + ox, y: b[1] + oy, z: b[2] + oz, vx: -ox / life, vy: -oy / life, vz: -oz / life, life, size: rnd(0.04, 0.08), r: 1.5, g: 2.1, b: 2.8, a: 0.9, type: 5, grav: 0, drag: 0 });
      }
    }
    function swordRise(m, o) { return clamp((o - (m.a0 + m.a1) / 2) * m.rise, -0.22, 0.22); }
    function drawArc() {
      // 刀光：剑尖刚扫过的一段新月，出剑最快时最长，收势时缩短淡去
      if (!slashing()) return;
      const m = MOVES[P.combo], t = Math.min(P.slashT, m.dur);
      if (m.slam) { drawSlamArc(t); return; }
      if (t < m.wind) return;
      const lag = 0.075;
      const head = P.face + moveAngle(m, t), tail = P.face + moveAngle(m, Math.max(m.wind, t - lag));
      if (Math.abs(head - tail) < 0.05) return;
      const k = (t - m.wind) / (m.dur - m.wind);
      const u = use(PG.arc);
      gl.uniform4f(u.uArc, P.x, P.y + P.hop + P.bob + 0.64 + swordRise(m, head - P.face), P.z, m.rise);
      gl.uniform4f(u.uArc2, tail, head, 0.62, 1.66);
      gl.uniform1f(u.uAlpha, smoothstep(0, 0.04, k) * (1 - smoothstep(0.35, 0.75, k)) * 1.4); gl.uniform1f(u.uShape, 0); gl.uniform1f(u.uTint, 0);
      gl.bindVertexArray(arcM.vao); gl.drawElements(gl.TRIANGLES, arcM.count, arcM.type, 0);
    }
    function drawSlamArc(t) {
      // 跳劈刀光：竖直平面里的一道新月，从头顶劈到地面
      if (t < SLAM.hang || t > SLAM.hit + 0.16) return;
      const head = swordElev(Math.min(t, SLAM.hit)), tail = swordElev(Math.max(SLAM.hang, Math.min(t, SLAM.hit) - 0.06));
      if (Math.abs(head - tail) < 0.05) return;
      const A = swordAngle(), u = use(PG.arc);
      gl.uniform4f(u.uArc, P.x - Math.sin(A) * 0.28, P.y + P.hop + P.bob + 0.64, P.z - Math.cos(A) * 0.28, A);
      gl.uniform4f(u.uArc2, tail, head, 0.62, 1.66);
      gl.uniform1f(u.uAlpha, 1.5 * (1 - smoothstep(SLAM.hit, SLAM.hit + 0.16, t))); gl.uniform1f(u.uShape, 2); gl.uniform1f(u.uTint, 0);
      gl.bindVertexArray(arcM.vao); gl.drawElements(gl.TRIANGLES, arcM.count, arcM.type, 0);
    }
    function drawWaves() {
      if (!waves.length) return;
      const u = use(PG.arc); gl.uniform1f(u.uShape, 3);
      gl.bindVertexArray(arcM.vao);
      for (const w of waves) {
        gl.uniform4f(u.uArc, w.x, w.y != null ? w.y : Math.max(W.heightAt(w.x, w.z), WL) + 0.06, w.z, 0);
        if (w.t < 0) continue;
        gl.uniform1f(u.uTint, w.tint || 0);
        gl.uniform4f(u.uArc2, 0, TAU, Math.max(0.05, w.r - 0.22 * w.k), w.r + 0.03);
        gl.uniform1f(u.uAlpha, smoothstep(0, 0.04, w.t) * (1 - smoothstep(0.12, 0.62, w.t)) * 1.1 * w.k);
        gl.drawElements(gl.TRIANGLES, arcM.count, arcM.type, 0);
      }
    }
    function drawBossArcs() {
      // 心魔的刀光：暗红的新月
      if (!Boss || !bossB.arcs.length) return;
      const u = use(PG.arc); gl.uniform1f(u.uTint, 1); gl.bindVertexArray(arcM.vao);
      for (const a of bossB.arcs) {
        gl.uniform4f(u.uArc, a.x, a.y, a.z, a.w); gl.uniform4f(u.uArc2, a.tail, a.head, a.r0, a.r1);
        gl.uniform1f(u.uAlpha, a.alpha); gl.uniform1f(u.uShape, a.shape);
        gl.drawElements(gl.TRIANGLES, arcM.count, arcM.type, 0);
      }
      gl.uniform1f(u.uTint, 0);
    }
    function drawZones() {
      // 红色范围：先把底下的颜色压成红，再叠一层发光的边和往外推的进度线
      if (!Boss || !Boss.zones.length) return;
      const u = use(PG.zone); gl.bindVertexArray(zoneM.vao);
      gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-1, -2);
      for (const pass of [0, 1]) {
        if (pass === 0) gl.blendFuncSeparate(gl.DST_COLOR, gl.ZERO, gl.ZERO, gl.ONE); else gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE);
        gl.uniform1f(u.uPass, pass);
        for (const z of Boss.zones) {
          let box;
          if (z.kind === 0) box = [0, 0, z.r + 0.15, z.r + 0.15];
          else if (z.kind === 2) box = [0, z.len / 2, z.hw + 0.15, z.len / 2 + 0.3];
          else { const h = Math.min(z.half, Math.PI), y0 = Math.min(-0.15, z.r * Math.cos(h)), hx = (h >= Math.PI / 2 ? z.r : z.r * Math.sin(h)) + 0.15; box = [0, (z.r + 0.15 + y0) / 2, hx, (z.r + 0.15 - y0) / 2]; }
          gl.uniform4f(u.uZ, z.x, z.z, z.ang, 0); gl.uniform4f(u.uZB, box[0], box[1], box[2], box[3]);
          gl.uniform4f(u.uZK, z.kind, z.hw, z.kind === 2 ? z.len : z.r, z.half);
          gl.uniform4f(u.uZP, z.prog, z.alpha, z.danger ? 1 : 0, z.flash);
          gl.drawElements(gl.TRIANGLES, zoneM.count, zoneM.type, 0);
        }
      }
      gl.disable(gl.POLYGON_OFFSET_FILL);
    }
    function drawDandelions() {
      for (const d of W.dandelions) if (d.blown > 0 && T - d.t > 40) { d.blown = Math.max(0, 1 - (T - d.t - 40) / 3); dandDirty = true; }
      if (dandDirty) {
        W.dandelions.forEach((d, i) => { dandInst[i * 4] = d.x; dandInst[i * 4 + 1] = d.z; dandInst[i * 4 + 2] = d.blown; dandInst[i * 4 + 3] = d.s; });
        gl.bindBuffer(gl.ARRAY_BUFFER, dandBuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, dandInst); dandDirty = false;
      }
      gl.bindVertexArray(dandM.vao); gl.drawElementsInstanced(gl.TRIANGLES, dandM.count, dandM.type, 0, W.dandelions.length);
    }
    function blitScene() {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, SC.ms); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, SC.fbo);
      gl.blitFramebuffer(0, 0, SC.w, SC.h, 0, 0, SC.w, SC.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
    }

    let simAcc = 0;
    function render(dt) {
      bindTex(0, worldTex); bindTex(1, noiseTex); bindTex(2, null); bindTex(3, IN.a[IN.cur]); bindTex(8, IN.b[IN.cur]); bindTex(4, SIM.tex[SIM.cur]);
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE);
      // 1 阴影
      gl.bindFramebuffer(gl.FRAMEBUFFER, shadow.fbo); gl.viewport(0, 0, shadow.size, shadow.size); gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.6, 3);
      use(PG.propsD, F.lightVP); propsM.draw();
      drawModels(true);
      { const u = use(PG.partD, F.lightVP); drawPenguin(u); drawFoes(u, true); drawBoss(u); }
      use(PG.lilyD, F.lightVP); drawLilies(true);
      gl.uniform1i(use(PG.reedD, F.lightVP).uKind, 0); drawReeds();
      gl.disable(gl.POLYGON_OFFSET_FILL);
      gl.disable(gl.DEPTH_TEST);
      // 2 交互贴图（窗口跟着企鹅滚动）
      const tx = IN.world / IN.size;
      const nox = Math.round((P.x - IN.world / 2) / tx) * tx, noz = Math.round((P.z - IN.world / 2) / tx) * tx;
      const shift = [(nox - IN.ox) / IN.world, (noz - IN.oz) / IN.world];
      IN.ox = nox; IN.oz = noz;
      stArr.fill(0); sdArr.fill(0);
      stamps.forEach((s, i) => { stArr.set(s.slice(0, 4), i * 4); sdArr.set(s.slice(4, 8), i * 4); });
      let nxt = 1 - IN.cur;
      gl.bindFramebuffer(gl.FRAMEBUFFER, IN.fbo[nxt]); gl.viewport(0, 0, IN.size, IN.size);
      bindTex(3, null); bindTex(8, null);
      let u = use(PG.inter);
      bindTex(5, IN.a[IN.cur]); bindTex(6, IN.b[IN.cur]); gl.uniform1i(u.uPrevA, 5); gl.uniform1i(u.uPrevB, 6);
      gl.uniform2f(u.uShift, shift[0], shift[1]); gl.uniform1f(u.uDt, dt);
      gl.uniform4fv(u.uSt, stArr); gl.uniform4fv(u.uSd, sdArr); gl.uniform1i(u.uN, stamps.length);
      fsq(); IN.cur = nxt; stamps.length = 0; bindTex(6, null);
      // 3 水波
      if (SIM.on) {
        simAcc += dt; let steps = 0;
        let sx = 0, sz = 0;
        if (SIM.follow) {
          const tx = SIM.size / SIM.n, nox = Math.round((P.x - SIM.size / 2) / tx) * tx, noz = Math.round((P.z - SIM.size / 2) / tx) * tx;
          sx = (nox - SIM.ox) / SIM.size; sz = (noz - SIM.oz) / SIM.size; SIM.ox = nox; SIM.oz = noz;
          if (sx || sz) simAcc = Math.max(simAcc, 1 / 60);   // 窗口挪了就至少算一步，把旧波纹搬过去
        }
        bindTex(4, null);
        u = use(PG.sim); gl.uniform2f(u.uTx, 1 / SIM.n, 1 / SIM.n);
        drArr.fill(0); drops.forEach((d, i) => drArr.set(d, i * 4));
        gl.viewport(0, 0, SIM.n, SIM.n);
        while (simAcc >= 1 / 60 && steps < 3) {
          simAcc -= 1 / 60; steps++;
          nxt = 1 - SIM.cur;
          gl.bindFramebuffer(gl.FRAMEBUFFER, SIM.fbo[nxt]);
          bindTex(5, SIM.tex[SIM.cur]); gl.uniform1i(u.uPrev, 5);
          gl.uniform4fv(u.uDr, drArr); gl.uniform1i(u.uDN, steps === 1 ? drops.length : 0);
          gl.uniform2f(u.uShift, steps === 1 ? sx : 0, steps === 1 ? sz : 0);
          fsq(); SIM.cur = nxt;
        }
        if (steps) drops.length = 0;
        if (simAcc > 0.1) simAcc = 0;
      } else drops.length = 0;
      bindTex(2, shadow.tex); bindTex(3, IN.a[IN.cur]); bindTex(8, IN.b[IN.cur]); bindTex(4, SIM.tex[SIM.cur]); bindTex(5, null);
      // 4 场景
      gl.enable(gl.DEPTH_TEST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, SC.ms); gl.viewport(0, 0, SC.w, SC.h);
      gl.clearColor(F.fogCol[0], F.fogCol[1], F.fogCol[2], 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      use(PG.terrain); terrainM.draw();
      drawGrass();
      { const u = use(PG.reed); gl.uniform1i(u.uKind, 0); drawReeds(); gl.uniform1i(u.uKind, 1); gl.bindVertexArray(foxM.vao); gl.drawElementsInstanced(gl.TRIANGLES, foxM.count, foxM.type, 0, foxN); }
      { const u = use(PG.flower); gl.uniform1f(u.uPuff, 0); gl.bindVertexArray(flowerM.vao); gl.drawElementsInstanced(gl.TRIANGLES, flowerM.count, flowerM.type, 0, W.flowers.length); gl.uniform1f(u.uPuff, 1); drawDandelions(); }
      u = use(PG.props); gl.uniform4f(u.uPScr, cam.px, cam.fy, cam.pd, 1); gl.uniform2f(u.uRes, SC.w, SC.h); propsM.draw();
      drawModels(false);
      gl.bindBuffer(gl.ARRAY_BUFFER, koiBuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, koiInst);
      use(PG.koi); gl.bindVertexArray(koiM.vao); gl.drawElementsInstanced(gl.TRIANGLES, koiM.count, koiM.type, 0, W.koi.length);
      { const u = use(PG.part); drawPenguin(u); drawFoes(u, false); drawBoss(u); }
      blitScene();
      // 5 水面（采样上一步的场景做折射）
      gl.bindFramebuffer(gl.FRAMEBUFFER, SC.ms);
      gl.depthMask(false);
      u = use(PG.water); bindTex(5, SC.tex); gl.uniform1i(u.uScene, 5); gl.uniform2f(u.uRes, SC.w, SC.h); gl.uniform1f(u.uSwim, P.swim);
      gl.bindVertexArray(waterM.vao); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      bindTex(5, null);
      gl.depthMask(true);
      use(PG.lily); drawLilies(false);
      // 6 粒子与剑气
      gl.enable(gl.BLEND); gl.depthMask(false);
      drawZones();
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
      drawParticles();
      gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE);
      drawArc(); drawBossArcs(); drawWaves();
      gl.disable(gl.BLEND); gl.depthMask(true);
      blitScene();
      // 7 移轴后期：半分辨率散景 + 辉光 + 合成
      gl.disable(gl.DEPTH_TEST);
      const [hd, hb, b1, b2] = SC.half;
      gl.viewport(0, 0, SC.hw, SC.hh);
      gl.bindFramebuffer(gl.FRAMEBUFFER, hd.f); u = use(PG.down); bindTex(5, SC.tex); gl.uniform1i(u.uSrc, 5); gl.uniform2f(u.uTx, 1 / SC.w, 1 / SC.h); fsq();
      const nf = cam.near || 0, focus = [Math.min((cam.ffy == null ? cam.fy : cam.ffy) + nf * 0.12, 0.8), S.band + nf * 0.16 + (cam.bandX || 0), 0.3, S.blur * (SC.hh / 540) * 12];
      gl.bindFramebuffer(gl.FRAMEBUFFER, hb.f); u = use(PG.bokeh); bindTex(5, hd.t); gl.uniform1i(u.uSrc, 5); gl.uniform2f(u.uTx, 1 / SC.hw, 1 / SC.hh); gl.uniform4fv(u.uFocus, focus); fsq();
      gl.bindFramebuffer(gl.FRAMEBUFFER, b1.f); u = use(PG.blur); bindTex(5, hd.t); gl.uniform1i(u.uSrc, 5); gl.uniform2f(u.uDir, 1.6 / SC.hw, 0); gl.uniform1f(u.uThresh, 1.0); fsq();
      gl.bindFramebuffer(gl.FRAMEBUFFER, b2.f); bindTex(5, b1.t); gl.uniform2f(u.uDir, 0, 1.6 / SC.hh); gl.uniform1f(u.uThresh, 0); fsq();
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, SC.w, SC.h);
      u = use(PG.comp);
      bindTex(5, SC.tex); bindTex(6, hb.t); bindTex(7, b2.t);
      gl.uniform1i(u.uScene, 5); gl.uniform1i(u.uBlur, 6); gl.uniform1i(u.uBloom, 7);
      gl.uniform4fv(u.uFocus, focus); gl.uniform4f(u.uGrade, S.sat, W.marsh ? 0.78 : 0.84, 0.8, 0.012);
      gl.uniform4f(u.uFx, FX.flash, FX.ab, FX.hurt, FX.desat); gl.uniform3fv(u.uFlashC, FX.fc);
      fsq();
      bindTex(5, null); bindTex(6, null); bindTex(7, null);
    }

    // ---------- 输入 ----------
    const ui = { toastT: 0 };
    function toast(msg, sec = 2.6) { const t = $('toast'); t.textContent = msg; t.classList.add('on'); ui.toastT = sec; }
    // 头顶飘字：完美格挡、格挡、破防、危
    function pop(text, x, y, z, cls) {
      const h = M4.xform(F.vp, x, y, z); if (h[3] <= 0) return;
      const el = document.createElement('div'); el.className = 'pop ' + (cls || ''); el.textContent = text;
      el.style.left = ((h[0] / h[3]) * 0.5 + 0.5) * 100 + '%'; el.style.top = (0.5 - (h[1] / h[3]) * 0.5) * 100 + '%';
      $('pops').appendChild(el); setTimeout(() => el.remove(), 1300);
    }
    function banner(title, sub, sec) { const b = $('banner'); b.querySelector('b').textContent = title; b.querySelector('span').textContent = sub || ''; b.classList.add('on'); ui.bannerT = sec; }
    const hud = {
      b: $('bossHud'), bHp: $('bHp'), bLag: $('bLag'), bPost: $('bPost'),
      bHealth: $('bHealth'), bStance: $('bStance'), bState: $('bState'),
      p: $('pHud'), pHp: $('pHp'), pLag: $('pLag'), pHealth: $('pHealth'), route: $('routeHint'),
      beat: $('beatHud'), bStyle: $('beatStyle'), bCore: $('beatCore'), bL: $('beatL'), bR: $('beatR'), bCombo: $('beatCombo'),
      bOn: false, pOn: false, bl: 1, pl: 1, bv: '', pv: '', bs: '', bc: -1,
    };
    if (hud.bStyle) {
      hud.bStyle.addEventListener('click', (e) => {
        e.stopPropagation();
        if (Boss && Boss.engaged()) { toast('心魔战中锁定摇滚鼓点！', 1.8); return; }
        const next = Sound.style === 'funk' ? 'reggae' : 'funk';
        Sound.setStyle(next);
        toast(next === 'funk' ? '切换律动：Funk 108 BPM' : '切换律动：Reggae 72 BPM', 2);
      });
    }
    function updateHud(dt) {
      if (ui.bannerT > 0) { ui.bannerT -= dt; if (ui.bannerT <= 0) $('banner').classList.remove('on'); }
      const bOn = !!Boss && Boss.showBar();
      const routeHidden = bossB?.state !== 'sleep';
      if (hud.route.hidden !== routeHidden) hud.route.hidden = routeHidden;
      if (bOn !== hud.bOn) {
        hud.bOn = bOn;
        hud.b.classList.toggle('on', bOn);
        hud.b.setAttribute('aria-hidden', String(!bOn));
        document.body.classList.toggle('boss', bOn);
        hud.bl = bOn ? bossB.hp / bossB.max : 1;
      }
      if (bOn) {
        const f = clamp(bossB.hp / bossB.max, 0, 1), po = clamp(bossB.post / 100, 0, 1);
        hud.bl = hud.bl > f ? Math.max(f, hud.bl - dt * 0.45) : f;
        const v = f.toFixed(3) + hud.bl.toFixed(3) + po.toFixed(3) + bossB.state + bossB.p2;
        if (v !== hud.bv) {
          hud.bv = v; hud.bHp.style.transform = 'scaleX(' + f + ')'; hud.bLag.style.transform = 'scaleX(' + hud.bl + ')'; hud.bPost.style.transform = 'scaleX(' + po + ')';
          hud.b.classList.toggle('hot', po > 0.75 || bossB.state === 'broken');
          hud.b.classList.toggle('rage', !!bossB.p2);
          hud.bHealth.setAttribute('aria-valuenow', String(Math.round(f * 100)));
          hud.bStance.setAttribute('aria-valuenow', String(Math.round(po * 100)));
          const state = bossB.state === 'broken' ? '破防' : bossB.p2 ? '狂暴' : '';
          hud.bState.textContent = state;
          hud.bState.hidden = !state;
        }
      }
      const pOn = bOn || P.hp < 99.5 || P.dead;
      if (pOn !== hud.pOn) {
        hud.pOn = pOn;
        hud.p.classList.toggle('on', pOn);
        hud.p.setAttribute('aria-hidden', String(!pOn));
      }
      if (pOn) {
        const f = clamp(P.hp / 100, 0, 1);
        hud.pl = hud.pl > f ? Math.max(f, hud.pl - dt * 0.5) : f;
        const v = f.toFixed(3) + hud.pl.toFixed(3);
        if (v !== hud.pv) {
          hud.pv = v;
          hud.pHp.style.transform = 'scaleX(' + f + ')';
          hud.pLag.style.transform = 'scaleX(' + hud.pl + ')';
          hud.p.classList.toggle('low', f < 0.3);
          hud.pHealth.setAttribute('aria-valuenow', String(Math.round(f * 100)));
        }
      }
      if (hud.beat) {
        const bt = Sound.beat();
        const prog = 1 - bt.phase; // 1 -> 0 向中间收拢
        const off = (prog * 44).toFixed(1);
        const op = (0.2 + 0.8 * (1 - prog)).toFixed(2);
        hud.bL.style.transform = 'translateX(' + (46 - prog * 44).toFixed(1) + 'px)';
        hud.bR.style.transform = 'translateX(' + (46 + prog * 44).toFixed(1) + 'px)';
        hud.bL.style.opacity = hud.bR.style.opacity = op;
        const sc = (1 + bt.pulse * 0.42 + (P.beatFxT > 0 ? 0.25 : 0)).toFixed(2);
        hud.bCore.style.transform = 'rotate(45deg) scale(' + sc + ')';
        hud.beat.classList.toggle('hit', P.beatFxT > 0);
        if (bt.label !== hud.bs) { hud.bs = bt.label; hud.bStyle.textContent = bt.label; }
        if (P.beatCombo !== hud.bc) {
          hud.bc = P.beatCombo;
          hud.bCombo.hidden = P.beatCombo < 2;
          if (P.beatCombo >= 2) hud.bCombo.textContent = '合拍 ×' + P.beatCombo;
        }
      }
    }
    addEventListener('keydown', (e) => {
      if (e.defaultPrevented || !panel.hidden || e.target?.matches?.('input')) return;
      if (e.code === 'Space' && e.target?.matches?.('button, summary')) return;
      if (!keys[e.code]) {
        if (e.code === 'Space') act.slide = true;
        if (e.code === 'KeyM') { Sound.setOn(!Sound.on); toast(Sound.on ? '声音开了' : '静音了'); }
      }
      keys[e.code] = true;
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
    });
    addEventListener('keyup', (e) => { keys[e.code] = false; });
    function clearHeldInputs() {
      for (const k in keys) keys[k] = false;
      ms.guard = ms.atk = joy.guard = joy.atk = false;
    }
    addEventListener('blur', clearHeldInputs);
    addEventListener('mouseup', (e) => { if (e.button === 2) ms.guard = false; if (e.button === 0) ms.atk = false; });
    canvas.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });   // 中键不触发浏览器的自动滚动
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('wheel', (e) => { e.preventDefault(); cam.distT = clamp(cam.distT * (1 + e.deltaY * 0.0012), 10, 34); }, { passive: false });
    // 手机竖拿时整页自动横屏渲染；触点从屏幕坐标换回游戏坐标
    const app = $('app');
    let ROT = false;
    function orient() {
      const touch = coarse || document.body.classList.contains('touch');
      ROT = touch && innerHeight > innerWidth * 1.05;
      app.style.setProperty('--vw', innerWidth + 'px'); app.style.setProperty('--vh', innerHeight + 'px');
      document.body.classList.toggle('rot', ROT);
      if (touch && screen.orientation && screen.orientation.lock) screen.orientation.lock('landscape').catch(() => {});
    }
    if (coarse) document.body.classList.add('touch');
    addEventListener('touchstart', () => { document.body.classList.add('touch'); orient(); }, { once: true, passive: true });
    addEventListener('resize', orient); addEventListener('orientationchange', () => setTimeout(orient, 150));
    orient();
    const loc = (x, y) => (ROT ? [y, innerWidth - x] : [x, y]);
    const drag = { id: null, x: 0, y: 0, moved: 0, pinch: null };
    const pts = new Map();
    canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse') {
        // 鼠标：左键点按出剑、按住蓄力、松手跳劈；右键按住格挡；中键点水面起涟漪。镜头角度固定，不让转
        ms.guard = (e.buttons & 2) !== 0;
        if (e.button === 0) { act.slash = true; ms.atk = true; return; }
        if (e.button !== 1) return;
      }
      const q = loc(e.clientX, e.clientY);
      pts.set(e.pointerId, q);
      if (pts.size === 2) { const [a, b] = [...pts.values()]; drag.pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), dist: cam.distT }; }
      if (drag.id === null) { drag.id = e.pointerId; drag.x = q[0]; drag.y = q[1]; drag.moved = 0; canvas.setPointerCapture(e.pointerId); }
    });
    canvas.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'mouse') {
        ms.guard = (e.buttons & 2) !== 0;
        // 已经按着别的键时再按或松左键，浏览器只发 pointermove
        if (e.button === 0) { const on = (e.buttons & 1) !== 0; if (on && !ms.atk) act.slash = true; ms.atk = on; }
      }
      if (!pts.has(e.pointerId)) return;
      const q = loc(e.clientX, e.clientY);
      pts.set(e.pointerId, q);
      if (drag.pinch && pts.size === 2) { const [a, b] = [...pts.values()]; const d = Math.hypot(a[0] - b[0], a[1] - b[1]); cam.distT = clamp(drag.pinch.dist * (drag.pinch.d / d), 10, 34); drag.moved = 99; return; }
      if (e.pointerId !== drag.id) return;
      const dx = q[0] - drag.x; drag.moved += Math.abs(dx) + Math.abs(q[1] - drag.y);
      drag.x = q[0]; drag.y = q[1];
    });
    const endPtr = (e) => {
      if (e.pointerType === 'mouse') { ms.guard = (e.buttons & 2) !== 0; if (e.button === 0) ms.atk = false; if (e.button === 0 || e.button === 2) return; }
      pts.delete(e.pointerId);
      if (pts.size < 2) drag.pinch = null;
      if (e.pointerId !== drag.id) return;
      drag.id = null;
      if (drag.moved <= 6 && e.type === 'pointerup') clickAt(...loc(e.clientX, e.clientY));
    };
    canvas.addEventListener('pointerup', endPtr); canvas.addEventListener('pointercancel', endPtr);
    function clickAt(cx, cy) {
      const nx = (cx / canvas.clientWidth) * 2 - 1, ny = 1 - (cy / canvas.clientHeight) * 2;
      const a = M4.xform(F.inv, nx, ny, -1), b = M4.xform(F.inv, nx, ny, 1);
      const p0 = [a[0] / a[3], a[1] / a[3], a[2] / a[3]], p1 = [b[0] / b[3], b[1] / b[3], b[2] / b[3]];
      if (Math.abs(p1[1] - p0[1]) < 1e-6) return;
      const t = (WL - p0[1]) / (p1[1] - p0[1]);
      const x = lerp(p0[0], p1[0], t), z = lerp(p0[2], p1[2], t);
      if (W.heightAt(x, z) < WL - 0.03) { drop(x, z, 0.22, -0.2); splash(x, z, 10, 0.7); Sound.play('plop', x, z, 1); for (const k of W.koi) if (Math.hypot(k.x - x, k.z - z) < 2.5) k.flee = 1.2; }
      else { P.look = clamp(wrapAngle(Math.atan2(x - P.x, z - P.z) - P.face), -0.8, 0.8); P.lookT = 2.5; }
    }
    // 触屏摇杆与按钮
    const stick = $('stick'), knob = $('knob');
    let stickId = null, sc = [0, 0];
    stick.addEventListener('pointerdown', (e) => { stickId = e.pointerId; stick.setPointerCapture(e.pointerId); const r = stick.getBoundingClientRect(); sc = loc(r.left + r.width / 2, r.top + r.height / 2); moveStick(e); });
    const moveStick = (e) => {
      if (e.pointerId !== stickId) return;
      const q = loc(e.clientX, e.clientY);
      let dx = q[0] - sc[0], dy = q[1] - sc[1]; const l = Math.hypot(dx, dy), m = (stick.clientWidth - knob.offsetWidth) / 2;
      if (l > m) { dx *= m / l; dy *= m / l; }
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
      joy.x = dx / m; joy.y = -dy / m;
    };
    stick.addEventListener('pointermove', moveStick);
    const endStick = (e) => { if (e.pointerId !== stickId) return; stickId = null; joy.x = joy.y = 0; knob.style.transform = ''; };
    stick.addEventListener('pointerup', endStick);
    stick.addEventListener('pointercancel', endStick);
    stick.addEventListener('lostpointercapture', endStick);
    // 触屏「剑」：点按出剑，按住蓄力，松手跳劈
    const bS = $('bSlash'), sUp = () => { joy.atk = false; };
    bS.addEventListener('pointerdown', (e) => { e.preventDefault(); act.slash = true; joy.atk = true; try { bS.setPointerCapture(e.pointerId); } catch (er) { /* 没有捕获也能用 */ } });
    bS.addEventListener('pointerup', sUp); bS.addEventListener('pointercancel', sUp); bS.addEventListener('lostpointercapture', sUp);
    $('bSlide').addEventListener('pointerdown', (e) => { e.preventDefault(); act.slide = true; });
    const bG = $('bGuard'), gUp = () => { joy.guard = false; };
    bG.addEventListener('pointerdown', (e) => { e.preventDefault(); joy.guard = true; try { bG.setPointerCapture(e.pointerId); } catch (er) { /* 没有捕获也能用 */ } });
    bG.addEventListener('pointerup', gUp); bG.addEventListener('pointercancel', gUp); bG.addEventListener('lostpointercapture', gUp);

    // ---------- 设置面板 ----------
    const save = () => store.set('pxs', JSON.stringify({ blur: S.blur, band: S.band, sat: S.sat, time: S.time, mtime: S.mtime, wind: S.wind, vol: S.vol, music: S.music }));
    const panel = $('panel'), gear = $('gear');
    const closePanel = $('closePanel'), backdrop = $('settingsBackdrop');
    function showSettings(open, restoreFocus = gear) {
      if (open) {
        clearHeldInputs();
        endStick({ pointerId: stickId });
        act.slash = act.slide = false;
      }
      document.body.classList.toggle('settings-open', open);
      panel.hidden = backdrop.hidden = !open;
      gear.setAttribute('aria-expanded', String(open));
      (open ? closePanel : restoreFocus)?.focus({ preventScroll: true });
    }
    gear.addEventListener('click', () => showSettings(true));
    closePanel.addEventListener('click', (e) => showSettings(false, e.detail ? canvas : gear));
    backdrop.addEventListener('click', () => showSettings(false, canvas));
    addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || panel.hidden) return;
      e.preventDefault();
      showSettings(false);
    });

    // 时辰滑块：池塘里是一整天，芦苇荡里只管夕阳高低
    const SLIDERS = [['sBlur', 'blur'], ['sBand', 'band'], ['sSat', 'sat'], ['sTime', W.marsh ? 'mtime' : 'time'], ['sWind', 'wind'], ['sVol', 'vol']];
    for (const [id, key] of SLIDERS) {
      const el = $(id); el.value = S[key];
      el.addEventListener('input', () => { S[key] = parseFloat(el.value); if (key === 'vol') Sound.setVol(S.vol); save(); });
    }
    Sound.setVol(S.vol); Sound.setMusic(S.music); $('sMusic').checked = S.music;
    $('sMusic').addEventListener('change', (e) => { S.music = e.target.checked; Sound.setMusic(S.music); save(); });
    // 换地图：记下来，整页重载
    const mBtns = [...document.querySelectorAll('[data-map]')];
    mBtns.forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.map === MAP));
      b.addEventListener('click', () => { if (b.dataset.map === MAP) return; location.hash = b.dataset.map; location.reload(); });
    });
    const qBtns = [...document.querySelectorAll('[data-q]')];
    const markQ = () => qBtns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.q === qName)));
    qBtns.forEach((b) => b.addEventListener('click', () => { qName = b.dataset.q; store.set('pxq', qName); markQ(); }));
    markQ();
    $('reset').addEventListener('click', () => {
      Object.assign(S, DEFAULT_SETTINGS);
      for (const [id, key] of SLIDERS) $(id).value = S[key];
      Sound.setVol(S.vol); save();
    });

    // ---------- 主循环 ----------
    let last = performance.now(), fpsT = 0, fpsN = 0, frames = 0, timeScale = 1;
    resize(); updateEnv(0); updateCamera(0);
    $('load').classList.add('gone');
    if (coarse && !W.marsh) toast('任务：击杀 ' + QUEST_KILLS + ' 只怪物前往 Boss 关', 4.5);
    window.__px = { P, cam, S, W, foes, act, keys, ms, joy, FX, Boss, setQ: (q) => { qName = q; }, frames: () => frames, slow: (k) => { timeScale = k; } };
    function frame(now) {
      const raw = Math.max(0.001, (now - last) / 1000); let dt = Math.min(0.05, raw) * timeScale; last = now;
      if (hitStop > 0) { hitStop -= dt; dt *= 0.08; }
      // 慢动作：开头最慢，最后一段缓缓回到正常速度
      const rd = Math.min(0.05, raw);
      if (FX.slowT > 0) { FX.slowT -= rd; dt *= lerp(1, FX.slowK, smoothstep(0, 0.4, FX.slowT / FX.slowD)); }
      FX.flash = Math.max(0, FX.flash - rd * 3.2); FX.ab = Math.max(0, FX.ab - rd * 3.5); FX.hurt = Math.max(0, FX.hurt - rd * 1.8); FX.punch = Math.max(0, FX.punch - rd * 3.5);
      FX.desat = damp(FX.desat, P.dead ? 0.85 : 0, 2.5, rd);
      T += dt; frames++;
      resize();
      updatePlayer(dt);
      updateCamera(dt);
      updateEnv(dt);
      updateEntities(dt); updateWaves(dt); updateFoes(dt); if (Boss) Boss.update(dt); updateSound(dt); updateHud(rd);
      render(dt);
      act.slash = act.slide = false;
      if (ui.toastT > 0) { ui.toastT -= dt; if (ui.toastT <= 0) $('toast').classList.remove('on'); }
      fpsT += raw; fpsN++;
      if (fpsT > 0.5) { $('fps').textContent = Math.round(fpsN / fpsT) + ' 帧/秒 · ' + SC.w + '×' + SC.h; fpsT = 0; fpsN = 0; }
      requestAnimationFrame(frame);
    }
    finishModelSetup(addModel);
    requestAnimationFrame(frame);
  }
})();
