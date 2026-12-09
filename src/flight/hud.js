'use strict';
/* 火箭飞鼠：界面——飞行仪表、飘字、标题 / 暂停 / 结算、触屏摇杆 */
const HUD = (() => {
  const h = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
  const fmtT = (t) => { const m = Math.floor(t / 60), s = t - m * 60; return m + ':' + (s < 10 ? '0' : '') + s.toFixed(1); };
  const ITEM_ICON = { magnet: '磁', double: '×2', shield: '盾', rocket: '火' };

  function create(app, opts) {
    const root = h('div', 'hud');
    root.innerHTML = `
      <div class="hud-tl"><div class="h-time" id="hTime">0:00.0</div><div class="h-sect" id="hSect"></div></div>
      <div class="hud-tr">
        <div class="h-score"><b id="hScore">0</b><i id="hMult" class="mult">×1</i></div>
        <div class="h-coins"><span class="coin-ico"></span><b id="hCoins">0</b><em id="hCoinsT"></em></div>
        <div class="h-rings"><span class="ring-ico"></span><b id="hRings">0</b><em id="hRingsT"></em></div>
      </div>
      <div class="hud-banner" id="hBanner"></div>
      <div class="hud-pops" id="hPops"></div>
      <div class="hud-prox" id="hProx"><i>贴地飞行</i><b>0</b></div>
      <div class="hud-warn" id="hWarn"></div>
      <div class="hud-arrow" id="hArrow"><span></span><em></em></div>
      <div class="hud-items" id="hItems"></div>
      <div class="hud-bc">
        <div class="h-speed"><b id="hSpd">0</b><i>km/h</i></div>
        <div class="h-boost"><i id="hBoost"></i><span>火箭</span></div>
        <div class="h-alt" id="hAlt">离地 0 m</div>
      </div>
      <div class="hud-btns"><button id="bPause" aria-label="暂停">Ⅱ</button><button id="bCam" aria-label="切换镜头">镜头</button></div>
    `;
    app.appendChild(root);
    const $ = (id) => root.querySelector('#' + id);
    const E = { time: $('hTime'), sect: $('hSect'), score: $('hScore'), mult: $('hMult'), coins: $('hCoins'), coinsT: $('hCoinsT'), rings: $('hRings'), ringsT: $('hRingsT'),
      banner: $('hBanner'), pops: $('hPops'), prox: $('hProx'), proxN: $('hProx').querySelector('b'), warn: $('hWarn'), arrow: $('hArrow'), items: $('hItems'),
      spd: $('hSpd'), boost: $('hBoost'), alt: $('hAlt') };
    root.querySelector('#bPause').addEventListener('click', (e) => { e.stopPropagation(); opts.onPause && opts.onPause(); });
    root.querySelector('#bCam').addEventListener('click', (e) => { e.stopPropagation(); opts.onCam && opts.onCam(); });

    // ---------- 标题 ----------
    const title = h('div', 'screen title');
    title.innerHTML = `
      <div class="t-main"><h1>火箭飞鼠</h1><p>雪鹰峰 · 翼装速降</p></div>
      <div class="t-start"><button class="go" id="tGo">起跳</button><p class="t-hint" id="tHint">按 空格 或 点一下屏幕</p></div>
      <div class="t-best" id="tBest"></div>
      <div class="t-keys" id="tKeys">
        <div><kbd>W</kbd><kbd>S</kbd> 俯冲 / 拉起</div><div><kbd>A</kbd><kbd>D</kbd> 压坡度转弯</div>
        <div><kbd>空格</kbd> 火箭推进</div><div><kbd>C</kbd> 换镜头　<kbd>Esc</kbd> 暂停</div>
      </div>
      <div class="t-touch" id="tTouch"><div>按住屏幕拖动：上推俯冲、下拉抬头、左右转弯</div><div>右下按住：火箭推进</div></div>
      <div class="t-legend">
        <span><i class="lg ring"></i>光圈 连击加倍</span><span><i class="lg boost"></i>加速光圈</span><span><i class="lg lift"></i>上升气流</span><span><i class="lg item"></i>道具光圈</span><span><i class="coin-ico"></i>金币</span>
      </div>
    `;
    app.appendChild(title);
    title.querySelector('#tGo').addEventListener('click', (e) => { e.stopPropagation(); opts.onStart && opts.onStart(); });

    // ---------- 暂停 ----------
    const pause = h('div', 'screen pause');
    pause.innerHTML = `
      <div class="panel">
        <h2>暂停</h2>
        <button class="go" id="pResume">继续飞</button>
        <button id="pRestart">从峰顶重来</button>
        <div class="opt"><span>画质</span><div class="seg" id="pQual"><button data-v="low">低</button><button data-v="mid">中</button><button data-v="high">高</button></div></div>
        <div class="opt"><span>镜头</span><div class="seg" id="pCam"><button data-v="0">追尾</button><button data-v="1">近追</button><button data-v="2">头盔</button></div></div>
        <div class="opt"><span>俯仰</span><div class="seg" id="pInv"><button data-v="0">推杆俯冲</button><button data-v="1">反转</button></div></div>
        <div class="opt"><span>声音</span><div class="seg" id="pSnd"><button data-v="1">开</button><button data-v="0">关</button></div></div>
        <p class="small">画质改了要重新加载才生效</p>
      </div>`;
    app.appendChild(pause);
    pause.hidden = true;
    pause.querySelector('#pResume').addEventListener('click', () => opts.onResume && opts.onResume());
    pause.querySelector('#pRestart').addEventListener('click', () => opts.onRestart && opts.onRestart());
    const segs = {};
    for (const id of ['pQual', 'pCam', 'pInv', 'pSnd']) {
      const el = pause.querySelector('#' + id); segs[id] = el;
      el.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; opts.onOpt && opts.onOpt(id, b.dataset.v); });
    }
    const setSeg = (id, v) => { for (const b of segs[id].children) b.classList.toggle('on', b.dataset.v === String(v)); };

    // ---------- 结算 ----------
    const result = h('div', 'screen result');
    result.innerHTML = `
      <div class="panel wide">
        <div class="medal" id="rMedal"></div>
        <h2 id="rTitle">安全落地</h2>
        <div class="r-big"><div><i>用时</i><b id="rTime">0:00.0</b></div><div><i>总分</i><b id="rScore">0</b></div></div>
        <div class="r-rows" id="rRows"></div>
        <p class="r-best" id="rBest"></p>
        <button class="go" id="rAgain">再飞一次</button>
      </div>`;
    app.appendChild(result);
    result.hidden = true;
    result.querySelector('#rAgain').addEventListener('click', () => opts.onRestart && opts.onRestart());

    // ---------- 触屏 ----------
    const touch = h('div', 'touch');
    touch.innerHTML = `<div class="stick" id="tStick"><i></i></div><button class="boost-btn" id="tBoost">火箭</button>`;
    app.appendChild(touch);
    touch.hidden = true;

    // ---------- 更新 ----------
    const last = {};
    const set = (k, el, v) => { if (last[k] !== v) { last[k] = v; el.textContent = v; } };
    function update(R, W, x) {
      const f = R.f;
      set('time', E.time, fmtT(R.time));
      set('score', E.score, R.score.toLocaleString('en-US'));
      set('mult', E.mult, '×' + R.mult * (R.items.double > 0 ? 2 : 1));
      E.mult.classList.toggle('hot', R.mult > 1 || R.items.double > 0);
      set('coins', E.coins, String(R.coins)); set('coinsT', E.coinsT, '/' + x.totals.coins);
      set('rings', E.rings, String(R.ringsHit)); set('ringsT', E.ringsT, '/' + x.totals.rings);
      const kmh = Math.round(Math.hypot(f.vel[0], f.vel[1], f.vel[2]) * 3.6);
      set('spd', E.spd, String(kmh));
      E.spd.parentNode.parentNode.classList.toggle('gone', R.state === 'finish');   // 过了终点就收起速度表
      E.spd.parentNode.classList.toggle('fast', kmh > 230);
      const bw = Math.round(R.boost * 1000) / 10;
      if (last.boost !== bw) { last.boost = bw; E.boost.style.width = bw + '%'; }
      E.boost.parentNode.classList.toggle('on', !!R.boosting);
      E.boost.parentNode.classList.toggle('super', R.items.rocket > 0);
      set('alt', E.alt, R.state === 'fly' ? '离地 ' + Math.max(0, Math.round(R.prox < 60 ? R.prox : R.agl)) + ' m' : '');
      // 贴地计数
      const on = R.px.on && R.px.pts > 3;
      E.prox.classList.toggle('on', on);
      if (on) set('prox', E.proxN, '+' + Math.round(R.px.pts * R.mult * (R.items.double > 0 ? 2 : 1)));
      // 警告
      const w = R.warn ? R.warn + '  ' + Math.max(0, Math.ceil(3.5 - R.warnT)) : '';
      set('warn', E.warn, w); E.warn.classList.toggle('on', !!w);
      // 道具
      let items = '';
      for (const k in R.items) if (R.items[k] > 0) items += `<div class="it it-${k}"><b>${ITEM_ICON[k]}</b><span>${Play.ITEMS[k].name}</span><i style="width:${Math.round(R.items[k] / Play.ITEMS[k].dur * 100)}%"></i></div>`;
      if (last.items !== items) { last.items = items; E.items.innerHTML = items; }
      // 下一个光圈的方向箭头
      if (x.arrow) {
        E.arrow.classList.add('on');
        E.arrow.style.transform = `translate(${x.arrow.x}px, ${x.arrow.y}px)`;
        E.arrow.firstElementChild.style.transform = `rotate(${x.arrow.a}rad)`;
        set('arrowD', E.arrow.lastElementChild, x.arrow.d + ' m');
        E.arrow.dataset.t = x.arrow.type;
      } else E.arrow.classList.remove('on');
    }

    function pop(text, kind = '', big = false) {
      const e = h('div', 'pop ' + kind + (big ? ' big' : ''), text);
      E.pops.appendChild(e);
      while (E.pops.children.length > 5) E.pops.firstElementChild.remove();
      setTimeout(() => e.remove(), 1700);
    }
    let bannerT = 0;
    function banner(text) {
      E.banner.textContent = text; E.banner.classList.remove('on'); void E.banner.offsetWidth; E.banner.classList.add('on');
      clearTimeout(bannerT); bannerT = setTimeout(() => E.banner.classList.remove('on'), 2600);
      set('sect', E.sect, text);
    }

    function showResult(R, W, best, medal) {
      result.querySelector('#rMedal').className = 'medal ' + (medal ? medal.cls : 'none');
      result.querySelector('#rMedal').textContent = medal ? medal.name : '完赛';
      result.querySelector('#rTitle').textContent = medal ? medal.title : '安全落地';
      result.querySelector('#rTime').textContent = fmtT(R.time);
      result.querySelector('#rScore').textContent = R.score.toLocaleString('en-US');
      const tot = Play.totals(W);
      result.querySelector('#rRows').innerHTML = `
        <div><span>光圈</span><b>${R.ringsHit} / ${tot.rings}</b><em>完美 ${R.perfect}</em></div>
        <div><span>金币</span><b>${R.coins} / ${tot.coins}</b><em></em></div>
        <div><span>最长连击</span><b>${R.maxCombo}</b><em></em></div>
        <div><span>最长贴地</span><b>${R.px.best.toFixed(1)} 秒</b><em></em></div>
        <div><span>最高速度</span><b>${Math.round(R.maxSpeed)} km/h</b><em></em></div>
        <div><span>撞击</span><b>${R.crashes} 次</b><em>${R.crashes ? '每次 +3 秒' : '一次没撞'}</em></div>
        <div><span>时间奖励</span><b>+${R.timeBonus || 0}</b><em></em></div>`;
      result.querySelector('#rBest').textContent = best;
      result.hidden = false; requestAnimationFrame(() => result.classList.add('in'));
    }

    return {
      root, title, pause, result, touch, update, pop, banner, showResult, setSeg,
      showHud(v) { root.classList.toggle('on', v); },
      showTitle(v) { title.classList.toggle('out', !v); },
      showPause(v) { pause.hidden = !v; },
      hideResult() { result.hidden = true; result.classList.remove('in'); },
      setBest(t) { title.querySelector('#tBest').textContent = t; },
      setTouch(v) { touch.hidden = !v; title.querySelector('#tKeys').hidden = v; title.querySelector('#tTouch').hidden = !v; title.querySelector('#tHint').textContent = v ? '点一下屏幕起跳' : '按 空格 或 点一下屏幕'; },
      fmtT,
    };
  }
  return { create };
})();
