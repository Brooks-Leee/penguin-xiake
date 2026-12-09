'use strict';
/* 火箭飞鼠：主循环——加载、渲染管线、镜头、输入、玩法状态机、界面与声音 */
(() => {
  const $ = (id) => document.getElementById(id);
  const app = $('app'), canvas = $('c');
  const setLoad = (t, p) => { $('loadText').textContent = t; if (p != null) $('loadBar').style.width = Math.round(p * 100) + '%'; };
  const fail = (msg) => { const l = $('load'); l.classList.add('err'); setLoad(msg); };
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' });
  if (!gl) { fail('这个浏览器不支持 WebGL2，换新版 Chrome、Edge 或 Safari 试试'); return; }
  GLU.gl = gl;
  const HDR = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
  gl.getExtension('OES_texture_float_linear');
  const DEFS = HDR ? '' : '#define LDR\n';
  const mk = (vs, fs, name) => GLU.program(SHF.head + DEFS + vs, SHF.head + DEFS + fs, name);

  const params = new URLSearchParams(location.search);
  const store = { get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* 无存储也能玩 */ } } };
  const coarse = matchMedia('(pointer: coarse)').matches || /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  const QUAL = {
    high: { nearRes: 2048, farRes: 512, bakeRes: 1024, grid: 16, r0: 210, dpr: 2, maxPx: 3.7e6, msaa: 4, trees: 1, treeFar: 1400, cloudSteps: 10, label: '高' },
    mid: { nearRes: 2048, farRes: 512, bakeRes: 1024, grid: 16, r0: 160, dpr: 1.5, maxPx: 2.1e6, msaa: 4, trees: 0.8, treeFar: 1100, cloudSteps: 8, label: '中' },
    low: { nearRes: 1024, farRes: 256, bakeRes: 512, grid: 8, r0: 150, dpr: 1, maxPx: 1.0e6, msaa: 0, trees: 0.55, treeFar: 800, cloudSteps: 6, label: '低' },
  };
  let qName = params.get('q') || store.get('rsq') || (coarse ? 'mid' : 'high');
  if (!QUAL[qName]) qName = 'mid';
  const Q = { ...QUAL[qName] };
  if (params.get('gen')) { Q.nearRes = +params.get('gen'); Q.farRes = Math.max(128, Q.nearRes / 4); Q.bakeRes = Q.nearRes / 2; }

  const nextFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
  requestAnimationFrame(() => setTimeout(() => start().catch((e) => { console.error(e); fail('出错了：' + e.message); }), 30));

  async function start() {
    // ---------- 航线与地形 ----------
    setLoad('勘测航线…', 0.05); await nextFrame();
    const C = Course.build();
    const T = Terrain.create(gl, C, Q, mk);
    const total = T.steps.length + 3;
    const tlog = (label, t) => { if (params.has('debug')) console.log('[time]', label, (performance.now() - t).toFixed(0) + 'ms'); };
    for (let i = 0; i < T.steps.length; i++) { setLoad(T.steps[i][0] + '…', (i + 1) / total); await nextFrame(); const t1 = performance.now(); T.steps[i][1](); gl.finish(); tlog(T.steps[i][0], t1); }
    window.RS = { C, T, gl };   // 调试入口

    // ---------- 布置光圈、金币、树林 ----------
    setLoad('种树、摆金币…', (T.steps.length + 1) / total); await nextFrame();
    let t2 = performance.now();
    const W = Play.setup(C, T, { treeDensity: Q.trees });
    W.par = 110;
    window.RS.W = W;
    tlog('布置', t2);

    // ---------- 公用纹理 ----------
    const noiseTex = GLU.tex(256, 256, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, makeNoiseData(256), { wrap: gl.REPEAT, mip: true });
    const detTex = GLU.tex(256, 256, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, detailNormals(), { wrap: gl.REPEAT, mip: true });
    const dummyShadow = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, dummyShadow);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, 1, 1, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, new Uint32Array([0xffffffff]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    // ---------- 天空与太阳 ----------
    const SUN = { elev: +(params.get('sun') || store.get('rssun') || 22), azim: -62, haze: 2.2 };
    let sky = null, skyTex = null;
    function updateSky() {
      sky = Sky.compute({ elev: SUN.elev, azim: SUN.azim, haze: SUN.haze, alt: 1800 });
      if (!skyTex) skyTex = GLU.tex(sky.W, sky.H, gl.RGBA16F, gl.RGBA, gl.FLOAT, sky.lut, { filter: gl.LINEAR });
      else { gl.bindTexture(gl.TEXTURE_2D, skyTex); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, sky.W, sky.H, gl.RGBA, gl.FLOAT, sky.lut); }
      sky.shU = Sky.shUniform(sky.sh);
      sky.irrUp = Sky.irradiance(sky, [0, 1, 0]);
      T.bake(sky.sun);
      window.RS.sky = sky;
    }
    setLoad('算天光…', (T.steps.length + 2) / total); await nextFrame();
    t2 = performance.now(); updateSky(); gl.finish(); tlog('天光+烘焙', t2);

    // ---------- 着色器 ----------
    const SC = SHF.noise + SHF.scene + SHF.height, SO = SC + SHF.bakeAt;
    const P = {
      terrain: mk(SC + SHF.terrainVS, SC + SHF.terrainFS, 'terrain'),
      sky: mk(SHF.fsVS, SHF.noise + SHF.scene + SHF.skyFS, 'sky'),
      down: mk(SHF.fsVS, SHF.downFS, 'down'),
      up: mk(SHF.fsVS, SHF.upFS, 'up'),
      comp: mk(SHF.fsVS, SHF.compFS, 'comp'),
      lum: mk(SHF.fsVS, SHF.lumFS, 'lum'),
      obj: mk(SO + SHF.objVS, SO + SHF.objFS, 'obj'),
      ring: mk(SO + SHF.ringVS, SO + SHF.ringFS, 'ring'),
      disc: mk(SO + SHF.discVS, SO + SHF.discFS, 'disc'),
      gem: mk(SO + SHF.gemVS, SO + SHF.gemFS, 'gem'),
      coin: mk(SO + SHF.coinVS, SO + SHF.coinFS, 'coin'),
      tree: mk(SO + SHF.treeVS, SO + SHF.treeFS, 'tree'),
      cloud: mk(SO + SHF.cloudVS, SO + SHF.cloudFS.replace('const int NS=10;', 'const int NS=' + Q.cloudSteps + ';'), 'cloud'),
      water: mk(SO + SHF.waterVS, SO + SHF.waterFS, 'water'),
    };
    // 自动曝光：两张 1×1 来回倒
    const adapt = [0, 1].map(() => {
      const t = HDR ? GLU.tex(1, 1, gl.RGBA16F, gl.RGBA, gl.FLOAT, new Float32Array([0, 0, 0, 1]), { filter: gl.NEAREST })
        : GLU.tex(1, 1, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([128, 0, 0, 255]), { filter: gl.NEAREST });
      return { t, f: GLU.fbo(t).f };
    });
    let adaptCur = 0, adaptFirst = true;
    window.RS.snapExposure = () => { adaptFirst = true; };
    window.RS.readExposure = () => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, adapt[adaptCur].f);
      let v;
      if (HDR) { const px = new Float32Array(4); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, px); v = Math.pow(2, px[0]); }
      else { const px = new Uint8Array(4); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); v = Math.pow(2, px[0] / 255 * 32 - 16); }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); return v;
    };
    const emptyVAO = gl.createVertexArray();

    // ---------- 网格 ----------
    const flyMesh = (() => {
      const m = Flyer.mesh(), b = gl.createBuffer(), v = gl.createVertexArray();
      gl.bindVertexArray(v); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, m.data, gl.STATIC_DRAW);
      const st = m.stride * 4;
      [[0, 0], [1, 3], [2, 6], [3, 9]].forEach(([l, o]) => { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, 3, gl.FLOAT, false, st, o * 4); });
      gl.bindVertexArray(null);
      return { vao: v, count: m.count };
    })();
    const canM = (() => {
      const m = Meshes.canopy(), b = gl.createBuffer(), v = gl.createVertexArray();
      gl.bindVertexArray(v); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, m.data, gl.STATIC_DRAW);
      [[0, 0], [1, 3], [2, 6], [3, 9]].forEach(([l, o]) => { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, 3, gl.FLOAT, false, 48, o * 4); });
      gl.bindVertexArray(null);
      return { vao: v, tris: m.tris, lines: m.lines, H: m.H };
    })();
    // 实例化网格：基础几何 + 若干个 vec4 实例属性
    function instMesh(attrs, idx, count, nInst, maxInst) {
      const v = gl.createVertexArray(); gl.bindVertexArray(v);
      for (const a of attrs) { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, a.data, gl.STATIC_DRAW); gl.enableVertexAttribArray(a.loc); gl.vertexAttribPointer(a.loc, a.size, gl.FLOAT, false, 0, 0); }
      const ib = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, ib); gl.bufferData(gl.ARRAY_BUFFER, maxInst * nInst * 16, gl.DYNAMIC_DRAW);
      const loc0 = attrs.length;
      for (let i = 0; i < nInst; i++) { gl.enableVertexAttribArray(loc0 + i); gl.vertexAttribPointer(loc0 + i, 4, gl.FLOAT, false, nInst * 16, i * 16); gl.vertexAttribDivisor(loc0 + i, 1); }
      if (idx) { const eb = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, eb); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW); }
      gl.bindVertexArray(null);
      return {
        vao: v, ib, data: new Float32Array(maxInst * nInst * 4), n: 0, nInst, max: maxInst, idx: !!idx, count: idx ? idx.length : count,
        draw() {
          if (!this.n) return;
          gl.bindBuffer(gl.ARRAY_BUFFER, this.ib); gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.data, 0, this.n * this.nInst * 4);
          gl.bindVertexArray(this.vao);
          if (this.idx) gl.drawElementsInstanced(gl.TRIANGLES, this.count, gl.UNSIGNED_SHORT, 0, this.n); else gl.drawArraysInstanced(gl.TRIANGLES, 0, this.count, this.n);
        },
      };
    }
    const tg = Meshes.uvGrid(72, 10), dg = Meshes.discUV(64, 6);
    const ringM = instMesh([{ loc: 0, size: 2, data: tg.uv }], tg.idx, 0, 3, 64);
    const discM = instMesh([{ loc: 0, size: 2, data: dg.uv }], dg.idx, 0, 3, 64);
    const gemG = Meshes.gem(), gemM = instMesh([{ loc: 0, size: 3, data: gemG.pos }, { loc: 1, size: 3, data: gemG.nor }], null, gemG.count, 2, 16);
    const coinG = Meshes.coin(), coinM = instMesh([{ loc: 0, size: 3, data: coinG.pos }, { loc: 1, size: 3, data: coinG.nor }], null, coinG.count, 2, 800);
    const MAXT = 26000;
    const treeMs = [Meshes.conifer(0), Meshes.conifer(1), Meshes.broadleaf(0), Meshes.broadleaf(1)].map((g) =>
      instMesh([{ loc: 0, size: 3, data: g.pos }, { loc: 1, size: 3, data: g.nor }, { loc: 2, size: 1, data: g.ext }], null, g.count, 2, MAXT));
    const planeM = (() => {
      const d = Meshes.disc(64), v = gl.createVertexArray(); gl.bindVertexArray(v);
      const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, d.xz, gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      const e = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, e); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, d.idx, gl.STATIC_DRAW);
      gl.bindVertexArray(null);
      return { vao: v, count: d.idx.length };
    })();
    const CLOUD_TOP = 1420, CLOUD_THICK = 420;
    const cloudPlane = (() => {
      const S = 70000, xz = new Float32Array([-S, -S, S, -S, S, S, -S, S]), idx = new Uint16Array([0, 2, 1, 0, 3, 2]);
      const v = gl.createVertexArray(); gl.bindVertexArray(v);
      const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, xz, gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      const e = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, e); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
      gl.bindVertexArray(null);
      return { vao: v, count: 6 };
    })();
    // 树按 32 米格子分桶，每桶预先打包好实例数据
    const treeBuckets = (() => {
      const tr = W.trees, out = [];
      for (const [key, list] of tr.buckets) {
        const i = key % tr.gw, j = Math.floor(key / tr.gw);
        const cx = tr.gx0 + (i + 0.5) * tr.G, cz = tr.gz0 + (j + 0.5) * tr.G;
        const k0 = [], k1 = []; let y = 0;
        for (const k of list) {
          const d = tr.data, o = k * 6;
          (d[o + 4] > 0.5 ? k1 : k0).push(d[o], d[o + 1], d[o + 2], d[o + 3], d[o + 4], d[o + 5], 0, 0);
          y += d[o + 1] + d[o + 3] * 0.5;
        }
        out.push({ cx, cz, cy: y / list.length, a: new Float32Array(k0), b: new Float32Array(k1) });
      }
      return out;
    })();

    const fx = FX.create(gl, mk);
    const RING_COL = { ring: srgb('#6fe3ff'), boost: srgb('#ff7a2f'), lift: srgb('#6dffb0'), item: srgb('#c58bff'), finish: srgb('#ffd25e') };
    const RING_T = { ring: 0, boost: 1, lift: 2, item: 3, finish: 4 };
    const ringColU = new Float32Array([...RING_COL.ring, ...RING_COL.boost, ...RING_COL.lift, ...RING_COL.item, ...RING_COL.finish]);
    const ITEM_COL = { magnet: srgb('#ff5a6e'), double: srgb('#ffd25e'), shield: srgb('#6fe3ff'), rocket: srgb('#ff7a2f') };

    // ---------- 渲染目标 ----------
    const RTF = HDR ? { ifmt: gl.RGBA16F, type: gl.HALF_FLOAT } : { ifmt: gl.RGBA8, type: gl.UNSIGNED_BYTE };
    const R = { w: 0, h: 0, msaa: 0, fbo: null, rbC: null, rbD: null, tex: null, rfbo: null, bloom: [] };
    function makeTargets(w, h) {
      if (R.w === w && R.h === h) return;
      if (R.fbo) { gl.deleteFramebuffer(R.fbo); gl.deleteRenderbuffer(R.rbC); gl.deleteRenderbuffer(R.rbD); gl.deleteFramebuffer(R.rfbo); gl.deleteTexture(R.tex); for (const b of R.bloom) { gl.deleteTexture(b.t); gl.deleteFramebuffer(b.f); } }
      R.w = w; R.h = h; R.bloom = [];
      R.msaa = Math.min(Q.msaa, gl.getParameter(gl.MAX_SAMPLES));
      R.fbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, R.fbo);
      R.rbC = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, R.rbC);
      if (R.msaa > 1) gl.renderbufferStorageMultisample(gl.RENDERBUFFER, R.msaa, RTF.ifmt, w, h); else gl.renderbufferStorage(gl.RENDERBUFFER, RTF.ifmt, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, R.rbC);
      R.rbD = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, R.rbD);
      if (R.msaa > 1) gl.renderbufferStorageMultisample(gl.RENDERBUFFER, R.msaa, gl.DEPTH_COMPONENT24, w, h); else gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, R.rbD);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE && R.msaa > 1) { R.w = 0; Q.msaa = 0; return makeTargets(w, h); }
      R.tex = GLU.tex(w, h, RTF.ifmt, gl.RGBA, RTF.type, null, { filter: gl.LINEAR });
      R.rfbo = GLU.fbo(R.tex).f;
      let bw = w, bh = h;
      for (let i = 0; i < 6; i++) {
        bw = Math.max(1, bw >> 1); bh = Math.max(1, bh >> 1);
        const t = GLU.tex(bw, bh, RTF.ifmt, gl.RGBA, RTF.type, null, { filter: gl.LINEAR });
        R.bloom.push({ t, f: GLU.fbo(t).f, w: bw, h: bh });
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    // 动态分辨率：显卡跟不上时把渲染分辨率往下调（最多到 55%），宽裕了再慢慢调回来
    const dyn = { scale: 1, acc: 0, n: 0, t: 0, cool: 0 };
    function dynRes(dtMs) {
      if (params.has('fixres') || document.hidden || dtMs > 200) return;
      dyn.acc += dtMs; dyn.n++; dyn.t += dtMs; dyn.cool = Math.max(0, dyn.cool - dtMs);
      if (dyn.t < 1500) return;
      const avg = dyn.acc / dyn.n; dyn.acc = dyn.n = dyn.t = 0;
      if (avg > 23 && dyn.scale > 0.56) { dyn.scale = Math.max(0.55, dyn.scale * 0.86); dyn.cool = 4000; }
      else if (avg < 17.5 && dyn.scale < 1 && dyn.cool <= 0) dyn.scale = Math.min(1, dyn.scale * 1.07);
    }
    function resize() {
      const dpr = Math.min(Q.dpr, devicePixelRatio || 1);
      let w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
      const k = Math.min(1, Math.sqrt(Q.maxPx / (w * h))) * dyn.scale;
      w = Math.max(2, Math.round(w * k)); h = Math.max(2, Math.round(h * k));
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      makeTargets(w, h);
    }

    // ---------- 一局的状态 ----------
    let run = Play.newRun(W);
    let mode = 'title';          // title → fly（结算也在 fly 里，resultShown 标记）
    let paused = false, resultShown = false;
    let last = performance.now(), simT = 0;
    const totals = Play.totals(W);
    let bestRec = (() => { try { return JSON.parse(store.get('rsbest') || 'null'); } catch (e) { return null; } })();
    const MEDALS = [{ t: 100, cls: 'gold', name: '金', title: '雪鹰之翼' }, { t: 112, cls: 'silver', name: '银', title: '穿云高手' }, { t: 128, cls: 'bronze', name: '铜', title: '稳稳落地' }];
    const medalFor = (t) => MEDALS.find((m) => t <= m.t) || null;
    const settings = { cam: +(store.get('rscam') || 0) % 3, inv: store.get('rsinv') === '1', snd: store.get('rssnd') !== '0' };

    // ---------- 界面与声音 ----------
    const sfx = Sfx.create();
    sfx.setOn(settings.snd);
    const cycleCam = () => { settings.cam = (settings.cam + 1) % 3; store.set('rscam', settings.cam); hud.setSeg('pCam', settings.cam); };
    const hud = HUD.create(app, {
      onStart: () => begin(),
      onPause: () => setPause(!paused),
      onCam: () => cycleCam(),
      onResume: () => setPause(false),
      onRestart: () => restart(),
      onOpt: (id, v) => {
        sfx.click();
        if (id === 'pQual') { store.set('rsq', v); hud.setSeg('pQual', v); }
        if (id === 'pCam') { settings.cam = +v; store.set('rscam', v); hud.setSeg('pCam', v); }
        if (id === 'pInv') { settings.inv = v === '1'; store.set('rsinv', v); hud.setSeg('pInv', v); }
        if (id === 'pSnd') { settings.snd = v === '1'; store.set('rssnd', v); sfx.setOn(settings.snd); hud.setSeg('pSnd', v); }
      },
    });
    hud.setSeg('pQual', qName); hud.setSeg('pCam', settings.cam); hud.setSeg('pInv', settings.inv ? 1 : 0); hud.setSeg('pSnd', settings.snd ? 1 : 0);
    hud.setTouch(coarse);
    const showBest = () => hud.setBest(bestRec ? `最好成绩 ${hud.fmtT(bestRec.time)} · ${bestRec.score.toLocaleString('en-US')} 分${bestRec.medal ? ' · ' + bestRec.medal + '牌' : ''}` : '');
    showBest();

    function begin() {
      if (mode !== 'title') return;
      sfx.resume(); sfx.click();
      mode = 'fly'; hud.showTitle(false); hud.showHud(true); hud.touch.hidden = !coarse;
      Play.jump(W, run);
      rig.dir = run.f.fwd.slice(); camBlend = 0;
    }
    function restart() {
      run = Play.newRun(W); fx.clear(); resultShown = false; paused = false;
      hud.hideResult(); hud.showPause(false); hud.showHud(false); hud.showTitle(true); hud.touch.hidden = true;
      mode = 'title'; titleT = 0; rig.cine = 0; showBest();
    }
    function setPause(v) {
      if (mode !== 'fly' || resultShown) v = false;
      paused = v; hud.showPause(v);
      if (!v) last = performance.now();
    }
    document.addEventListener('visibilitychange', () => { if (document.hidden && mode === 'fly' && !resultShown) setPause(true); });

    // ---------- 输入 ----------
    const keys = new Set();
    const kb = { p: 0, r: 0 };
    const touchIn = { id: null, ox: 0, oy: 0, x: 0, y: 0, boost: false };
    window.addEventListener('keydown', (e) => {
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
      keys.add(e.code);
      if (e.repeat) return;
      sfx.resume();
      if (resultShown && (e.code === 'Space' || e.code === 'Enter' || e.code === 'Escape')) { restart(); return; }
      if (mode === 'title' && (e.code === 'Space' || e.code === 'Enter')) { begin(); return; }
      if (e.code === 'Escape' || e.code === 'KeyP') setPause(!paused);
      if (e.code === 'KeyC' || e.code === 'KeyV') cycleCam();
      if (e.code === 'KeyR' && mode !== 'title') restart();
      if (e.code === 'KeyM') { settings.snd = !settings.snd; store.set('rssnd', settings.snd ? '1' : '0'); sfx.setOn(settings.snd); hud.setSeg('pSnd', settings.snd ? 1 : 0); }
    });
    window.addEventListener('keyup', (e) => keys.delete(e.code));
    window.addEventListener('blur', () => keys.clear());
    // 触屏：左边拖出虚拟摇杆，右下按住喷火箭；标题界面点一下就起跳
    const stickEl = hud.touch.querySelector('#tStick'), knob = stickEl.firstElementChild, boostBtn = hud.touch.querySelector('#tBoost');
    canvas.addEventListener('pointerdown', (e) => {
      sfx.resume();
      if (mode === 'title') { begin(); return; }
      if (e.pointerType === 'mouse' || touchIn.id != null) return;
      touchIn.id = e.pointerId; touchIn.ox = touchIn.x = e.clientX; touchIn.oy = touchIn.y = e.clientY;
      stickEl.style.left = e.clientX + 'px'; stickEl.style.top = e.clientY + 'px'; stickEl.classList.add('on');
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => { if (e.pointerId === touchIn.id) { touchIn.x = e.clientX; touchIn.y = e.clientY; } });
    const endTouch = (e) => { if (e.pointerId === touchIn.id) { touchIn.id = null; stickEl.classList.remove('on'); knob.style.transform = ''; } };
    canvas.addEventListener('pointerup', endTouch); canvas.addEventListener('pointercancel', endTouch);
    boostBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); touchIn.boost = true; boostBtn.classList.add('on'); boostBtn.setPointerCapture(e.pointerId); });
    const endBoost = () => { touchIn.boost = false; boostBtn.classList.remove('on'); };
    boostBtn.addEventListener('pointerup', endBoost); boostBtn.addEventListener('pointercancel', endBoost);
    window.addEventListener('contextmenu', (e) => e.preventDefault());

    const approach = (a, b, d) => (a < b ? Math.min(b, a + d) : Math.max(b, a - d));
    const dz = (v, d = 0.12) => (Math.abs(v) < d ? 0 : (v - Math.sign(v) * d) / (1 - d));
    let gpPrev = {};
    function readInput(dt) {
      const up = keys.has('KeyW') || keys.has('ArrowUp'), dn = keys.has('KeyS') || keys.has('ArrowDown');
      const lf = keys.has('KeyA') || keys.has('ArrowLeft'), rt = keys.has('KeyD') || keys.has('ArrowRight');
      let tp = (dn ? 1 : 0) - (up ? 1 : 0); if (settings.inv) tp = -tp;
      const tr = (rt ? 1 : 0) - (lf ? 1 : 0);
      kb.p = approach(kb.p, tp, dt * (tp ? 3.2 : 5)); kb.r = approach(kb.r, tr, dt * (tr ? 3.6 : 6));
      let pitch = kb.p, roll = kb.r;
      let boost = keys.has('Space') || keys.has('ShiftLeft') || keys.has('ShiftRight');
      // 手柄：左摇杆，A / RB / RT 喷火箭，Y 换镜头，Start 暂停
      const pads = navigator.getGamepads ? navigator.getGamepads() : [];
      for (const gp of pads) {
        if (!gp || !gp.connected) continue;
        const ax = dz(gp.axes[0] || 0), ay = dz(gp.axes[1] || 0);
        if (ax) roll = ax; if (ay) pitch = settings.inv ? -ay : ay;
        const b = (i) => !!(gp.buttons[i] && gp.buttons[i].pressed);
        const edge = (i) => b(i) && !gpPrev[i];
        if (b(0) || b(5) || b(7)) boost = true;
        if (edge(3)) cycleCam();
        if (edge(9)) { if (mode === 'title') begin(); else if (resultShown) restart(); else setPause(!paused); }
        if (edge(0) && mode === 'title') begin();
        if (edge(0) && resultShown) restart();
        gpPrev = {}; for (const i of [0, 3, 9]) gpPrev[i] = b(i);
        break;
      }
      // 触屏摇杆：上推俯冲，下拉抬头（和手柄一样）
      if (touchIn.id != null) {
        let dx = (touchIn.x - touchIn.ox) / 55, dy = (touchIn.y - touchIn.oy) / 55;
        const l = Math.hypot(dx, dy); if (l > 1) { dx /= l; dy /= l; }
        knob.style.transform = `translate(${dx * 38}px, ${dy * 38}px)`;
        roll = dz(dx, 0.08); pitch = settings.inv ? -dz(dy, 0.08) : dz(dy, 0.08);
      }
      if (touchIn.boost) boost = true;
      return { pitch, roll, boost };
    }

    // ---------- 镜头 ----------
    const cam = { pos: [0, 0, 0], look: [0, 0, 1], up: [0, 1, 0], fov: 62 * Math.PI / 180 };
    const view = M4.create(), projN = M4.create(), projF = M4.create(), vpN = M4.create(), vpF = M4.create(), invF = M4.create();
    const NEAR_FAR = 2600, FAR_NEAR = 1700, SPLIT = 2550;
    const rig = { dir: [0, 0, 1], kick: 0, fov: 60, roll: 0, crashPos: null, cine: 0 };
    let camBlend = 1, titleT = 0;
    const camFrom = { pos: [0, 0, 0], look: [0, 0, 1] };
    function updateCamera(dt, t) {
      const f = run.f;
      if (window.RS.camOverride) { const o = window.RS.camOverride; cam.pos = o.pos.slice(); cam.look = o.look.slice(); cam.up = [0, 1, 0]; cam.fov = (o.fov || 62) * Math.PI / 180; return; }
      let pos, look, fov = 64, fpv = false;
      const sp = Math.hypot(f.vel[0], f.vel[1], f.vel[2]);
      if (mode === 'title') {
        // 在身后慢慢摆，看得见人、脚下的断崖和远处的云海
        titleT += dt;
        const a = Math.atan2(f.fwd[0], f.fwd[2]) + Math.PI + 0.3 + Math.sin(titleT * 0.12) * 0.8;
        const r = 6.8 + Math.sin(titleT * 0.07) * 1.2;
        pos = [f.p[0] + Math.sin(a) * r, f.p[1] + 2.4 + Math.sin(titleT * 0.15) * 0.6, f.p[2] + Math.cos(a) * r];
        look = [f.p[0] + f.fwd[0] * 9, f.p[1] - 1.2, f.p[2] + f.fwd[2] * 9];
        fov = 60;
      } else if (run.state === 'crash') {
        if (!rig.crashPos) rig.crashPos = cam.pos.slice();
        const tw = [f.p[0] - rig.crashPos[0], f.p[1] - rig.crashPos[1], f.p[2] - rig.crashPos[2]], d = Math.hypot(tw[0], tw[1], tw[2]);
        if (d > 14) for (let i = 0; i < 3; i++) rig.crashPos[i] += tw[i] * (1 - 14 / d) * Math.min(1, dt * 3);
        pos = rig.crashPos; look = f.p.slice(); fov = 58;
      } else if (run.state === 'finish' && run.finishT > 1.0) {
        // 过了终点：侧面跟拍，慢慢拉远，把伞也框进来
        rig.cine += dt;
        const k = smoothstep(0, 4, rig.cine), c = run.chute || 0;
        const hl = Math.hypot(f.fwd[0], f.fwd[2]) || 1, hx = f.fwd[0] / hl, hz = f.fwd[2] / hl;
        const back = 7 + k * 9, side = 4 + k * 9;
        pos = [f.p[0] - hx * back - hz * side, f.p[1] + 1.5 + c * 1.2 + k * 2.5, f.p[2] - hz * back + hx * side];
        look = [f.p[0] + hx * 2, f.p[1] + c * 2.8, f.p[2] + hz * 2]; fov = 56;
      } else {
        rig.crashPos = null;
        const v = norm3(sp > 1 ? f.vel : f.fwd);
        const kd = 1 - Math.exp(-dt * (settings.cam === 1 ? 6 : 4.2));
        for (let i = 0; i < 3; i++) rig.dir[i] += (v[i] - rig.dir[i]) * kd;
        const d = norm3(rig.dir);
        if (run.boosting) rig.kick = Math.min(1.6, rig.kick + dt * 3); else rig.kick = Math.max(0, rig.kick - dt * 1.5);
        const vk = clamp((sp - 35) / 55, 0, 1);
        if (settings.cam === 2 && run.state === 'fly') {
          fpv = true;
          pos = [f.p[0] + f.fwd[0] * 0.75 + f.up[0] * 0.2, f.p[1] + f.fwd[1] * 0.75 + f.up[1] * 0.2, f.p[2] + f.fwd[2] * 0.75 + f.up[2] * 0.2];
          look = [pos[0] + f.fwd[0] * 10, pos[1] + f.fwd[1] * 10, pos[2] + f.fwd[2] * 10];
          fov = 78 + vk * 10;
        } else {
          const back = (settings.cam === 1 ? 4.4 : 6.8) - vk * 0.8 + rig.kick, hgt = settings.cam === 1 ? 1.0 : 1.55;
          pos = [f.p[0] - d[0] * back, f.p[1] - d[1] * back + hgt, f.p[2] - d[2] * back];
          pos[0] -= f.right[0] * f.phi * 0.5; pos[2] -= f.right[2] * f.phi * 0.5;   // 压坡度时往外甩一点
          look = [f.p[0] + d[0] * 14, f.p[1] + d[1] * 14 + 0.6, f.p[2] + d[2] * 14];
          rig.roll += (f.phi * 0.3 - rig.roll) * Math.min(1, dt * 5);
          fov = 64 + vk * 16 + rig.kick * 3.5;
        }
      }
      if (mode === 'title' || run.state !== 'fly') rig.roll *= Math.exp(-dt * 3);
      // 抖动：撞击、高速气流、贴地
      const sh = run.shake * 0.35 + (mode === 'fly' && run.state === 'fly' ? Math.max(0, sp - 62) / 40 * 0.05 + (run.prox < 10 ? (10 - run.prox) * 0.006 : 0) : 0);
      const n1 = Math.sin(t * 37.1) + Math.sin(t * 23.7) * 0.6, n2 = Math.sin(t * 31.3 + 1.2) + Math.sin(t * 19.1) * 0.5;
      look = [look[0] + n1 * sh, look[1] + n2 * sh, look[2] + (n1 - n2) * sh * 0.5];
      // 镜头别钻进地里（也别钻进湖里）
      const g = surfaceAt(pos[0], pos[2]);
      if (pos[1] < g + 1.1) pos[1] = g + 1.1;
      // 从标题切到追尾：平滑过渡
      if (camBlend < 1) {
        camBlend = Math.min(1, camBlend + dt * 0.85);
        const k = smoothstep(0, 1, camBlend);
        pos = mix3(camFrom.pos, pos, k); look = mix3(camFrom.look, look, k);
      } else { camFrom.pos = pos.slice(); camFrom.look = look.slice(); }
      rig.fov += (fov - rig.fov) * Math.min(1, dt * 4);
      cam.pos = pos; cam.look = look; cam.fov = rig.fov * Math.PI / 180;
      if (fpv) cam.up = f.up.slice();
      else { const fw = norm3([look[0] - pos[0], look[1] - pos[1], look[2] - pos[2]]), rx = norm3([fw[2], 0, -fw[0]]); const c = Math.cos(rig.roll), s = Math.sin(rig.roll); cam.up = [rx[0] * s, c, rx[2] * s]; }
    }

    const surfaceAt = (x, z) => { const g = T.heightAt(x, z); return g < C.lake.level && Math.hypot(x - C.lake.x, z - C.lake.z) < C.lake.r * 1.6 ? C.lake.level : g; };
    // 开伞后的姿态：Y = 伞绳方向（开伞那一下前后摆），Z = 水平航向，X = Y × Z
    const chuteHead = [0, 0, 1];
    function chutePose() {
      const f = run.f, tt = run.chuteT || 0;
      const hl = Math.hypot(f.vel[0], f.vel[2]);
      if (hl > 0.4) { chuteHead[0] = f.vel[0] / hl; chuteHead[2] = f.vel[2] / hl; }
      const hx = chuteHead[0], hz = chuteHead[2];
      let sw = 0.45 * Math.exp(-tt * 1.1) * Math.sin(tt * 3.1 + 0.5) + 0.05;
      let Y = norm3([hx * sw, 1, hz * sw]);
      const lt = run.landT ? clamp((run.t - run.landT) / 1.8, 0, 1) : 0;
      if (lt > 0) { const a = smoothstep(0, 1, lt) * 1.3; Y = norm3([Y[0] * Math.cos(a) - hx * Math.sin(a), Y[1] * Math.cos(a), Y[2] * Math.cos(a) - hz * Math.sin(a)]); }
      const d = hx * Y[0] + hz * Y[2], Z = norm3([hx - Y[0] * d, -Y[1] * d, hz - Y[2] * d]);
      const X = [Y[1] * Z[2] - Y[2] * Z[1], Y[2] * Z[0] - Y[0] * Z[2], Y[0] * Z[1] - Y[1] * Z[0]];
      return { X, Y, Z, lt };
    }

    // 翼装人所在处的太阳可见度：往太阳方向量地平线
    let flySun = 1;
    function sunVisAt(p) {
      const sd = sky.sun, hl = Math.hypot(sd[0], sd[2]), dx = sd[0] / hl, dzz = sd[2] / hl, tn = sd[1] / hl;
      let t = 3;
      for (let i = 0; i < 28; i++) { if (T.heightAt(p[0] + dx * t, p[2] + dzz * t) > p[1] + tn * t - 0.5) return 0; t *= 1.33; if (t > 6000) break; }
      return 1;
    }

    // ---------- 绘制 ----------
    const bindT = (pr, name, unit, tex) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(pr.u[name], unit); };
    function sceneUniforms(pr, vp, time) {
      const u = pr.u;
      gl.uniformMatrix4fv(u.uVP, false, vp);
      gl.uniform3fv(u.uCam, cam.pos);
      gl.uniform1f(u.uTime, time);
      gl.uniform3fv(u.uSunDir, sky.sun);
      gl.uniform3fv(u.uSunE, sky.sunE);
      gl.uniform3fv(u.uSH, sky.shU);
      gl.uniform3fv(u.uBetaR, sky.betaR);
      gl.uniform1f(u.uBetaM, sky.betaM);
      gl.uniform1f(u.uShOn, 0);
    }
    // 物体着色器公用：场景量 + 高度图 + 烘焙 + 天空 + 噪声
    function objUniforms(pr, vp, time) {
      gl.useProgram(pr.p); sceneUniforms(pr, vp, time);
      T.bindHeights(pr, 0);
      bindT(pr, 'uBN', 2, T.near.tB); bindT(pr, 'uBF', 3, T.far.tB);
      bindT(pr, 'uSky', 4, skyTex); bindT(pr, 'uNoise', 5, noiseTex); bindT(pr, 'uNF', 6, T.far.tN);
      bindT(pr, 'uShadow', 7, dummyShadow);
    }
    function drawTerrain(vp, pass, time) {
      const pr = P.terrain; gl.useProgram(pr.p);
      sceneUniforms(pr, vp, time);
      let unit = T.bindHeights(pr, 0);
      bindT(pr, 'uNN', unit++, T.near.tN); bindT(pr, 'uNF', unit++, T.far.tN);
      bindT(pr, 'uBN', unit++, T.near.tB); bindT(pr, 'uBF', unit++, T.far.tB);
      bindT(pr, 'uIN', unit++, T.near.tI); bindT(pr, 'uIF', unit++, T.far.tI);
      bindT(pr, 'uDet', unit++, detTex); bindT(pr, 'uNoise', unit++, noiseTex);
      bindT(pr, 'uSky', unit++, skyTex); bindT(pr, 'uShadow', unit++, dummyShadow);
      gl.uniform1f(pr.u.uTreeFar, Q.treeFar);
      gl.uniform1f(pr.u.uLakeY, C.lake.level);
      const f = run.f;
      gl.uniform3fv(pr.u.uFlyP, f.p); gl.uniform3fv(pr.u.uFlyR, f.right); gl.uniform3fv(pr.u.uFlyF, f.fwd);
      T.draw(pr, pass);
    }
    function fullscreen() { gl.bindVertexArray(emptyVAO); gl.drawArrays(gl.TRIANGLES, 0, 3); }

    // 视锥侧面四个平面（树桶剔除用）
    const planes = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
    function frustum(m) {
      const row = (i) => [m[i], m[4 + i], m[8 + i], m[12 + i]], r0 = row(0), r1 = row(1), r3 = row(3);
      const set = (p, a, s) => { for (let i = 0; i < 4; i++) p[i] = r3[i] + s * a[i]; const l = Math.hypot(p[0], p[1], p[2]); for (let i = 0; i < 4; i++) p[i] /= l; };
      set(planes[0], r0, 1); set(planes[1], r0, -1); set(planes[2], r1, 1); set(planes[3], r1, -1);
    }
    const inFrustum = (x, y, z, r) => { for (const p of planes) if (p[0] * x + p[1] * y + p[2] * z + p[3] < -r) return false; return true; };

    function fillTrees() {
      const [m0, m1, m2, m3] = treeMs; m0.n = m1.n = m2.n = m3.n = 0;
      const far2 = (Q.treeFar + 40) ** 2, lod2 = 290 * 290;
      for (const b of treeBuckets) {
        const dx = b.cx - cam.pos[0], dzz = b.cz - cam.pos[2], d2 = dx * dx + dzz * dzz;
        if (d2 > far2 || !inFrustum(b.cx, b.cy, b.cz, 40)) continue;
        const lod = d2 > lod2 ? 1 : 0;
        const A = lod ? m1 : m0, B = lod ? m3 : m2;
        if (b.a.length && A.n + b.a.length / 8 <= MAXT) { A.data.set(b.a, A.n * 8); A.n += b.a.length / 8; }
        if (b.b.length && B.n + b.b.length / 8 <= MAXT) { B.data.set(b.b, B.n * 8); B.n += b.b.length / 8; }
      }
    }
    function fillRings(nearPass) {
      ringM.n = 0; gemM.n = 0;
      const nx = Play.nextRing(W, run);
      for (const r of W.rings) {
        const age = r.hit ? run.t - r.hitT : -1;
        if (r.hit && age > 1.2) continue;
        if (r.s < run.s - 150 && !r.hit) continue;
        const d = Math.hypot(r.p[0] - cam.pos[0], r.p[1] - cam.pos[1], r.p[2] - cam.pos[2]);
        if (d > 6000 || (nearPass ? d > SPLIT : d <= SPLIT)) continue;
        const o = ringM.n++ * 12, D = ringM.data;
        D[o] = r.p[0]; D[o + 1] = r.p[1]; D[o + 2] = r.p[2]; D[o + 3] = r.R;
        D[o + 4] = r.n[0]; D[o + 5] = r.n[1]; D[o + 6] = r.n[2]; D[o + 7] = RING_T[r.type];
        D[o + 8] = age; D[o + 9] = r.missed ? 1 : 0; D[o + 10] = r === nx ? 1 : 0; D[o + 11] = r.type === 'finish' ? 0.6 : 0.24;
        if (r.type === 'item' && !r.hit && !r.missed) {
          const g = gemM.n++ * 8, G = gemM.data, c = ITEM_COL[r.item];
          G[g] = r.p[0]; G[g + 1] = r.p[1]; G[g + 2] = r.p[2]; G[g + 3] = 1.3; G[g + 4] = c[0] * 3; G[g + 5] = c[1] * 3; G[g + 6] = c[2] * 3; G[g + 7] = r.i;
        }
      }
      discM.n = ringM.n; discM.data.set(ringM.data.subarray(0, ringM.n * 12));
    }
    function fillCoins() {
      coinM.n = 0;
      const lo = run.s - 60, hi = run.s + 700;
      for (const c of W.coins) {
        if (c.s < lo) continue; if (c.s > hi || coinM.n >= coinM.max) break;
        const age = c.got ? run.t - c.gotT : -1;
        if (c.got && age > 0.2) continue;
        const o = coinM.n++ * 8, D = coinM.data;
        D[o] = c.p[0]; D[o + 1] = c.p[1]; D[o + 2] = c.p[2]; D[o + 3] = c.spin;
        D[o + 4] = age; D[o + 5] = 1; D[o + 6] = 0; D[o + 7] = 0;
      }
    }

    const flyModel = M4.create();
    function drawFlyer(vp, time) {
      if (settings.cam === 2 && mode === 'fly' && run.state === 'fly' && !window.RS.camOverride) return;
      const f = run.f, pr = P.obj;
      let r = f.right, u = f.up, w = f.fwd, py = f.p[1];
      if (run.state === 'crash') {
        // 翻滚：绕前轴和右轴转
        const a = run.crashT * 9, b = run.crashT * 6.3, ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
        const r1 = [r[0] * ca - u[0] * sa, r[1] * ca - u[1] * sa, r[2] * ca - u[2] * sa], u1 = [u[0] * ca + r[0] * sa, u[1] * ca + r[1] * sa, u[2] * ca + r[2] * sa];
        const u2 = [u1[0] * cb - w[0] * sb, u1[1] * cb - w[1] * sb, u1[2] * cb - w[2] * sb], w2 = [w[0] * cb + u1[0] * sb, w[1] * cb + u1[1] * sb, w[2] * cb + u1[2] * sb];
        r = r1; u = u2; w = w2;
      } else if (run.chute) {
        const cp = chutePose(), s = smoothstep(0.05, 0.75, run.chute);
        const wh = cp.Y, uh = [-cp.Z[0], -cp.Z[1], -cp.Z[2]];
        let w2 = norm3(mix3(w, wh, s)), u2 = mix3(u, uh, s);
        const dd = u2[0] * w2[0] + u2[1] * w2[1] + u2[2] * w2[2];
        u2 = norm3([u2[0] - w2[0] * dd, u2[1] - w2[1] * dd, u2[2] - w2[2] * dd]);
        r = [w2[1] * u2[2] - w2[2] * u2[1], w2[2] * u2[0] - w2[0] * u2[2], w2[0] * u2[1] - w2[1] * u2[0]]; u = u2; w = w2;
      } else if (mode === 'title' || run.state === 'ready') {
        // 站在峰顶：头朝上、背朝后
        const fl = Math.hypot(f.fwd[0], f.fwd[2]) || 1, fx0 = f.fwd[0] / fl, fz0 = f.fwd[2] / fl;
        r = [-fz0, 0, fx0]; u = [-fx0, 0, -fz0]; w = [0, 1, 0]; py -= 0.05;
      }
      flyModel.set([r[0], r[1], r[2], 0, u[0], u[1], u[2], 0, w[0], w[1], w[2], 0, f.p[0], py, f.p[2], 1]);
      objUniforms(pr, vp, time);
      gl.uniformMatrix4fv(pr.u.uModel, false, flyModel);
      gl.uniform1f(pr.u.uFlex, mode === 'fly' && run.state !== 'crash' ? clamp(Math.hypot(f.vel[0], f.vel[1], f.vel[2]) / 50, 0, 1.6) : 0.08);
      gl.uniform1f(pr.u.uSunVis, flySun);
      gl.uniform1f(pr.u.uGlow, run.boosting ? (run.items.rocket > 0 ? 1.6 : 1) * (0.8 + 0.2 * Math.sin(time * 60)) : 0.02);
      gl.bindVertexArray(flyMesh.vao); gl.drawArrays(gl.TRIANGLES, 0, flyMesh.count);
      if (run.chute) drawCanopy(vp, time, w);
    }
    // 伞：从背包里拽出来、绳子拉直、伞衣横着鼓开；落地后往后倒下去
    const canModel = M4.create();
    function drawCanopy(vp, time, bodyW) {
      const f = run.f, k = run.chute, cp = chutePose(), H = canM.H;
      const ob = (x) => { const c1 = 1.7, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); };
      let sy = smoothstep(0, 0.35, k), sx = 0.1 + 0.9 * ob(clamp((k - 0.22) / 0.78, 0, 1)), sz = 0.3 + 0.7 * smoothstep(0.2, 0.7, k);
      sx *= 1 - cp.lt * 0.25; sz *= 1 - cp.lt * 0.3;
      const hp = [f.p[0] + bodyW[0] * 0.42, f.p[1] + bodyW[1] * 0.42, f.p[2] + bodyW[2] * 0.42];
      const { X, Y, Z } = cp;
      canModel.set([X[0] * sx, X[1] * sx, X[2] * sx, 0, Y[0] * sy, Y[1] * sy, Y[2] * sy, 0, Z[0] * sz, Z[1] * sz, Z[2] * sz, 0,
        hp[0] + Y[0] * sy * H, hp[1] + Y[1] * sy * H, hp[2] + Y[2] * sy * H, 1]);
      const pr = P.obj;
      gl.uniformMatrix4fv(pr.u.uModel, false, canModel);
      gl.uniform1f(pr.u.uFlex, (1 - k) * 5 + 0.8 + cp.lt * 3);
      gl.uniform1f(pr.u.uGlow, 0);
      gl.bindVertexArray(canM.vao);
      gl.drawArrays(gl.TRIANGLES, 0, canM.tris);
      if (sy > 0.05) gl.drawArrays(gl.LINES, canM.tris, canM.lines);
    }

    function drawWorld(vp, near, time) {
      gl.disable(gl.CULL_FACE);
      const pxA = 2 * Math.tan(cam.fov / 2) / R.h;
      // 湖面（不透明，两遍都画）
      objUniforms(P.water, vp, time); gl.uniform4f(P.water.u.uLakeP, C.lake.x, C.lake.z, C.lake.r * 1.9, C.lake.level);
      gl.bindVertexArray(planeM.vao); gl.drawElements(gl.TRIANGLES, planeM.count, gl.UNSIGNED_SHORT, 0);
      if (near) {
        objUniforms(P.tree, vp, time); gl.uniform1f(P.tree.u.uFar, Q.treeFar);
        for (const m of treeMs) m.draw();
        objUniforms(P.coin, vp, time); gl.uniform1f(P.coin.u.uPx, pxA); coinM.draw();
        drawFlyer(vp, time);
      }
      fillRings(near);
      if (gemM.n) { objUniforms(P.gem, vp, time); gemM.draw(); }
      // 云海（半透明，按距离分两遍画）
      objUniforms(P.cloud, vp, time);
      gl.uniform1f(P.cloud.u.uTop, CLOUD_TOP); gl.uniform1f(P.cloud.u.uThick, CLOUD_THICK);
      gl.uniform4f(P.cloud.u.uBox, (C.bbox[0] + C.bbox[2]) / 2, (C.bbox[1] + C.bbox[3]) / 2, (C.bbox[2] - C.bbox[0]) / 2, (C.bbox[3] - C.bbox[1]) / 2);
      gl.uniform2f(P.cloud.u.uSplit, near ? 0 : SPLIT, near ? SPLIT : 1e9);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
      gl.bindVertexArray(cloudPlane.vao);
      gl.uniform1f(P.cloud.u.uPlane, 0); gl.drawElements(gl.TRIANGLES, cloudPlane.count, gl.UNSIGNED_SHORT, 0);
      if (cam.pos[1] > CLOUD_TOP - CLOUD_THICK && cam.pos[1] < CLOUD_TOP) { gl.uniform1f(P.cloud.u.uPlane, 1); gl.drawElements(gl.TRIANGLES, cloudPlane.count, gl.UNSIGNED_SHORT, 0); }
      // 光圈（加性）
      if (ringM.n) {
        gl.blendFunc(gl.ONE, gl.ONE);
        objUniforms(P.disc, vp, time); gl.uniform3fv(P.disc.u.uRingCol, ringColU); discM.draw();
        objUniforms(P.ring, vp, time); gl.uniform3fv(P.ring.u.uRingCol, ringColU); gl.uniform1f(P.ring.u.uPx, pxA);
        gl.uniform1f(P.ring.u.uShell, 1); ringM.draw();
        gl.uniform1f(P.ring.u.uShell, 0); ringM.draw();
      }
      gl.disable(gl.BLEND); gl.depthMask(true);
      if (near) {
        // 粒子
        const fw = norm3([cam.look[0] - cam.pos[0], cam.look[1] - cam.pos[1], cam.look[2] - cam.pos[2]]);
        const cr = norm3([fw[1] * cam.up[2] - fw[2] * cam.up[1], fw[2] * cam.up[0] - fw[0] * cam.up[2], fw[0] * cam.up[1] - fw[1] * cam.up[0]]);
        const cu = [cr[1] * fw[2] - cr[2] * fw[1], cr[2] * fw[0] - cr[0] * fw[2], cr[0] * fw[1] - cr[1] * fw[0]];
        fx.build();
        fx.draw((pr) => sceneUniforms(pr, vp, time), cr, cu);
      }
    }

    let frameDt = 1 / 60;
    const fxState = { flash: [0, 0, 0, 0] };
    function render(time) {
      resize();
      const aspect = R.w / R.h;
      M4.lookAt(view, cam.pos, cam.look, cam.up);
      M4.perspective(projN, cam.fov, aspect, 0.3, NEAR_FAR);
      M4.perspective(projF, cam.fov, aspect, FAR_NEAR - 200, 160000);
      M4.mul(vpN, projN, view); M4.mul(vpF, projF, view);
      M4.invert(invF, vpF);
      T.select(cam.pos, vpN, NEAR_FAR, FAR_NEAR);
      frustum(vpN);
      fillTrees(); fillCoins();

      gl.bindFramebuffer(gl.FRAMEBUFFER, R.fbo);
      gl.viewport(0, 0, R.w, R.h);
      gl.disable(gl.BLEND); gl.disable(gl.SCISSOR_TEST);
      gl.clearColor(0, 0, 0, 1); gl.clearDepth(1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      // 天空垫底
      gl.disable(gl.DEPTH_TEST); gl.depthMask(false); gl.disable(gl.CULL_FACE);
      gl.useProgram(P.sky.p); sceneUniforms(P.sky, vpF, time);
      gl.uniformMatrix4fv(P.sky.u.uInvVP, false, invF);
      bindT(P.sky, 'uSky', 0, skyTex); bindT(P.sky, 'uNoise', 1, noiseTex); bindT(P.sky, 'uShadow', 2, dummyShadow);
      fullscreen();
      // 远段
      gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.depthFunc(gl.LESS);
      gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK);
      drawTerrain(vpF, 'far', time);
      drawWorld(vpF, false, time);
      // 近段
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.CULL_FACE);
      drawTerrain(vpN, 'near', time);
      drawWorld(vpN, true, time);
      gl.disable(gl.CULL_FACE);

      // 解析多重采样 → 泛光 → 合成
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, R.fbo); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, R.rfbo);
      gl.blitFramebuffer(0, 0, R.w, R.h, 0, 0, R.w, R.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      gl.disable(gl.DEPTH_TEST); gl.depthMask(false);
      let src = R.tex, sw = R.w, sh = R.h;
      gl.useProgram(P.down.p);
      for (let i = 0; i < R.bloom.length; i++) {
        const b = R.bloom[i];
        gl.bindFramebuffer(gl.FRAMEBUFFER, b.f); gl.viewport(0, 0, b.w, b.h);
        bindT(P.down, 'uSrc', 0, src); gl.uniform2f(P.down.u.uTexel, 1 / sw, 1 / sh); gl.uniform1f(P.down.u.uFirst, i === 0 ? 1 : 0);
        fullscreen(); src = b.t; sw = b.w; sh = b.h;
      }
      // 测光（在升采样改写泛光链之前）
      {
        const a = adapt[adaptCur], b = adapt[adaptCur ^ 1];
        gl.bindFramebuffer(gl.FRAMEBUFFER, b.f); gl.viewport(0, 0, 1, 1);
        gl.useProgram(P.lum.p);
        bindT(P.lum, 'uSrc', 0, R.bloom[3].t); bindT(P.lum, 'uPrev', 1, a.t);
        gl.uniform1f(P.lum.u.uA, adaptFirst ? 1 : 1 - Math.exp(-frameDt * 2.2));
        fullscreen(); adaptCur ^= 1; adaptFirst = false;
      }
      gl.useProgram(P.up.p);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
      for (let i = R.bloom.length - 1; i > 0; i--) {
        const a = R.bloom[i], b = R.bloom[i - 1];
        gl.bindFramebuffer(gl.FRAMEBUFFER, b.f); gl.viewport(0, 0, b.w, b.h);
        bindT(P.up, 'uSrc', 0, a.t); gl.uniform2f(P.up.u.uTexel, 1 / a.w, 1 / a.h); gl.uniform1f(P.up.u.uK, 1);
        fullscreen();
      }
      gl.disable(gl.BLEND);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, R.w, R.h);
      gl.useProgram(P.comp.p);
      bindT(P.comp, 'uHdr', 0, R.tex); bindT(P.comp, 'uBloom', 1, R.bloom[0].t); bindT(P.comp, 'uAdapt', 2, adapt[adaptCur].t);
      gl.uniform3f(P.comp.u.uExpo, 0.5, 0.3, 2.1);
      gl.uniform1f(P.comp.u.uExposure, +(params.get('exp') || 1));
      gl.uniform1f(P.comp.u.uBloomK, 0.05 / R.bloom.length);
      const sp = Math.hypot(run.f.vel[0], run.f.vel[1], run.f.vel[2]);
      gl.uniform1f(P.comp.u.uSpeedFx, mode === 'fly' && run.state === 'fly' && !window.RS.camOverride ? clamp((sp - 48) / 40, 0, 1) * 0.9 + (run.boosting ? 0.25 : 0) : 0);
      gl.uniform4fv(P.comp.u.uFlash, fxState.flash);
      gl.uniform2f(P.comp.u.uRes, R.w, R.h);
      gl.uniform1f(P.comp.u.uT, time);
      fullscreen();
    }

    // ---------- 事件 → 特效、声音、飘字 ----------
    const flash = (r, g, b, a) => { fxState.flash = [r, g, b, Math.max(fxState.flash[3], a)]; };
    const RING_NAME = { ring: '穿环', boost: '加速！', lift: '上升气流', item: '道具', finish: '终点' };
    let mistLight = 1;
    const snowAt = (p) => { const sl = lerp(1700, 2180, smoothstep(-1500, -600, p[2])); return T.heightAt(p[0], p[2]) > sl - 60; };
    const tint = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
    function onEvents(evs) {
      for (const e of evs) {
        switch (e.type) {
          case 'jump': sfx.jump(); break;
          case 'section': hud.banner(e.name); sfx.swell(); break;
          case 'ring': {
            const r = e.ring, col = RING_COL[r.type];
            FX.ringBurst(fx, r, tint(col, 6));
            sfx.ring(r.type, e.perfect, e.combo);
            if (r.type !== 'finish') hud.pop((e.perfect ? '完美' : '') + RING_NAME[r.type] + ' +' + e.pts, r.type === 'ring' ? 'ring' : r.type, r.type === 'boost');
            if (r.type === 'boost') { flash(1, 0.55, 0.2, 0.22); rig.kick = 2.4; }
            if (e.multUp) { hud.pop('连击 ×' + e.mult, 'combo', true); sfx.combo(); }
            break;
          }
          case 'item': hud.pop(e.name + ' · ' + e.tip, 'item', true); break;
          case 'itemEnd': hud.pop(Play.ITEMS[e.item].name + ' 结束', 'bad'); break;
          case 'ringMiss': hud.pop('错过光圈', 'bad'); break;
          case 'comboLost': if (e.combo >= 3) { hud.pop('连击中断', 'bad'); sfx.lost(); } break;
          case 'coin':
            FX.burst(fx, e.coin.p, [5, 3.4, 1.0], 9, 6, { life: 0.35, s0: 0.16, s1: 0.03, base: run.f.vel.map((v) => v * 0.88) });
            sfx.coin(e.streak); break;
          case 'chain': hud.pop('整串金币 +' + e.pts, 'coin'); sfx.chain(); break;
          case 'nearMiss': hud.pop('极限擦边 +' + e.pts, 'near'); sfx.near(); break;
          case 'proxBank': hud.pop('贴地飞行 ' + e.t.toFixed(1) + ' 秒 +' + e.pts, 'prox'); sfx.prox(); break;
          case 'skim': {
            const c = snowAt(e.p) ? [1, 1.04, 1.1] : [0.4, 0.34, 0.27];
            FX.burst(fx, e.p, tint(c, mistLight), 26, 8, { life: 1.2, s0: 1, s1: 4, add: false, a: 0.6, drag: 2, grav: -0.5 });
            sfx.skim(); hud.pop('擦地', 'bad'); break;
          }
          case 'brush': FX.burst(fx, e.p, tint([0.06, 0.1, 0.04], mistLight * 2.5), 22, 9, { life: 0.9, s0: 0.25, s1: 0.15, add: false, a: 0.9, drag: 1.5, grav: 3 }); sfx.brush(); break;
          case 'crash': {
            const c = snowAt(e.p) ? [1, 1.04, 1.1] : [0.42, 0.36, 0.3];
            FX.burst(fx, e.p, tint(c, mistLight), 70, 16, { life: 1.8, s0: 1.5, s1: 7, add: false, a: 0.7, drag: 1.8, grav: -0.3, spread: 2 });
            FX.burst(fx, e.p, [6, 3, 1], 30, 14, { life: 0.6, s0: 0.25, s1: 0.05, grav: 9 });
            sfx.crash(); flash(1, 1, 1, 0.5); hud.pop('撞了！', 'bad', true); break;
          }
          case 'respawn': sfx.swell(); hud.pop('回到检查点 · 罚时 3 秒', 'bad'); rig.dir = run.f.fwd.slice(); break;
          case 'shield': FX.burst(fx, e.p, [1.5, 5, 7], 60, 12, { life: 0.8, s0: 0.5, s1: 0.1 }); sfx.shield(); hud.pop('护盾挡下一次撞击！', 'item', true); flash(0.4, 0.9, 1, 0.3); break;
          case 'finish': hud.banner('终点 · 镜湖'); flash(1, 0.9, 0.6, 0.3); break;
          case 'chute': sfx.chute(); break;
          case 'land':
            if (e.water) {
              FX.burst(fx, e.p, tint([1.1, 1.15, 1.2], mistLight), 70, 6, { life: 1.3, s0: 0.25, s1: 0.7, add: false, a: 0.85, drag: 0.6, grav: 9.8, up: 5 });
              FX.burst(fx, e.p, tint([1.0, 1.05, 1.1], mistLight), 20, 2, { life: 2.2, s0: 1.2, s1: 4, add: false, a: 0.35, drag: 1.5, grav: -0.2 });
              sfx.splash();
            } else { FX.burst(fx, e.p, tint([0.45, 0.4, 0.32], mistLight), 30, 3, { life: 1.4, s0: 0.6, s1: 2.5, add: false, a: 0.5, drag: 1.6, grav: -0.3 }); sfx.land(); }
            break;
        }
      }
    }

    // 每帧持续的粒子：翼尖尾迹、火箭喷焰、气流线、雪雾、上升气流里的飘絮、峰顶冰晶
    const tmp = [0, 0, 0];
    function emitContinuous(dt) {
      const f = run.f, sp = Math.hypot(f.vel[0], f.vel[1], f.vel[2]);
      mistLight = sky.sunE[1] * 0.06 + sky.irrUp[1] * 0.35;
      const ml = mistLight;
      if (mode === 'fly' && run.state !== 'crash') {
        // 尾迹：速度快、过载大时更明显
        const k = clamp((sp - 35) / 50, 0, 1) * 0.07 + clamp(f.gFelt - 1.6, 0, 2) * 0.1;
        if (k > 0.01) for (const s of ['handL', 'handR', 'footL', 'footR']) {
          Flyer.toWorld(f, Flyer.SOCKETS[s], tmp);
          fx.emit({ p: tmp.slice(), life: 0.55, s0: s[0] === 'h' ? 0.07 : 0.055, s1: 0.16, c: [ml * 1.1, ml * 1.15, ml * 1.25], a: k, stretch: sp * dt * 1.05, dir: f.vel.slice(), add: false });
        }
        // 火箭喷焰
        if (run.boosting) {
          const sup = run.items.rocket > 0 ? 1.4 : 1, back = [-f.fwd[0], -f.fwd[1], -f.fwd[2]];
          for (const s of ['nozzleL', 'nozzleR']) {
            Flyer.toWorld(f, Flyer.SOCKETS[s], tmp);
            const fl = 0.9 + Math.random() * 0.5;
            const at = (d) => [tmp[0] + back[0] * d, tmp[1] + back[1] * d, tmp[2] + back[2] * d];
            fx.emit({ p: at(0.45 * fl), life: 0.04, s0: 0.17, c: [30 * sup, 18 * sup, 8 * sup], a: 1, stretch: 0.8 * fl * sup, dir: back, add: true });
            fx.emit({ p: at(0.9 * fl), life: 0.05, s0: 0.32, c: [14 * sup, 4.5 * sup, 1.2], a: 0.9, stretch: 1.5 * fl * sup, dir: back, add: true });
            for (let i = 0; i < 2; i++) {
              const v = FX.sph(4); for (let q = 0; q < 3; q++) v[q] += back[q] * 26 + f.vel[q];
              fx.emit({ p: tmp.slice(), v, life: 0.25 + Math.random() * 0.2, s0: 0.12, s1: 0.02, c: [9, 4, 1.2], a: 1, stretch: 0.6, drag: 3, add: true });
            }
            const v = FX.sph(1.5); for (let q = 0; q < 3; q++) v[q] += f.vel[q] * 0.25;
            fx.emit({ p: at(1.6), v, life: 1.6, s0: 0.5, s1: 3.2, c: [ml * 0.8, ml * 0.8, ml * 0.82], a: 0.22, drag: 1.2, grav: -0.6, add: false });
          }
        }
        // 气流线：高速时身边一闪而过的细线
        if (run.state === 'fly' && sp > 42) {
          const fw = norm3(f.vel), rx = norm3([fw[2], 0, -fw[0]]), uy = [fw[1] * rx[2] - fw[2] * rx[1], fw[2] * rx[0] - fw[0] * rx[2], fw[0] * rx[1] - fw[1] * rx[0]];
          const nL = Math.min(3, (sp - 42) * 0.05 + Math.random() * 0.8);
          for (let i = 0; i < nL; i++) {
            const d = 30 + Math.random() * 50, a = Math.random() * TAU, rr = 4 + Math.random() * 10, ca = Math.cos(a) * rr, sa = Math.sin(a) * rr;
            const p = [f.p[0] + fw[0] * d + rx[0] * ca + uy[0] * sa, f.p[1] + fw[1] * d + rx[1] * ca + uy[1] * sa, f.p[2] + fw[2] * d + rx[2] * ca + uy[2] * sa];
            fx.emit({ p, life: 0.4, s0: 0.022, c: [ml * 1.6, ml * 1.6, ml * 1.75], a: 0.13 + clamp((sp - 55) / 40, 0, 1) * 0.1, stretch: 2 + sp * 0.04, dir: fw, add: true });
          }
        }
        // 雪雾：贴着雪面飞时卷起来
        if (run.state === 'fly' && run.agl < 11 && sp > 25 && snowAt(f.p)) {
          const g = T.heightAt(f.p[0], f.p[2]), n = (11 - run.agl) * 0.35;
          for (let i = 0; i < n; i++) {
            const p = [f.p[0] - f.vel[0] * 0.08 + (Math.random() - 0.5) * 3, g + 0.6, f.p[2] - f.vel[2] * 0.08 + (Math.random() - 0.5) * 3];
            const v = [f.vel[0] * 0.12 + (Math.random() - 0.5) * 3, 1.5 + Math.random() * 2.5, f.vel[2] * 0.12 + (Math.random() - 0.5) * 3];
            fx.emit({ p, v, life: 1.4 + Math.random(), s0: 1.2, s1: 5.5, c: [ml * 1.15, ml * 1.18, ml * 1.25], a: 0.32, drag: 1.4, grav: -0.2, add: false });
          }
        }
        // 上升气流：往上飘的絮
        if (run.updraft > 2 && Math.random() < 0.8) {
          const p = [f.p[0] + f.vel[0] * 1.2 + (Math.random() - 0.5) * 50, f.p[1] - 10 + Math.random() * 25, f.p[2] + f.vel[2] * 1.2 + (Math.random() - 0.5) * 50];
          fx.emit({ p, v: [0, run.updraft * 1.3, 0], life: 2.5, s0: 0.1, c: [ml * 1.6, ml * 1.8, ml * 1.5], a: 0.5, stretch: 1.2, dir: [0, 1, 0], add: true });
        }
      }
      // 峰顶附近空气里的冰晶
      if (cam.pos[1] > 2150 && Math.random() < 0.7) {
        const p = [cam.pos[0] + (Math.random() - 0.5) * 30, cam.pos[1] + (Math.random() - 0.5) * 14, cam.pos[2] + (Math.random() - 0.5) * 30];
        fx.emit({ p, v: [1.2, -0.4, 0.5], life: 3, s0: 0.05, c: tint(sky.sunE, 0.5), a: 0.8, add: true });
      }
    }

    // 下一个光圈在屏幕外时，屏幕边上给个箭头
    function ringArrow() {
      if (mode !== 'fly' || run.state !== 'fly') return null;
      const r = Play.nextRing(W, run); if (!r) return null;
      const m = vpN, p = r.p;
      const x = m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], y = m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
      let nx = x / Math.abs(w), ny = y / Math.abs(w);
      if (w > 0 && Math.abs(nx) < 0.92 && Math.abs(ny) < 0.88) return null;
      if (w < 0) { nx = -nx; ny = -ny; if (Math.abs(nx) < 0.01 && Math.abs(ny) < 0.01) ny = -1; }
      const k = 1 / Math.max(Math.abs(nx) / 0.86, Math.abs(ny) / 0.8);
      nx *= k; ny *= k;
      const W2 = canvas.clientWidth / 2, H2 = canvas.clientHeight / 2;
      return { x: W2 + nx * W2, y: H2 - ny * H2, a: Math.atan2(-ny, nx), d: Math.round(Math.hypot(p[0] - run.f.p[0], p[1] - run.f.p[1], p[2] - run.f.p[2])), type: r.type };
    }

    function finishRun() {
      resultShown = true;
      const m = medalFor(run.time);
      let line;
      if (!bestRec || run.time < bestRec.time - 1e-3) {
        line = bestRec ? `新纪录！比之前快 ${(bestRec.time - run.time).toFixed(1)} 秒` : '第一次完赛，纪录已保存';
        bestRec = { time: run.time, score: Math.max(run.score, bestRec ? bestRec.score : 0), medal: m ? m.name : '' };
      } else if (run.score > bestRec.score) { line = '最高分新纪录！'; bestRec = { ...bestRec, score: run.score }; }
      else line = `最好成绩 ${hud.fmtT(bestRec.time)}`;
      store.set('rsbest', JSON.stringify(bestRec));
      hud.showResult(run, W, line, m);
      hud.showHud(false); hud.touch.hidden = true;
    }

    // ---------- 主循环 ----------
    setLoad('出发', 1);
    $('load').classList.add('gone');
    window.RS.frames = 0;
    let auto = params.has('auto');
    const apState = {};
    // 调试：自动驾驶快进到第 sec 秒（只算不画）
    function ff(sec) {
      if (mode === 'title') begin();
      const dt = 1 / 60; let n = 0;
      while (run.t < sec && (run.state === 'fly' || run.state === 'crash') && n++ < 60 * 400) {
        const use = Flyer.autopilot(run.f, { C, nextRing: () => Play.nextRing(W, run), groundAt: T.heightAt, dt }, apState);
        Play.step(W, run, dt, use);
      }
      fx.clear(); rig.dir = norm3(run.f.vel); camBlend = 1; simT = Math.max(simT, run.t);
    }
    window.RS.game = { get run() { return run; }, get mode() { return mode; }, begin, restart, ff, setAuto(v) { auto = v; }, get fx() { return fx.count; } };
    function loop(now) {
      dynRes(now - last);
      const dt = Math.min(0.05, (now - last) / 1000); last = now; frameDt = dt;
      if (!paused) {
        simT += dt;
        const inp = readInput(dt);
        let use = inp;
        if ((auto && run.state === 'fly') || run.state === 'finish') {
          use = Flyer.autopilot(run.f, { C, nextRing: () => Play.nextRing(W, run), groundAt: T.heightAt, dt }, apState);
          if (run.state === 'finish') use.boost = false;
        }
        if (mode === 'fly') onEvents(Play.step(W, run, dt, use));
        if (mode === 'fly' && run.state === 'finish' && run.finishT > 4.6 && !resultShown) finishRun();
        fxState.flash[3] = Math.max(0, fxState.flash[3] - dt * 2.2);
        emitContinuous(dt);
        fx.update(dt);
        if (Math.floor(simT * 10) !== Math.floor((simT - dt) * 10)) flySun = flySun * 0.5 + sunVisAt(run.f.p) * 0.5;
        sfx.update({ speed: mode === 'fly' ? Math.hypot(run.f.vel[0], run.f.vel[1], run.f.vel[2]) : 4, boost: run.boosting && mode === 'fly', super: run.items.rocket > 0, prox: run.state === 'fly' ? clamp((14 - run.prox) / 12, 0, 1) : 0, g: run.f.gFelt, bank: run.f.phi, live: mode === 'fly' });
      }
      updateCamera(paused ? 0 : dt, simT);
      const t3 = performance.now(); render(simT); if (window.RS.frames < 3) { gl.finish(); tlog('第' + window.RS.frames + '帧', t3); }
      if (mode === 'fly' && !resultShown) hud.update(run, W, { totals, arrow: ringArrow() });
      window.RS.frames++;
      requestAnimationFrame(loop);
    }
    requestAnimationFrame(loop);
    if (params.has('play')) begin();
  }

  // 细节法线贴图：可平铺噪声的高度差
  function detailNormals() {
    const N = 256, src = makeNoiseData(N), out = new Uint8Array(N * N * 4);
    const h = (x, y) => { const i = (((y + N) % N) * N + ((x + N) % N)) * 4; return src[i + 1] / 255 * 0.55 + src[i + 2] / 255 * 0.45; };
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const dx = (h(x - 1, y) - h(x + 1, y)) * 3.2, dy = (h(x, y - 1) - h(x, y + 1)) * 3.2, i = (y * N + x) * 4;
      out[i] = clamp(Math.round((dx * 0.5 + 0.5) * 255), 0, 255); out[i + 1] = clamp(Math.round((dy * 0.5 + 0.5) * 255), 0, 255);
      out[i + 2] = Math.round(h(x, y) * 255); out[i + 3] = 255;
    }
    return out;
  }
})();
