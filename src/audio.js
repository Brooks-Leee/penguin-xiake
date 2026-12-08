'use strict';
/* 声音：全部用 WebAudio 现场合成，不带音频文件。环境层跟着风、雨、水、草连续变化，动作音按事件触发，按离镜头远近衰减、左右摆位 */
const Sound = (() => {
  const A = { ctx: null, R: null, on: true, vol: 0.75, music: true, unlocked: false, L: { x: 0, z: 0, rx: 1, rz: 0 } };
  const sat = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
  const rr = (a, b) => a + Math.random() * (b - a);

  // ---------- 预先烘好的素材：几段循环噪声、慢变化的调制曲线、雨点、水泡、蛐蛐、混响 ----------
  function material(ctx) {
    const sr = ctx.sampleRate, R = rng(4242), M = {};
    const gauss = () => (R() + R() + R() + R() - 2) * 1.732;
    const make = (ch, sec, fill) => { const n = Math.round(sr * sec), b = ctx.createBuffer(ch, n, sr); for (let c = 0; c < ch; c++) fill(b.getChannelData(c), n, c); return b; };
    // 首尾交叉淡化，循环接缝听不出来
    const seam = (d, x, n) => { const f = Math.round(sr * 0.05); for (let i = 0; i < n; i++) { if (i < f) { const k = (i / f) * Math.PI / 2; d[i] = x[i] * Math.sin(k) + x[n + i] * Math.cos(k); } else d[i] = x[i]; } };
    M.white = make(2, 2.5, (d, n) => { for (let i = 0; i < n; i++) d[i] = gauss() * 0.25; });
    M.pink = make(2, 4, (d, n) => {
      const x = new Float32Array(n + sr); let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = -3000; i < x.length; i++) {
        const w = gauss();
        b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852; b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
        if (i >= 0) x[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.055;
        b6 = w * 0.115926;
      }
      seam(d, x, n);
    });
    M.brown = make(2, 4, (d, n) => {
      const x = new Float32Array(n + sr); let b = 0, m = 0;
      for (let i = -3000; i < x.length; i++) { b = b * 0.997 + gauss() * 0.05; if (i >= 0) { x[i] = b; m = Math.max(m, Math.abs(b)); } }
      for (let i = 0; i < x.length; i++) x[i] *= 0.6 / m;
      seam(d, x, n);
    });
    // 稀疏的小颗粒：雨点、碎土、芦苇杆互相碰
    M.patter = make(2, 3, (d, n) => {
      const dec = Math.exp(-1 / (sr * 0.0011)), p = 520 / sr; let e = 0;
      for (let i = 0; i < n; i++) { if (R() < p) { const a = R(); e += a * a * a * 1.7; } e *= dec; d[i] = gauss() * e * 0.55; }
    });
    // 水里冒泡、拍岸的细碎声：一串上扬的小正弦
    M.brook = make(2, 4, (d, n) => {
      let t = 0;
      while (t < n) {
        const f0 = 420 * Math.pow(3.6, R()), dur = 0.018 + R() * 0.04, len = Math.round(dur * sr * 4), a = 0.05 + R() * R() * 0.25;
        let ph = R() * TAU;
        for (let j = 0; j < len && t + j < n; j++) {
          const x = j / sr, f = f0 * (1 + 0.6 * Math.min(x / dur, 1.5));
          ph += (TAU * f) / sr;
          d[t + j] += a * Math.sin(ph) * Math.min(1, x / 0.0015) * Math.exp(-x / (dur * 0.7));
        }
        t += Math.round(sr * (0.015 + R() * R() * 0.17));
      }
    });
    // 慢变化曲线：以极低的播放速率当作阵风、水波的起伏
    M.lfo = make(1, 4096 / sr, (d) => {
      let amp = 1, tot = 0;
      for (let per = 128; per >= 4; per >>= 1) {
        const K = 4096 / per, nodes = new Float32Array(K + 1);
        for (let k = 0; k < K; k++) nodes[k] = R() * 2 - 1;
        nodes[K] = nodes[0];
        for (let i = 0; i < 4096; i++) { const x = i / per, k = Math.floor(x), f = x - k, u = f * f * (3 - 2 * f); d[i] += amp * lerp(nodes[k], nodes[k + 1], u); }
        tot += amp * amp; amp *= 0.7;
      }
      const s = 1 / Math.sqrt(tot / 3);
      for (let i = 0; i < 4096; i++) d[i] = clamp(d[i] * s, -1, 1);
    });
    // 蛐蛐：三下一组的短促脉冲，当作振幅包络
    M.cricket = make(1, 1.1, (d, n) => {
      for (const g0 of [0, 0.55]) for (let k = 0; k < 3; k++) {
        const s0 = Math.round((g0 + k * 0.034) * sr), len = Math.round(0.022 * sr);
        for (let j = 0; j < len && s0 + j < n; j++) d[s0 + j] = Math.sin((Math.PI * j) / len);
      }
    });
    // 混响：先亮后暗地衰减的噪声
    M.impulse = make(2, 2.4, (d, n) => {
      const pre = Math.round(sr * 0.02); let lo = 0, lo2 = 0;
      for (let i = pre; i < n; i++) {
        const t = (i - pre) / sr, k = 1 - Math.exp((-TAU * (700 + 6000 * Math.exp(-t / 0.4))) / sr);
        lo += k * (gauss() - lo); lo2 += k * (lo - lo2);
        d[i] = lo2 * Math.exp(-t / 0.55) * Math.min(1, t / 0.01) * Math.min(1, (n - i) / (sr * 0.1));
      }
    });
    return M;
  }

  // ---------- 声音图：总线 → 压缩 → 音量 → 软削波 ----------
  function build(ctx) {
    const M = material(ctx), sr = ctx.sampleRate;
    const g = (v = 0) => { const n = ctx.createGain(); n.gain.value = v; return n; };
    const flt = (type, f, Q = 0.707, dB = 0) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = Q; b.gain.value = dB; return b; };
    const loop = (b, rate = 1, off = 0) => { const s = ctx.createBufferSource(); s.buffer = b; s.loop = true; s.playbackRate.value = rate; s.start(0, off % b.duration); return s; };
    const pan = (v = 0) => { if (!ctx.createStereoPanner) return g(1); const p = ctx.createStereoPanner(); p.pan.value = v; return p; };
    const chain = (...n) => { for (let i = 0; i < n.length - 1; i++) n[i].connect(n[i + 1]); return n[n.length - 1]; };
    const last = new WeakMap();
    const set = (p, v, t, tau = 0.12) => { const o = last.get(p); if (o !== undefined && Math.abs(o - v) <= 1e-4 + Math.abs(v) * 0.005) return; last.set(p, v); p.setTargetAtTime(v, t, tau); };

    const bus = g(1), comp = ctx.createDynamicsCompressor(), out = g(0), pre = g(1 / 1.5), clip = ctx.createWaveShaper();
    comp.threshold.value = -16; comp.knee.value = 10; comp.ratio.value = 3.5; comp.attack.value = 0.004; comp.release.value = 0.2;
    const cv = new Float32Array(1025);
    for (let i = 0; i < 1025; i++) { const x = ((i - 512) / 512) * 1.5, a = Math.abs(x); cv[i] = Math.sign(x) * (a < 0.7 ? a : 0.7 + 0.29 * Math.tanh((a - 0.7) / 0.29)); }
    clip.curve = cv;
    chain(bus, comp, out, pre, clip, ctx.destination);
    const rvIn = g(1), rv = ctx.createConvolver(), rvLP = flt('lowpass', 4600, 0.5), rvOut = g(0.5);
    rv.buffer = M.impulse; chain(rvIn, rv, rvLP, rvOut, bus);
    const amb = g(1), sfx = g(1), mus = g(0), musRv = g(0.75), duckG = g(1);
    amb.connect(duckG); mus.connect(duckG); duckG.connect(bus); sfx.connect(bus); mus.connect(musRv); musRv.connect(rvIn);
    // 完美格挡那一下把环境声和配乐压低，让“叮”一声独自响
    const duck = (t, to, hold, back) => { const p = duckG.gain; p.cancelScheduledValues(t); p.setTargetAtTime(to, t, 0.012); p.setTargetAtTime(1, t + hold, back); };

    const pink = loop(M.pink, 1, 0.3), pink2 = loop(M.pink, 0.93, 1.9), white = loop(M.white, 1, 0.5), brown = loop(M.brown, 1, 0.7);
    // 风：粉噪声低通，阵风同时推响度和亮度
    const wHP = flt('highpass', 55), wLP = flt('lowpass', 500, 0.6), wG = g(0);
    chain(pink, wHP, wLP, wG, amb);
    const gust = loop(M.lfo, 9 / sr, 0.01), gustD = g(0), gustF = g(160);
    chain(gust, gustD); gustD.connect(wG.gain); gust.connect(gustF); gustF.connect(wLP.frequency);
    // 草叶 / 芦苇叶沙沙：高频带通，抖动比风快
    const rBP = flt('bandpass', 3600, 0.8), rHS = flt('highshelf', 7000, 0.7, -5), rG = g(0);
    chain(pink2, rBP, rHS, rG, amb);
    const flut = loop(M.lfo, 70 / sr, 0.03), flutD = g(0); chain(flut, flutD); flutD.connect(rG.gain);
    // 芦苇杆互相碰的细碎声
    const pat = loop(M.patter, 0.8, 0.2), cBP = flt('bandpass', 2300, 1.3), cG = g(0); chain(pat, cBP, cG, amb);
    // 水：冒泡 + 低沉拍岸
    const brook = loop(M.brook, 1, 0.1), bBP = flt('bandpass', 1100, 0.5), bG = g(0); chain(brook, bBP, bG, amb);
    const lapLP = flt('lowpass', 420, 0.7), lapG = g(0); chain(brown, lapLP, lapG, amb);
    const lapL = loop(M.lfo, 45 / sr, 0.05), lapD = g(0); chain(lapL, lapD); lapD.connect(lapG.gain);
    // 雨
    const rnHP = flt('highpass', 1400, 0.6), rnLP = flt('lowpass', 9000, 0.6), rnG = g(0); chain(white, rnHP, rnLP, rnG, amb);
    const pat2 = loop(M.patter, 1.3, 1.1), pHP = flt('highpass', 2500, 0.7), pG = g(0); chain(pat2, pHP, pG, amb);
    const rmLP = flt('lowpass', 300), rmG = g(0); chain(brown, rmLP, rmG, amb);
    // 自己身上的持续声：蹚水、肚皮滑行
    const mvBP = flt('bandpass', 800, 0.9), mvG = g(0), mvP = pan(); chain(pink, mvBP, mvG, mvP, sfx);
    const mvHi = flt('bandpass', 2600, 0.9), mvHG = g(0); chain(white, mvHi, mvHG, mvP);
    const mvB = flt('bandpass', 1300, 0.7), mvBG = g(0); chain(brook, mvB, mvBG, mvP);
    // 蓄力：两根略微走音的三角波越绷越高，带一缕高处的气声，蓄得越满颤得越快
    const chO = [1, 1.503].map((r) => { const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = 196 * r; o.start(); return o; });
    const chLP = flt('lowpass', 1200, 0.7), chAM = g(1), chG = g(0), chT = ctx.createOscillator(), chTD = g(0), chS = g(0.35);
    for (const o of chO) o.connect(chLP);
    chain(chLP, chAM, chG, mvP); chG.connect(chS); chS.connect(rvIn);
    chT.frequency.value = 6; chT.start(); chain(chT, chTD); chTD.connect(chAM.gain);
    const chN = flt('bandpass', 2400, 2.5), chNG = g(0); chain(white, chN, chNG, mvP);
    // 蛐蛐：左右各一只，正弦载波按脉冲开合
    const crk = [0, 1].map((k) => {
      const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = k ? 4630 : 4210; o.start();
      const am = g(0), lvl = g(0), p = pan(k ? 0.6 : -0.55), pul = loop(M.cricket, k ? 1.13 : 0.94, k * 0.37), sd = g(0.5);
      pul.connect(am.gain); chain(o, am, lvl, p, amb); p.connect(sd); sd.connect(rvIn);
      return lvl;
    });

    // ---------- 一次性的声音 ----------
    const env = (gn, t, peak, att, dec) => { const p = gn.gain; p.setValueAtTime(0, t); p.linearRampToValueAtTime(peak, t + att); p.setTargetAtTime(0, t + att, dec); };
    const send = (node, amt) => { if (amt > 0) { const s = g(amt); node.connect(s); s.connect(rvIn); } };
    function noise(t, o) {
      const s = ctx.createBufferSource(); s.buffer = M[o.buf || 'white']; s.playbackRate.value = o.rate || 1;
      const f = flt(o.type || 'bandpass', o.f, o.q || 1);
      if (o.f1) { f.frequency.setValueAtTime(o.f, t); f.frequency.exponentialRampToValueAtTime(o.f1, t + (o.fdur || 0.1)); }
      if (o.f2) f.frequency.exponentialRampToValueAtTime(o.f2, t + (o.fdur || 0.1) + (o.fdur2 || 0.1));
      const gn = g(0), p = pan(o.pan || 0), att = o.att || 0.003;
      chain(s, f, gn, p, o.dest || sfx); send(p, o.rv || 0);
      env(gn, t, o.peak, att, o.dec);
      s.start(t, Math.random() * (s.buffer.duration - 0.6)); s.stop(t + att + o.dec * 7 + 0.05);
    }
    function tone(t, o) {
      const os = ctx.createOscillator(); os.type = o.type || 'sine';
      os.frequency.setValueAtTime(o.f, t);
      if (o.f1) os.frequency.exponentialRampToValueAtTime(o.f1, t + (o.fdur || 0.1));
      const gn = g(0), p = pan(o.pan || 0), att = o.att || 0.004;
      chain(os, gn, p, o.dest || sfx); send(p, o.rv || 0);
      env(gn, t, o.peak, att, o.dec);
      os.start(t); os.stop(t + att + o.dec * 7 + 0.05);
      return os;
    }
    const bubbles = (t, n, k, p, lo = 450, hi = 1300) => { for (let i = 0; i < n; i++) { const f = rr(lo, hi); tone(t + Math.random() * 0.09 * Math.sqrt(n), { f, f1: f * rr(1.4, 2), fdur: 0.03, peak: 0.03 * k, dec: 0.022, pan: p }); } };

    const EV = {
      step(t, k, p, surf) {
        if (surf === 'water') {
          noise(t, { f: 800, f1: 2000, fdur: 0.05, q: 1.1, peak: 0.2 * k, dec: 0.05, pan: p, rv: 0.08 });
          noise(t + 0.008, { buf: 'pink', type: 'lowpass', f: 650, peak: 0.16 * k, dec: 0.06, pan: p });
          bubbles(t + 0.02, 2, k, p);
        } else if (surf === 'grass') {
          noise(t, { f: 3300, q: 0.8, peak: 0.09 * k, dec: 0.05, pan: p });
          noise(t, { buf: 'pink', type: 'lowpass', f: 360, peak: 0.2 * k, dec: 0.03, pan: p });
        } else {
          noise(t, { buf: 'patter', f: 1700, q: 0.7, peak: 0.15 * k, dec: 0.045, pan: p });
          noise(t, { buf: 'pink', type: 'lowpass', f: 300, peak: 0.22 * k, dec: 0.03, pan: p });
        }
      },
      stroke(t, k, p) {
        noise(t, { buf: 'pink', type: 'bandpass', f: 500, f1: 1100, fdur: 0.18, q: 0.8, peak: 0.22 * k, att: 0.04, dec: 0.12, pan: p, rv: 0.1 });
        bubbles(t + 0.08, 3, k * 0.8, p);
      },
      whoosh(t, k, p, hi) {
        // 剑风：带通扫上去再落下，出剑那一下带一点金属的“铮”
        noise(t, { buf: 'pink', f: 520, f1: hi ? 2600 : 2100, fdur: 0.09, f2: 700, fdur2: 0.16, q: 1.6, peak: 1.1 * k, att: 0.035, dec: 0.08, pan: p, rv: 0.12 });
        noise(t + 0.02, { f: 5200, q: 2, peak: 0.16 * k, att: 0.03, dec: 0.05, pan: p });
        for (const [f, a] of [[2380, 1], [3170, 0.7], [4760, 0.45], [6220, 0.3]]) tone(t, { f: f * rr(0.99, 1.01), peak: 0.022 * a * k, dec: 0.16, pan: p, rv: 0.25 });
      },
      cut(t, k, p) { for (let i = 0; i < 3; i++) noise(t + i * 0.018 + Math.random() * 0.01, { type: 'highpass', f: 2800, peak: 0.12 * k, dec: 0.012, pan: p }); },
      rise(t, k, p, dur) {
        // 起跳蓄力：一声上扬的风声，加一道越来越亮的颤音
        noise(t, { buf: 'pink', f: 400, f1: 1800, fdur: dur, q: 1.2, peak: 0.5 * k, att: dur * 0.7, dec: 0.05, pan: p });
        const o = tone(t, { type: 'triangle', f: 330, f1: 990, fdur: dur, peak: 0.09 * k, att: dur * 0.9, dec: 0.03, pan: p, rv: 0.4 });
        const vib = ctx.createOscillator(), vd = g(14); vib.frequency.value = 11; chain(vib, vd, o.frequency); vib.start(t); vib.stop(t + dur + 0.3);
        tone(t, { f: 1320, f1: 2640, fdur: dur, peak: 0.032 * k, att: dur * 0.9, dec: 0.03, pan: p, rv: 0.5 });
        noise(t + dur * 0.4, { f: 3000, f1: 8000, fdur: dur * 0.6, q: 4, peak: 0.2 * k, att: dur * 0.55, dec: 0.03, pan: p, rv: 0.3 });
      },
      chargeFull(t, k, p) {
        // 蓄满：清亮的一声“叮”，尾巴上一颗更高的亮音
        tone(t, { f: 2093, peak: 0.14 * k, att: 0.002, dec: 0.5, pan: p, rv: 0.8 });
        tone(t, { f: 2093 * 2.76, peak: 0.04 * k, att: 0.001, dec: 0.16, pan: p, rv: 0.6 });
        tone(t + 0.08, { f: 3136, peak: 0.07 * k, dec: 0.45, pan: p + 0.2, rv: 0.9 });
        noise(t, { f: 5000, f1: 9000, fdur: 0.2, q: 2, peak: 0.18 * k, att: 0.01, dec: 0.08, pan: p, rv: 0.5 });
      },
      bigSlam(t, k, p) {
        // 蓄力跳劈落地：比普通砸地多一记更深的轰，和一道往外散开的气浪
        duck(t, 0.35, 0.15, 0.5);
        tone(t, { f: 88, f1: 27, fdur: 0.6, peak: 0.7 * k, att: 0.003, dec: 0.45, pan: 0 });
        noise(t + 0.01, { buf: 'pink', f: 2600, f1: 260, fdur: 0.7, q: 0.8, peak: 0.55 * k, att: 0.006, dec: 0.32, pan: p, rv: 0.8 });
        tone(t, { f: 1046, peak: 0.04 * k, dec: 0.5, pan: p, rv: 0.9 });
      },
      slam(t, k, p, wet) {
        // 砸地：沉闷的低频一顿 + 土石的碎响 + 远远的回声
        tone(t, { f: 120, f1: 34, fdur: 0.32, peak: 0.95 * k, att: 0.002, dec: 0.22, pan: p * 0.3 });
        tone(t, { f: 62, f1: 30, fdur: 0.5, peak: 0.6 * k, att: 0.01, dec: 0.4, pan: 0 });
        noise(t, { buf: 'pink', type: 'lowpass', f: 1400, f1: 300, fdur: 0.4, peak: 0.85 * k, dec: 0.22, pan: p, rv: 0.6 });
        noise(t, { type: 'highpass', f: 2200, peak: 0.35 * k, dec: 0.035, pan: p });
        if (wet) { noise(t + 0.02, { f: 1600, f1: 500, fdur: 0.5, q: 0.7, peak: 0.6 * k, att: 0.01, dec: 0.25, pan: p, rv: 0.3 }); bubbles(t + 0.08, 10, k * 1.4, p); }
        else noise(t + 0.03, { buf: 'patter', f: 2200, q: 0.6, peak: 2.4 * k, att: 0.01, dec: 0.28, pan: p });
      },
      splash(t, k, p) {
        noise(t, { f: 1300, f1: 600, fdur: 0.3, q: 0.8, peak: 0.3 * k, att: 0.006, dec: 0.12, pan: p, rv: 0.15 });
        bubbles(t + 0.04, 4, k, p);
      },
      plop(t, k, p) {
        const f = rr(260, 340); tone(t, { f, f1: f * 3, fdur: 0.06, peak: 0.16 * k, dec: 0.05, pan: p, rv: 0.25 });
        noise(t, { f: 1500, q: 1, peak: 0.08 * k, dec: 0.03, pan: p });
        bubbles(t + 0.05, 3, k, p);
      },
      foeHit(t, k, p) {
        const f = rr(380, 460); tone(t, { f, f1: f * 0.5, fdur: 0.14, peak: 0.19 * k, dec: 0.09, pan: p });
        noise(t, { buf: 'pink', f: 900, q: 1.2, peak: 0.21 * k, dec: 0.05, pan: p });
      },
      foePoof(t, k, p) {
        tone(t, { f: 620, f1: 1500, fdur: 0.06, peak: 0.13 * k, dec: 0.05, pan: p });
        noise(t, { buf: 'pink', type: 'lowpass', f: 2400, peak: 0.24 * k, dec: 0.12, pan: p, rv: 0.3 });
        for (let i = 0; i < 5; i++) tone(t + 0.05 + i * rr(0.03, 0.06), { f: rr(1800, 3600), peak: 0.035 * k, dec: 0.12, pan: p + rr(-0.2, 0.2), rv: 0.6 });
      },
      foeHop(t, k, p) { const f = rr(210, 260); tone(t, { f, f1: f * 1.6, fdur: 0.07, peak: 0.08 * k, dec: 0.05, pan: p }); },
      foeLand(t, k, p, wet) { if (wet) { noise(t, { f: 1000, q: 1, peak: 0.08 * k, dec: 0.04, pan: p }); bubbles(t, 1, k * 0.6, p); } else noise(t, { buf: 'pink', type: 'lowpass', f: 420, peak: 0.12 * k, dec: 0.03, pan: p }); },
      bump(t, k, p) {
        tone(t, { f: 160, f1: 60, fdur: 0.1, peak: 0.22 * k, dec: 0.07, pan: p });
        noise(t, { buf: 'pink', type: 'lowpass', f: 700, peak: 0.17 * k, dec: 0.05, pan: p });
      },
      slide(t, k, p, wet) { noise(t, { buf: 'pink', f: wet ? 700 : 1500, f1: wet ? 1400 : 3000, fdur: 0.15, q: 0.9, peak: 0.25 * k, att: 0.02, dec: 0.1, pan: p }); if (wet) bubbles(t + 0.05, 4, k, p); },
      puff(t, k, p) { noise(t, { buf: 'pink', type: 'highpass', f: 1800, peak: 0.1 * k, att: 0.03, dec: 0.18, pan: p, rv: 0.3 }); },
      bird(t, k, p) {
        // 鸟：几声上下滑的短哨
        const base = rr(2600, 4200), n = 2 + ((Math.random() * 4) | 0);
        for (let i = 0; i < n; i++) { const f = base * rr(0.85, 1.15); tone(t + i * rr(0.09, 0.16), { f, f1: f * rr(0.7, 1.4), fdur: 0.06, peak: 0.03 * k, att: 0.01, dec: 0.035, pan: p, rv: 0.45 }); }
      },
      callBird(t, k, p) { const f = rr(1500, 1900); tone(t, { f, f1: f * 0.62, fdur: 0.42, peak: 0.028 * k, att: 0.05, dec: 0.2, pan: p, rv: 0.8 }); tone(t + 0.55, { f: f * 1.06, f1: f * 0.66, fdur: 0.36, peak: 0.022 * k, att: 0.05, dec: 0.18, pan: p, rv: 0.8 }); },
      // ---------- 心魔战 ----------
      parry(t, k, p, n) {
        // 完美格挡：一记脆响，金属长鸣带混响，底下垫一记沉的，尾巴上两颗亮音；连着格挡音一次比一次高
        const f = 1760 * Math.pow(2, Math.min(n || 0, 5) / 12);
        duck(t, 0.25, 0.18, 0.35);
        noise(t, { type: 'highpass', f: 3800, peak: 0.85 * k, att: 0.001, dec: 0.01, pan: p });
        noise(t, { f: 7000, f1: 2600, fdur: 0.22, q: 1.4, peak: 0.3 * k, att: 0.002, dec: 0.09, pan: p, rv: 0.4 });
        for (const [h, a, d] of [[1, 1, 0.6], [2.76, 0.5, 0.36], [5.4, 0.28, 0.2], [8.93, 0.15, 0.12], [1.5, 0.22, 0.45]]) tone(t, { f: f * h * rr(0.998, 1.002), peak: 0.1 * a * k, att: 0.001, dec: d, pan: p, rv: 0.7 });
        tone(t, { f: 150, f1: 46, fdur: 0.2, peak: 0.75 * k, att: 0.002, dec: 0.14, pan: p * 0.3 });
        noise(t, { buf: 'pink', type: 'lowpass', f: 1000, peak: 0.5 * k, dec: 0.06, pan: p });
        tone(t + 0.1, { f: f * 1.5, peak: 0.045 * k, dec: 0.28, pan: p + 0.25, rv: 0.9 });
        tone(t + 0.18, { f: f * 2, peak: 0.035 * k, dec: 0.34, pan: p - 0.25, rv: 0.9 });
      },
      block(t, k, p) {
        // 普通格挡：钝一点的“铛”，短，带一下推人的闷响
        const f = rr(560, 640);
        for (const [h, a, d] of [[1, 1, 0.12], [2.32, 0.6, 0.08], [3.9, 0.35, 0.05]]) tone(t, { f: f * h, peak: 0.12 * a * k, att: 0.001, dec: d, pan: p, rv: 0.3 });
        noise(t, { f: 1600, q: 0.9, peak: 0.45 * k, att: 0.001, dec: 0.035, pan: p });
        tone(t, { f: 120, f1: 55, fdur: 0.12, peak: 0.45 * k, dec: 0.08, pan: p });
      },
      deflect(t, k, p) {
        // 心魔把剑弹开：亮而短的一声
        const f = rr(1150, 1300);
        for (const [h, a, d] of [[1, 1, 0.16], [2.76, 0.45, 0.1], [5.4, 0.2, 0.06]]) tone(t, { f: f * h, peak: 0.07 * a * k, att: 0.001, dec: d, pan: p, rv: 0.45 });
        noise(t, { type: 'highpass', f: 3000, peak: 0.35 * k, att: 0.001, dec: 0.012, pan: p });
        tone(t, { f: 130, f1: 60, fdur: 0.1, peak: 0.35 * k, dec: 0.06, pan: p });
      },
      guard(t, k, p) { noise(t, { buf: 'pink', f: 900, f1: 2200, fdur: 0.06, q: 1.2, peak: 0.16 * k, att: 0.01, dec: 0.03, pan: p }); tone(t + 0.03, { f: 3100, peak: 0.012 * k, dec: 0.05, pan: p }); },
      hurt(t, k, p) {
        // 挨了一刀：闷响 + 企鹅短短地叫一声
        tone(t, { f: 190, f1: 70, fdur: 0.12, peak: 0.6 * k, att: 0.002, dec: 0.08, pan: p });
        noise(t, { buf: 'pink', type: 'lowpass', f: 1500, peak: 0.55 * k, dec: 0.06, pan: p });
        noise(t, { f: 2600, f1: 900, fdur: 0.1, q: 1.3, peak: 0.3 * k, dec: 0.05, pan: p });
        const o = tone(t + 0.04, { type: 'triangle', f: 820, f1: 1250, fdur: 0.05, peak: 0.05 * k, att: 0.01, dec: 0.05, pan: p });
        o.frequency.exponentialRampToValueAtTime(620, t + 0.2);
      },
      bossCharge(t, k, p, dur) {
        // 心魔蓄力：低沉的嗡声一路往上拧，越来越亮，夹着细碎的噼啪
        const o = ctx.createOscillator(), o2 = ctx.createOscillator(), lp = flt('lowpass', 180, 2.5), gn = g(0), pn = pan(p);
        o.type = o2.type = 'sawtooth'; o.frequency.setValueAtTime(55, t); o.frequency.exponentialRampToValueAtTime(98, t + dur); o2.frequency.setValueAtTime(55.6, t); o2.frequency.exponentialRampToValueAtTime(99.2, t + dur);
        lp.frequency.setValueAtTime(160, t); lp.frequency.exponentialRampToValueAtTime(1500, t + dur);
        o.connect(lp); o2.connect(lp); chain(lp, gn, pn, sfx); send(pn, 0.25);
        gn.gain.setValueAtTime(0, t); gn.gain.linearRampToValueAtTime(0.04 * k, t + dur * 0.92); gn.gain.setTargetAtTime(0, t + dur, 0.03);
        o.start(t); o2.start(t); o.stop(t + dur + 0.3); o2.stop(t + dur + 0.3);
        const w = tone(t, { f: 900, f1: 2100, fdur: dur, peak: 0.012 * k, att: dur * 0.9, dec: 0.03, pan: p, rv: 0.4 });
        const vib = ctx.createOscillator(), vd = g(30); vib.frequency.value = 13; chain(vib, vd, w.frequency); vib.start(t); vib.stop(t + dur + 0.3);
        noise(t + dur * 0.3, { buf: 'patter', type: 'highpass', f: 2600, peak: 0.07 * k, att: dur * 0.6, dec: 0.03, pan: p });
      },
      bossSwing(t, k, p) {
        // 心魔挥剑：比侠客的剑风更沉更暗
        noise(t, { buf: 'pink', f: 300, f1: 1500, fdur: 0.07, f2: 380, fdur2: 0.2, q: 1.3, peak: 0.9 * k, att: 0.02, dec: 0.1, pan: p, rv: 0.2 });
        tone(t, { f: 110, f1: 48, fdur: 0.18, peak: 0.28 * k, att: 0.01, dec: 0.1, pan: p });
        noise(t + 0.01, { f: 4200, q: 1.5, peak: 0.12 * k, att: 0.02, dec: 0.05, pan: p });
      },
      bossHit(t, k, p, big) {
        // 砍中心魔：利刃入肉的嘶一声 + 闷响 + 黑雾散开的沙沙声
        noise(t, { f: 3200, f1: 900, fdur: 0.09, q: 1.1, peak: 0.45 * k, att: 0.002, dec: 0.05, pan: p });
        tone(t, { f: big ? 95 : 130, f1: 45, fdur: 0.16, peak: (big ? 0.8 : 0.5) * k, att: 0.002, dec: big ? 0.16 : 0.09, pan: p });
        noise(t + 0.02, { buf: 'pink', type: 'lowpass', f: 1800, peak: 0.3 * k, att: 0.01, dec: 0.1, pan: p, rv: 0.3 });
        if (big) noise(t, { type: 'highpass', f: 2500, peak: 0.6 * k, att: 0.001, dec: 0.02, pan: p });
      },
      bossStep(t, k, p) {
        noise(t, { buf: 'pink', type: 'lowpass', f: 480, peak: 0.36 * k, dec: 0.05, pan: p });
        noise(t + 0.01, { f: 900, f1: 1800, fdur: 0.05, q: 1, peak: 0.16 * k, dec: 0.05, pan: p, rv: 0.1 });
        bubbles(t + 0.03, 2, k, p, 300, 800);
      },
      roar(t, k, p) {
        // 心魔醒来 / 动怒：几支走调的锯齿波在低通里张开又合上，底下一记重鼓
        const lp = flt('lowpass', 260, 3), gn = g(0), pn = pan(p);
        chain(lp, gn, pn, sfx); send(pn, 0.6);
        for (const f of [66, 66.9, 99.5, 132.4]) { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(f * 1.12, t); o.frequency.exponentialRampToValueAtTime(f * 0.86, t + 1.3); o.connect(lp); o.start(t); o.stop(t + 1.8); }
        lp.frequency.setValueAtTime(240, t); lp.frequency.exponentialRampToValueAtTime(2200, t + 0.35); lp.frequency.exponentialRampToValueAtTime(300, t + 1.4);
        gn.gain.setValueAtTime(0, t); gn.gain.linearRampToValueAtTime(0.16 * k, t + 0.18); gn.gain.setTargetAtTime(0, t + 0.9, 0.22);
        noise(t, { buf: 'pink', f: 500, f1: 1400, fdur: 0.4, f2: 400, fdur2: 0.8, q: 0.8, peak: 0.4 * k, att: 0.15, dec: 0.35, pan: p, rv: 0.5 });
        tone(t, { f: 90, f1: 32, fdur: 0.6, peak: 0.8 * k, att: 0.004, dec: 0.4, pan: 0 });
      },
      danger(t, k, p) {
        // 危：一声刺耳的小二度
        duck(t, 0.55, 0.1, 0.3);
        for (const f of [622, 659]) { const o = tone(t, { type: 'sawtooth', f, peak: 0.05 * k, att: 0.004, dec: 0.14, pan: p, rv: 0.4 }); o.detune.value = rr(-6, 6); }
        tone(t, { f: 70, f1: 40, fdur: 0.3, peak: 0.6 * k, dec: 0.2, pan: 0 });
      },
      nova(t, k, p) {
        EV.slam(t, k * 0.9, p, true);
        noise(t, { f: 5200, f1: 1600, fdur: 0.6, q: 0.7, peak: 0.45 * k, att: 0.01, dec: 0.25, pan: p, rv: 0.5 });
      },
      bossDown(t, k, p) {
        // 心魔散去：一记沉重的落地，黑雾往上卷，最后一串明亮的和弦
        duck(t, 0.2, 1.2, 1.2);
        tone(t, { f: 85, f1: 28, fdur: 0.9, peak: 0.9 * k, att: 0.003, dec: 0.6, pan: 0 });
        noise(t, { buf: 'pink', f: 260, f1: 3800, fdur: 1.6, q: 0.9, peak: 0.5 * k, att: 1.2, dec: 0.4, pan: p, rv: 0.6 });
        [69, 73, 76, 81, 85, 88].forEach((m, i) => tone(t + 1.3 + i * 0.11, { f: 440 * Math.pow(2, (m - 69) / 12), peak: 0.06 * k, att: 0.004, dec: 0.9, pan: (i % 2 ? 0.3 : -0.3), rv: 0.9 }));
      },
      frog(t, k, p) {
        // 蛙：锯齿波过带通，一串快速开合
        const o = ctx.createOscillator(), f = flt('bandpass', rr(380, 520), 2.5), gn = g(0), pn = pan(p), n = 4 + ((Math.random() * 4) | 0);
        o.type = 'sawtooth'; o.frequency.value = rr(95, 135);
        chain(o, f, gn, pn, amb); send(pn, 0.5);
        for (let i = 0; i < n; i++) { const s = t + i * 0.045; gn.gain.setValueAtTime(0, s); gn.gain.linearRampToValueAtTime(0.05 * k, s + 0.008); gn.gain.setTargetAtTime(0, s + 0.012, 0.012); }
        o.start(t); o.stop(t + n * 0.045 + 0.2);
      },
      // 合拍击中：Slap Bass 弹挑 + 明亮和弦点缀，连击越高音越亮
      beatHit(t, k, p, combo = 1) {
        const sc = [48, 51, 53, 55, 58, 60, 63, 67];
        const m = sc[Math.min(sc.length - 1, (combo - 1) % sc.length)];
        const f = 440 * Math.pow(2, (m - 69) / 12);
        tone(t, { type: 'triangle', f: f * 1.04, f1: f, fdur: 0.035, peak: 0.28 * k, att: 0.002, dec: 0.14, pan: p, dest: sfx });
        tone(t, { type: 'sawtooth', f: f * 2, peak: 0.12 * k, att: 0.002, dec: 0.08, lp: 2800 + Math.min(combo, 6) * 400, pan: p, dest: sfx });
        noise(t, { type: 'bandpass', f: 3400, q: 1.8, peak: 0.14 * k, att: 0.001, dec: 0.028, pan: p, dest: sfx });
      },
      // 合拍弹反：清脆钹声 + 温暖铜管和弦
      beatParry(t, k, p) {
        for (const m of [60, 67, 72, 75]) {
          const f = 440 * Math.pow(2, (m - 69) / 12);
          tone(t, { type: 'triangle', f, peak: 0.09 * k, att: 0.004, dec: 0.26, pan: p, rv: 0.45, dest: sfx });
        }
        noise(t, { type: 'highpass', f: 5200, peak: 0.18 * k, att: 0.002, dec: 0.22, pan: p, rv: 0.5, dest: sfx });
      },
    };

    // ---------- 配乐：五声音阶上稀疏地拨几下，像远处有人弹琴 ----------
    const MU = { next: 0, i: 0, deg: 6, bar: 0, kind: '' };
    const SCALE = { pond: [62, 64, 66, 69, 71], marsh: [57, 60, 62, 64, 67] };
    const ACC = [0.9, 0.12, 0.42, 0.16, 0.7, 0.12, 0.36, 0.22];
    const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
    function pluck(t, m, v, p) {
      const f = hz(m);
      [[1, 1, 1.4], [2, 0.32, 0.7], [3, 0.12, 0.4], [4.03, 0.05, 0.25]].forEach(([h, a, d]) => {
        const o = tone(t, { f: f * h * 1.01, f1: f * h, fdur: 0.06, peak: 0.09 * v * a, att: 0.003, dec: d * (m > 70 ? 0.7 : 1), pan: p, dest: mus });
        o.detune.value = rr(-4, 4);
      });
      noise(t, { type: 'highpass', f: 2500, peak: 0.012 * v, dec: 0.01, pan: p, dest: mus });
    }
    function drone(t, m, dur) {
      for (const [h, a] of [[1, 1], [1.5, 0.5], [2, 0.3]]) tone(t, { f: hz(m - 24) * h, peak: 0.022 * a, att: dur * 0.4, dec: dur * 0.35, pan: h === 1.5 ? 0.3 : -0.2, dest: mus });
    }
    function drum(t, v, lo) {
      tone(t, { f: lo ? 92 : 140, f1: lo ? 42 : 70, fdur: 0.12, peak: 0.22 * v, att: 0.002, dec: lo ? 0.16 : 0.08, dest: mus });
      noise(t, { buf: 'pink', type: 'lowpass', f: lo ? 380 : 900, peak: 0.11 * v, dec: 0.04, dest: mus });
    }
    function fight(t, kind) {
      // 心魔战：一拍一拍逼近的鼓，底下压着小调的低音，二阶段加快、加碎拍
      const two = kind === 'boss2', step = two ? 0.19 : 0.22, sc = [57, 60, 62, 63, 67];
      if (MU.kind !== kind) { MU.kind = kind; MU.next = t + 0.05; MU.i = 0; MU.bar = 0; }
      if (MU.next < t - 0.2) MU.next = t + 0.05;
      while (MU.next < t + 0.3) {
        const s = MU.i % 16, nt = MU.next;
        if (s === 0) { MU.bar++; if (MU.bar % 2 === 1) drone(nt, [45, 45, 46, 43][(MU.bar >> 1) % 4] + 12, step * 32); }
        if (s === 0 || s === 6 || s === 10) drum(nt, s ? 0.8 : 1, true);
        else if (s === 12 || (two && (s === 3 || s === 14))) drum(nt, 0.55, false);
        if (two && s % 2 === 1) noise(nt, { type: 'highpass', f: 6000, peak: 0.02, dec: 0.012, dest: mus });
        if ((s === 2 || s === 8 || s === 13) && Math.random() < 0.7) {
          MU.deg = clamp(MU.deg + [-2, -1, 1, 2][(Math.random() * 4) | 0], 0, 9);
          pluck(nt, sc[MU.deg % 5] + 12 * Math.floor(MU.deg / 5) - 12, 0.75, rr(-0.3, 0.3));
        }
        MU.i++; MU.next += step;
      }
    }
    function music(t, kind) {
      if (kind === 'boss1' || kind === 'boss2') { fight(t, kind); return; }
      const marsh = kind === 'marsh', step = marsh ? 0.5 : 0.42, sc = SCALE[marsh ? 'marsh' : 'pond'];
      if (MU.kind !== kind) { MU.kind = kind; MU.next = t + 1.5; MU.i = 0; MU.bar = 0; }
      if (MU.next < t - 0.2) MU.next = t + 0.05;
      while (MU.next < t + 0.3) {
        const s = MU.i % 8, nt = MU.next;
        if (s === 0) { MU.bar++; if (MU.bar % 4 === 1) drone(nt, sc[[0, 3, 4, 0][(MU.bar >> 2) % 4]], step * 32); }
        const dens = MU.bar % 4 === 0 ? 0.3 : 0.62;
        if (Math.random() < ACC[s] * dens) {
          MU.deg = clamp(MU.deg + [-2, -1, -1, 1, 1, 2, 0][(Math.random() * 7) | 0], 2, 12);
          const m = sc[MU.deg % 5] + 12 * Math.floor(MU.deg / 5) - 12;
          const v = (0.65 + 0.35 * ACC[s]) * rr(0.8, 1);
          pluck(nt + rr(0, 0.015), m, v, rr(-0.35, 0.35));
          if (s === 0 && Math.random() < 0.35) pluck(nt + 0.02, m - 12, v * 0.6, 0);
        }
        MU.i++; MU.next += step;
      }
    }

    // ---------- 律动配乐引擎：加载真实录音室 MP3 乐段循环 + 动作能量动态滤波叠轨 + 精确节拍时钟 ----------
    const GROOVES = {
      funk: { url: 'assets/audio/groove-funk.mp3', bpm: 108, beats: 12, label: 'Funk 108' },
      reggae: { url: 'assets/audio/groove-reggae.mp3', bpm: 72, beats: 16, label: 'Reggae 72' },
      rock: { url: 'assets/audio/groove-rock.mp3', bpm: 128, beats: 16, label: 'Rock 128' },
    };
    const grLP = flt('lowpass', 1800, 0.7), grG = g(0);
    chain(grLP, grG, mus);
    const GR = { bufs: {}, loading: {}, cur: null, src: null, startT: ctx.currentTime, style: 'funk', ready: false };
    function resolveUrl(u) { return (window.PX_ASSETS && window.PX_ASSETS[u]) || u; }
    function loadGroove(key) {
      if (GR.bufs[key] || GR.loading[key] || !GROOVES[key]) return;
      GR.loading[key] = true;
      fetch(resolveUrl(GROOVES[key].url))
        .then((res) => (res.ok ? res.arrayBuffer() : Promise.reject(new Error('HTTP ' + res.status))))
        .then((ab) => ctx.decodeAudioData(ab))
        .then((buf) => { GR.bufs[key] = buf; GR.ready = true; })
        .catch(() => { GR.loading[key] = false; });
    }
    ['funk', 'reggae', 'rock'].forEach(loadGroove);
    function switchGroove(key, t) {
      if (GR.cur === key && GR.src) return;
      const buf = GR.bufs[key];
      if (!buf) { loadGroove(key); return; }
      if (GR.src) { try { GR.src.stop(t + 0.05); } catch (e) { /* 已停 */ } GR.src = null; }
      const src = ctx.createBufferSource();
      src.buffer = buf; src.loop = true; src.loopStart = 0; src.loopEnd = buf.duration;
      src.connect(grLP);
      src.start(t);
      GR.src = src; GR.cur = key; GR.startT = t; GR.style = key;
    }

    // ---------- 每帧：把游戏状态换成各层音量 ----------
    const R = { ctx, out, EV, GROOVES, GR, chargeEnd: 0, birdT: 3, frogT: 2, callT: 6 };
    R.fade = (v, t, tau = 0.25) => { last.delete(out.gain); set(out.gain, v, t, tau); };
    R.beat = () => {
      const key = GR.cur || GR.style || A.style || 'funk';
      const g0 = GROOVES[key] || GROOVES.funk;
      const el = Math.max(0, ctx.currentTime - GR.startT);
      const bPos = (el * g0.bpm) / 60;
      const phase = bPos % 1;
      const dist = Math.min(phase, 1 - phase);
      return { bpm: g0.bpm, label: g0.label, style: key, phase, dist, onBeat: dist < 0.22, perfect: dist < 0.12, pulse: Math.pow(Math.max(0, 1 - phase * 2.4), 2), idx: Math.floor(bPos) };
    };
    R.update = (s, t) => {
      const w = s.wind, wl = (0.05 + 0.1 * w + 0.06 * w * w) * (s.marsh ? 1.2 : 1);
      set(wG.gain, wl, t); set(gustD.gain, wl * 0.55, t); set(wLP.frequency, 260 + 360 * w, t, 0.3);
      const leaf = s.marsh ? 1.7 : 0.35 + 0.65 * s.grass;
      const rl = (0.014 + 0.036 * w) * leaf * (1 + 0.6 * s.rain);
      set(rG.gain, rl, t); set(flutD.gain, rl * 0.6, t); set(rBP.frequency, s.marsh ? 2800 : 3800, t, 0.5);
      set(cG.gain, s.marsh ? 0.05 * w : 0, t);
      const wat = s.marsh ? 0.75 : s.water;
      set(bG.gain, 0.05 * wat, t, 0.4); set(lapG.gain, 0.11 * wat, t, 0.4); set(lapD.gain, 0.06 * wat, t, 0.4);
      set(rnG.gain, 0.09 * s.rain, t, 0.5); set(pG.gain, 0.14 * s.rain, t, 0.5); set(rmG.gain, 0.16 * s.rain, t, 0.5);
      const mv = sat(s.speed / 3);
      set(mvG.gain, s.wade * mv * 0.07 + (s.slideWet ? s.slide * 0.22 : 0) + s.swim * mv * 0.06, t, 0.06);
      set(mvBG.gain, s.wade * mv * 0.12 + (s.slideWet ? s.slide * 0.25 : 0), t, 0.06);
      set(mvHG.gain, s.slideWet ? 0 : s.slide * 0.1, t, 0.06);
      set(mvBP.frequency, s.slideWet ? 1000 : 750, t, 0.1);
      const ch = s.charge || 0, con = ch > 0 ? 1 : 0, cf = 196 * Math.pow(2, ch * 1.4);
      set(chG.gain, con * (0.008 + 0.016 * ch), t, 0.04); set(chNG.gain, con * 0.03 * ch, t, 0.05);
      set(chO[0].frequency, cf, t, 0.04); set(chO[1].frequency, cf * 1.503, t, 0.04);
      set(chT.frequency, 5 + 11 * ch, t, 0.05); set(chTD.gain, 0.15 + 0.35 * ch, t, 0.05);
      set(chN.frequency, 1800 + 4200 * ch, t, 0.05); set(chLP.frequency, 900 + 2200 * ch, t, 0.05);
      const ck = s.marsh ? 0.012 : 0.008 * s.dusk;
      set(crk[0].gain, ck * (1 - s.rain), t, 0.6); set(crk[1].gain, ck * 0.8 * (1 - s.rain), t, 0.6);
      set(mus.gain, A.music ? 1 : 0, t, 0.35);
      const wantStyle = s.fight ? 'rock' : (A.style === 'reggae' ? 'reggae' : 'funk');
      GR.style = wantStyle;
      if (A.music) {
        if (GR.bufs[wantStyle]) {
          switchGroove(wantStyle, t);
          // 动作叠轨：平时温润低通（鼓+贝斯底轨），连击/战斗能量上来后推开高频，全频段乐器燃起来
          const en = clamp(s.energy || 0, 0, 1);
          const bright = s.fight ? 0.72 + 0.28 * en : 0.15 + 0.85 * en;
          set(grLP.frequency, 1400 + bright * 14600, t, 0.22);
          set(grG.gain, 0.38 + bright * 0.42, t, 0.2);
        } else {
          set(grG.gain, 0, t, 0.1);
          music(t, s.fight ? 'boss' + s.fight : s.marsh ? 'marsh' : 'pond');
        }
      } else {
        set(grG.gain, 0, t, 0.2);
      }
      // 零星的鸟叫、蛙鸣
      const dt = clamp(t - (R.t || t), 0, 0.2); R.t = t;
      R.birdT -= dt; R.frogT -= dt; R.callT -= dt;
      if (!s.marsh && R.birdT < 0) { R.birdT = rr(3, 9); if (s.rain < 0.5) EV.bird(t + 0.05, 1 - s.dusk * 0.7, rr(-0.8, 0.8)); }
      if (s.marsh && R.frogT < 0) { R.frogT = rr(2.5, 8); EV.frog(t + 0.05, rr(0.5, 1), rr(-0.8, 0.8)); }
      if (s.marsh && R.callT < 0) { R.callT = rr(9, 18); EV.callBird(t + 0.05, rr(0.6, 1), rr(-0.7, 0.7)); }
    };
    return R;
  }

  // ---------- 对外接口 ----------
  A.style = 'funk';
  A.setStyle = (st) => { A.style = st === 'reggae' ? 'reggae' : 'funk'; };
  A.beat = () => {
    if (A.R && A.ctx && A.ctx.state === 'running') return A.R.beat();
    const bpm = A.style === 'reggae' ? 72 : 108;
    const bPos = (performance.now() / 1000) * bpm / 60;
    const phase = bPos % 1, dist = Math.min(phase, 1 - phase);
    return { bpm, label: A.style === 'reggae' ? 'Reggae 72' : 'Funk 108', style: A.style, phase, dist, onBeat: dist < 0.22, perfect: dist < 0.12, pulse: Math.pow(Math.max(0, 1 - phase * 2.4), 2), idx: Math.floor(bPos) };
  };
  const want = () => A.unlocked && A.on && A.vol > 0 && !document.hidden;
  function refresh(tau) {
    const c = A.ctx; if (!c || !A.R) return;
    if (want()) { if (c.state !== 'running') c.resume().catch(() => {}); A.R.fade(A.vol * 1.1, c.currentTime, tau || 0.3); }
    else { A.R.fade(0, c.currentTime, 0.05); }
  }
  A.unlock = () => {
    if (!A.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try { A.ctx = new AC({ latencyHint: 'interactive' }); A.R = build(A.ctx); } catch (e) { console.warn('没有声音', e); A.ctx = null; A.R = null; return; }
    }
    A.unlocked = true; refresh(0.6);
  };
  ['pointerdown', 'keydown', 'touchend'].forEach((k) => addEventListener(k, A.unlock, { capture: true, passive: true }));
  document.addEventListener('visibilitychange', () => refresh(0.2));
  A.setVol = (v) => { A.vol = v; refresh(0.1); };
  A.setOn = (on) => { A.on = on; refresh(0.1); };
  A.setMusic = (on) => { A.music = on; };
  A.listener = (x, z, rx, rz) => { A.L.x = x; A.L.z = z; A.L.rx = rx; A.L.rz = rz; };
  A.update = (s) => { if (A.R && A.ctx.state === 'running') A.R.update(s, A.ctx.currentTime + 0.02); };
  // 事件：带世界坐标的按离镜头远近衰减和摆位
  const gap = {};
  A.play = (name, x, z, k = 1, ...rest) => {
    if (!A.R || A.ctx.state !== 'running' || !A.on) return;
    const t = A.ctx.currentTime + 0.01;
    if (gap[name] && t - gap[name] < 0.03) return;
    gap[name] = t;
    let p = 0, att = 1;
    if (x !== undefined && x !== null) {
      const L = A.L, dx = x - L.x, dz = z - L.z, d = Math.hypot(dx, dz);
      att = 1 / (1 + Math.max(0, d - 3) / 5); p = clamp((dx * L.rx + dz * L.rz) / (d + 4), -0.8, 0.8);
    }
    if (att < 0.08) return;
    A.R.EV[name](t, k * att, p, ...rest);
  };
  A.build = build;   // 离线渲染自检用
  return A;
})();
