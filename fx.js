/* 재미 효과(말랑 팝). 앱 동작은 바꾸지 않고 화면 변화에 효과만 붙인다.
   악보를 보는 화면에는 셋리스트를 다 마쳤을 때의 축하 한 번 말고는 아무 효과도 없다.
   기기의 '동작 줄이기'를 켰거나 밴드 연결 탭에서 '재미 효과'를 끄면 모두 멈춘다. */
(() => {
  'use strict';
  const FXK = 'bs-fx';
  const rm = matchMedia('(prefers-reduced-motion: reduce)');
  const on = () => { try { if (localStorage.getItem(FXK) === 'off') return false; } catch (_) {} return !rm.matches; };
  const sync = () => document.documentElement.classList.toggle('fx-off', !on());
  sync(); if (rm.addEventListener) rm.addEventListener('change', sync);
  const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
  const cssv = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

  // 음표 꽃가루
  function burst(x, y, n = 16, spread = 140) {
    if (!on()) return;
    const box = document.createElement('div'); box.className = 'fx-burst'; box.setAttribute('aria-hidden', 'true');
    box.style.left = x + 'px'; box.style.top = y + 'px';
    const cs = [cssv('--red') || '#ff6b3d', '#ffc21a', '#3fb7ff', '#8b6cff', '#22b573', '#ff7aa8'], glyph = ['♪', '♫', '♩', '♬', '★', '●'];
    for (let i = 0; i < n; i++) {
      const a = (Math.PI * 2 * i) / n + Math.random() * .5, r = spread * (.6 + Math.random() * .6);
      const g = document.createElement('i'); g.textContent = glyph[i % glyph.length];
      g.style.cssText = `--c:${cs[i % cs.length]};--x:${(Math.cos(a) * r) | 0}px;--y:${(Math.sin(a) * r - 40) | 0}px;--r:${(Math.random() * 360 - 180) | 0}deg;--s:${(14 + Math.random() * 14) | 0}px;--d:${(800 + Math.random() * 500) | 0}ms`;
      box.appendChild(g);
    }
    document.body.appendChild(box); setTimeout(() => box.remove(), 1500);
  }
  const burstAt = (el, n, spread) => { if (!el) return; const r = el.getBoundingClientRect(); if (r.width) burst(r.left + r.width / 2, r.top + r.height / 2, n, spread); };

  // 목록이 차례로 들어오기(앞 8줄)
  function stagger(ul) {
    if (!ul || !on()) return;
    ul.classList.remove('fx-stagger'); void ul.offsetWidth;
    [...ul.children].forEach((r, i) => r.style.setProperty('--fx-i', Math.min(i, 8)));
    ul.classList.add('fx-stagger'); setTimeout(() => ul.classList.remove('fx-stagger'), 1200);
  }

  // 드럼 스틱 '딱' 소리: 짧은 잡음(나무 부딪는 소리) + 높은 음이 빨리 떨어지는 울림. 소리 파일 없이 만든다
  const SNDK = 'bs-fx-snd';
  const sndOn = () => { try { return localStorage.getItem(SNDK) !== 'off'; } catch (_) { return true; } };
  let ac = null, noise = null;
  function audio() {
    try {
      // iOS: 무음 스위치를 따르지 않게(메트로놈과 같은 방식)
      try { if (navigator.audioSession && navigator.audioSession.type !== 'playback') navigator.audioSession.type = 'playback'; } catch (_) {}
      ac ||= new (window.AudioContext || window.webkitAudioContext)();
      if (ac.state !== 'running') ac.resume();
      if (!noise) {
        const n = Math.floor(ac.sampleRate * 0.06);
        noise = ac.createBuffer(1, n, ac.sampleRate);
        const d = noise.getChannelData(0);
        for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 6);
      }
      return ac;
    } catch (_) { return null; }
  }
  function stick(t, accent) {
    const out = ac.createGain(); out.gain.value = accent ? 1 : 0.8; out.connect(ac.destination);
    // 딱: 잡음을 2.8kHz 근처로 걸러 짧게
    const src = ac.createBufferSource(); src.buffer = noise;
    const bp = ac.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 2800; bp.Q.value = 1.4;
    const ng = ac.createGain(); ng.gain.setValueAtTime(0.9, t); ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    src.connect(bp).connect(ng).connect(out);
    // 울림: 1.9kHz에서 1.1kHz로 빠르게 내려가는 짧은 음
    const o = ac.createOscillator(); o.type = 'triangle';
    o.frequency.setValueAtTime(1900, t); o.frequency.exponentialRampToValueAtTime(1100, t + 0.03);
    const og = ac.createGain(); og.gain.setValueAtTime(0.0001, t); og.gain.exponentialRampToValueAtTime(0.55, t + 0.002); og.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
    o.connect(og).connect(out);
    src.start(t); src.stop(t + 0.07); o.start(t); o.stop(t + 0.08);
    return [src, o];
  }

  // 셋리스트 시작 전 카운트인 1·2·3·4(스틱 소리와 함께). 화면을 누르면 바로 시작
  let counting = null;
  function countIn(bpm, done) {
    if (!on()) return done();
    if (counting) return;
    const beat = Math.min(700, Math.max(300, 60000 / (+bpm > 0 ? +bpm : 120)));
    const ov = document.createElement('div'); ov.className = 'fx-count'; ov.setAttribute('role', 'status');
    ov.innerHTML = '<i class="stick l"></i><i class="stick r"></i><b></b><small>준비…</small><em>누르면 바로 시작</em>';
    document.body.appendChild(ov);
    const timers = [], voices = [];
    const finish = () => {
      timers.forEach(clearTimeout);
      for (const v of voices) { try { v.stop(); } catch (_) {} }
      ov.remove(); counting = null; done();
    };
    ov.addEventListener('pointerdown', e => { e.preventDefault(); finish(); });
    const show = n => {
      const big = ov.querySelector('b'); big.textContent = n; big.style.animation = 'none'; void big.offsetWidth; big.style.animation = '';
      ov.classList.remove('tick'); void ov.offsetWidth; ov.classList.add('tick');
      ov.querySelector('small').textContent = ['하나', '둘', '셋', '시작!'][n - 1];
    };
    // 소리는 오디오 시계로 미리 정확히 예약하고, 숫자는 그 시각에 맞춰 바꾼다
    const lead = 0.15, ctx = sndOn() ? audio() : null;
    const t0 = ctx ? ctx.currentTime + lead : 0;
    for (let i = 0; i < 4; i++) {
      if (ctx) voices.push(...stick(t0 + i * beat / 1000, i === 0));
      timers.push(setTimeout(() => show(i + 1), lead * 1000 + i * beat));
    }
    timers.push(setTimeout(finish, lead * 1000 + 4 * beat));
    counting = ov;
  }

  // 셋리스트를 다 마쳤을 때 한 번
  function finale() {
    if (!on() || $('.fx-finale')) return;
    const f = document.createElement('div'); f.className = 'fx-finale'; f.setAttribute('role', 'status');
    f.innerHTML = '<b>공연 끝! 수고했어요</b><span>오늘도 멋졌어요 🤘</span>';
    document.body.appendChild(f); setTimeout(() => f.remove(), 2500);
    burst(innerWidth / 2, innerHeight * .38, 28, 220);
  }

  // 탭을 바꾸면 화면이 떠오르고 목록이 차례로
  document.addEventListener('click', e => {
    const t = e.target.closest('.tabs button[data-tab]'); if (!t || t.classList.contains('on')) return;
    setTimeout(() => {
      const v = $(`#tab-${t.dataset.tab}`); if (!v || !on()) return;
      v.classList.remove('fx-enter'); void v.offsetWidth; v.classList.add('fx-enter');
      setTimeout(() => v.classList.remove('fx-enter'), 500);
      stagger(v.querySelector('.list:not(:empty)'));
    }, 0);
  }, true);

  // 새 곡은 통 튀어 들어오고, 폴더를 열면 파트가 촤르륵
  const seen = new Set(); let seenPart = new Set(), ready = false;
  const pkey = r => (r.dataset.id || '+') + '|' + r.dataset.folder + '|' + (r.querySelector('[data-act]')?.dataset.act || '');
  function scan() {
    // 폴더 안팎으로 옮긴 곡은 새 곡이 아니다: 한 번이라도 본 곡(파트 포함)은 기억
    const all = $$('#songList .row[data-id]'), rows = all.filter(r => !r.classList.contains('part'));
    const fresh = rows.filter(r => !seen.has(r.dataset.id));
    all.forEach(r => seen.add(r.dataset.id));
    if (ready && fresh.length && fresh.length < 30 && on()) {
      fresh.forEach((r, i) => { r.style.setProperty('--fx-i', Math.min(i, 8)); r.classList.add('fx-new'); setTimeout(() => r.classList.remove('fx-new'), 1500); });
      burstAt($('#fileIn')?.closest('.btn'), 18);
    }
    const parts = $$('#songList .row.part, #songList .row.addpart');
    let k = 0;
    if (ready && on()) for (const r of parts) if (!seenPart.has(pkey(r))) { r.style.setProperty('--fx-i', k++); r.classList.add('fx-drop'); }
    seenPart = new Set(parts.map(pkey));
  }
  const start = () => {
    const l = $('#songList'); if (!l) return setTimeout(start, 200);
    // 앱이 처음 목록을 그릴 때는 효과 없이 기억만
    setTimeout(() => { scan(); ready = true; new MutationObserver(scan).observe(l, { childList: true }); }, 400);
  };
  start();

  // 일정 '참석'을 누르면 꽃가루
  document.addEventListener('click', e => {
    const b = e.target.closest('.rsvp button[data-st=yes]'); if (!b) return;
    setTimeout(() => burstAt(b, 10, 80), 30);
  });

  window.Fx = { on, set(v) { try { localStorage.setItem(FXK, v ? 'on' : 'off'); } catch (_) {} sync(); }, sound: sndOn, setSound(v) { try { localStorage.setItem(SNDK, v ? 'on' : 'off'); } catch (_) {} }, burst, burstAt, countIn, finale, stagger };
})();
