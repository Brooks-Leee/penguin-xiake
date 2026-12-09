'use strict';
/* 火箭飞鼠：声音全部现场合成——风声随速度、贴地颤音、火箭轰鸣、金币五声音阶越吃越高、穿环和弦 */
const Sfx = (() => {
  function create() {
    let ac = null, out, comp, on = true;
    const L = {};   // 持续音的节点
    let noise = null;

    function init() {
      if (ac) return;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      ac = new AC();
      comp = ac.createDynamicsCompressor(); comp.threshold.value = -16; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.2;
      out = ac.createGain(); out.gain.value = on ? 0.9 : 0;
      out.connect(comp); comp.connect(ac.destination);
      // 两秒白噪声循环
      noise = ac.createBuffer(2, ac.sampleRate * 2, ac.sampleRate);
      for (let c = 0; c < 2; c++) { const d = noise.getChannelData(c); let b = 0; for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; b = (b + 0.02 * w) / 1.02; d[i] = c === 0 ? w : b * 3.5; } }
      const src = (ch) => { const s = ac.createBufferSource(); s.buffer = noise; s.loop = true; s.loopStart = Math.random(); s.start(0, Math.random() * 1.5); return s; };
      const pan = ac.createStereoPanner ? ac.createStereoPanner() : ac.createGain();
      pan.connect(out); L.pan = pan;
      // 风：低沉的呼呼 + 中频的嘶嘶 + 高速时的口哨
      L.lowF = ac.createBiquadFilter(); L.lowF.type = 'lowpass'; L.lowF.frequency.value = 300;
      L.lowG = ac.createGain(); L.lowG.gain.value = 0;
      src().connect(L.lowF); L.lowF.connect(L.lowG); L.lowG.connect(pan);
      L.midF = ac.createBiquadFilter(); L.midF.type = 'bandpass'; L.midF.frequency.value = 800; L.midF.Q.value = 0.7;
      L.midG = ac.createGain(); L.midG.gain.value = 0;
      L.flut = ac.createGain(); L.flut.gain.value = 1;
      src().connect(L.midF); L.midF.connect(L.flut); L.flut.connect(L.midG); L.midG.connect(pan);
      // 贴地颤音：低频振荡调中频风声的音量
      L.lfo = ac.createOscillator(); L.lfo.frequency.value = 22; L.lfoG = ac.createGain(); L.lfoG.gain.value = 0;
      L.lfo.connect(L.lfoG); L.lfoG.connect(L.flut.gain); L.lfo.start();
      L.whF = ac.createBiquadFilter(); L.whF.type = 'bandpass'; L.whF.frequency.value = 2600; L.whF.Q.value = 9;
      L.whG = ac.createGain(); L.whG.gain.value = 0;
      src().connect(L.whF); L.whF.connect(L.whG); L.whG.connect(pan);
      // 火箭：棕噪声低通 + 锯齿波低音
      L.rkF = ac.createBiquadFilter(); L.rkF.type = 'lowpass'; L.rkF.frequency.value = 700; L.rkF.Q.value = 2;
      L.rkG = ac.createGain(); L.rkG.gain.value = 0;
      const rn = ac.createBufferSource(); rn.buffer = noise; rn.loop = true; rn.start();
      const split = ac.createChannelSplitter(2); rn.connect(split);
      const brown = ac.createGain(); split.connect(brown, 1); brown.connect(L.rkF); L.rkF.connect(L.rkG); L.rkG.connect(out);
      L.saw = ac.createOscillator(); L.saw.type = 'sawtooth'; L.saw.frequency.value = 48;
      L.sawF = ac.createBiquadFilter(); L.sawF.type = 'lowpass'; L.sawF.frequency.value = 260;
      L.sawG = ac.createGain(); L.sawG.gain.value = 0;
      L.saw.connect(L.sawF); L.sawF.connect(L.sawG); L.sawG.connect(out); L.saw.start();
    }

    function resume() { init(); if (ac && ac.state === 'suspended') ac.resume(); }
    function setOn(v) { on = v; if (out) out.gain.setTargetAtTime(v ? 0.9 : 0, ac.currentTime, 0.05); }

    // 每帧：速度、火箭、贴地、过载、坡度
    function update(s) {
      if (!ac || ac.state !== 'running') return;
      const t = ac.currentTime, k = 0.08;
      const v = clamp((s.speed - 6) / 85, 0, 1.3);
      const live = s.live ? 1 : 0.35;
      L.lowG.gain.setTargetAtTime((0.05 + 0.5 * v * v) * live, t, k);
      L.lowF.frequency.setTargetAtTime(160 + 500 * v, t, k);
      L.midG.gain.setTargetAtTime((0.015 + 0.2 * v * v + 0.12 * s.prox) * live, t, k);
      L.midF.frequency.setTargetAtTime(500 + 1600 * v + 500 * s.prox, t, k);
      L.whG.gain.setTargetAtTime(Math.max(0, v - 0.55) * 0.12 * live * (1 + 0.6 * Math.max(0, s.g - 1.5)), t, k);
      L.whF.frequency.setTargetAtTime(2000 + 2200 * v + 300 * s.g, t, k);
      L.lfoG.gain.setTargetAtTime(0.55 * s.prox, t, 0.05);
      L.lfo.frequency.setTargetAtTime(16 + 18 * v, t, 0.1);
      if (L.pan.pan) L.pan.pan.setTargetAtTime(clamp(s.bank * 0.35, -0.6, 0.6), t, 0.1);
      const rk = s.boost ? (s.super ? 1.25 : 1) : 0;
      L.rkG.gain.setTargetAtTime(rk * 0.55, t, rk ? 0.03 : 0.12);
      L.rkF.frequency.setTargetAtTime(500 + 900 * rk + 600 * v, t, 0.05);
      L.sawG.gain.setTargetAtTime(rk * 0.14, t, rk ? 0.03 : 0.15);
      L.saw.frequency.setTargetAtTime(44 + 14 * v + (s.super ? 12 : 0), t, 0.1);
    }

    // ---------- 一次性音效 ----------
    function tone(f, t0, dur, type = 'sine', vol = 0.2, f1 = null, a = 0.005) {
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = type; o.frequency.setValueAtTime(f, t0); if (f1) o.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
      g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(vol, t0 + a); g.gain.exponentialRampToValueAtTime(0.0008, t0 + dur);
      o.connect(g); g.connect(out); o.start(t0); o.stop(t0 + dur + 0.05);
    }
    function hiss(t0, dur, f0, f1, vol = 0.3, q = 1.2, type = 'bandpass') {
      const s = ac.createBufferSource(); s.buffer = noise;
      const fl = ac.createBiquadFilter(); fl.type = type; fl.Q.value = q; fl.frequency.setValueAtTime(f0, t0); fl.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
      const g = ac.createGain(); g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(vol, t0 + Math.min(0.03, dur * 0.2)); g.gain.exponentialRampToValueAtTime(0.0008, t0 + dur);
      s.connect(fl); fl.connect(g); g.connect(out); s.start(t0, Math.random()); s.stop(t0 + dur + 0.05);
    }
    const PENTA = [0, 2, 4, 7, 9];
    const note = (base, step) => base * Math.pow(2, (PENTA[((step % 5) + 5) % 5] + 12 * Math.floor(step / 5)) / 12);
    const ready = () => ac && ac.state === 'running' && on;

    function coin(streak) {
      if (!ready()) return; const t = ac.currentTime;
      const f = note(988, Math.min(streak - 1, 14));
      tone(f, t, 0.22, 'triangle', 0.13); tone(f * 2, t, 0.16, 'sine', 0.06); tone(f * 3.01, t + 0.005, 0.08, 'sine', 0.025);
    }
    function ring(type, perfect, combo) {
      if (!ready()) return; const t = ac.currentTime;
      const up = Math.min(combo || 0, 12);
      const base = 523.25 * Math.pow(2, up / 12 * 0.5);
      const ch = perfect ? [0, 4, 7, 12] : [0, 4, 7];
      ch.forEach((s, i) => tone(base * Math.pow(2, s / 12), t + i * 0.045, 0.7, 'sine', 0.11));
      tone(base * 2, t, 0.4, 'triangle', 0.04);
      hiss(t, 0.35, 3000, 900, 0.12, 0.8);
      if (type === 'boost') { hiss(t, 0.7, 260, 3800, 0.45, 0.9); tone(70, t, 0.45, 'sine', 0.5, 36); }
      if (type === 'lift') tone(320, t, 0.8, 'sine', 0.12, 980);
      if (type === 'item') [0, 4, 7, 11, 14, 19].forEach((s, i) => tone(784 * Math.pow(2, s / 12), t + 0.05 + i * 0.05, 0.3, 'triangle', 0.07));
      if (type === 'finish') [0, 4, 7, 12, 16, 19, 24].forEach((s, i) => tone(392 * Math.pow(2, s / 12), t + i * 0.08, 1.4, 'triangle', 0.1));
    }
    function chain() { if (!ready()) return; const t = ac.currentTime; [0, 7, 12].forEach((s, i) => tone(1318.5 * Math.pow(2, s / 12), t + i * 0.06, 0.35, 'sine', 0.08)); }
    function near() { if (!ready()) return; const t = ac.currentTime; hiss(t, 0.28, 600, 4200, 0.35, 1.5, 'bandpass'); }
    function prox() { if (!ready()) return; const t = ac.currentTime; tone(659, t, 0.4, 'sine', 0.08); tone(988, t + 0.07, 0.5, 'sine', 0.08); }
    function combo() { if (!ready()) return; const t = ac.currentTime; [0, 5, 9, 12].forEach((s, i) => tone(659 * Math.pow(2, s / 12), t + i * 0.04, 0.4, 'square', 0.03)); }
    function lost() { if (!ready()) return; const t = ac.currentTime; tone(392, t, 0.3, 'triangle', 0.08, 220); }
    function crash() { if (!ready()) return; const t = ac.currentTime; tone(90, t, 0.6, 'sine', 0.7, 28); hiss(t, 0.9, 1400, 120, 0.7, 0.6, 'lowpass'); hiss(t + 0.05, 0.5, 3000, 500, 0.25, 1.5); }
    function skim() { if (!ready()) return; const t = ac.currentTime; hiss(t, 0.35, 900, 300, 0.5, 2.5); tone(110, t, 0.25, 'sine', 0.3, 60); }
    function brush() { if (!ready()) return; const t = ac.currentTime; hiss(t, 0.3, 2500, 700, 0.35, 0.9); }
    function jump() { if (!ready()) return; const t = ac.currentTime; hiss(t, 1.4, 200, 1400, 0.35, 0.7); }
    function shield() { if (!ready()) return; const t = ac.currentTime; tone(1760, t, 0.6, 'sine', 0.15, 880); tone(2637, t, 0.4, 'sine', 0.07); hiss(t, 0.3, 4000, 1500, 0.2); }
    function swell() { if (!ready()) return; const t = ac.currentTime; tone(196, t, 1.6, 'sine', 0.06, 262, 0.4); }
    function click() { if (!ready()) return; tone(880, ac.currentTime, 0.08, 'triangle', 0.06); }
    // 开伞：伞包拽出的嘶声 → 伞衣兜满风的一声闷响 → 几下扑棱
    function chute() {
      if (!ready()) return; const t = ac.currentTime;
      hiss(t, 0.5, 250, 2200, 0.4, 0.9); tone(62, t + 0.45, 0.5, 'sine', 0.6, 38); hiss(t + 0.45, 0.4, 800, 180, 0.45, 0.8, 'lowpass');
      for (let i = 0; i < 6; i++) hiss(t + 0.65 + i * 0.085, 0.07, 1000, 650, 0.13 * (1 - i / 6), 2);
    }
    function splash() { if (!ready()) return; const t = ac.currentTime; hiss(t, 1.2, 3200, 280, 0.55, 0.6, 'lowpass'); tone(120, t, 0.3, 'sine', 0.3, 50); hiss(t + 0.05, 0.7, 5200, 1500, 0.22, 1.2); }
    function land() { if (!ready()) return; const t = ac.currentTime; hiss(t, 0.5, 700, 200, 0.4, 0.8, 'lowpass'); tone(85, t, 0.25, 'sine', 0.35, 50); }

    return { resume, setOn, update, coin, ring, chain, near, prox, combo, lost, crash, skim, brush, jump, shield, swell, click, chute, splash, land, get on() { return on; } };
  }
  return { create };
})();
