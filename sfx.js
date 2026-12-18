/* 효과음: 시작 화면 소리와 버튼·체크·탭을 누를 때의 짧은 소리.
   파일 없이 소리 장치(audio.js의 Snd)로 그 자리에서 만든다.
   - 시작 소리는 앱을 열자마자 시작 모션(window.__introT0부터)에 맞춰 낸다.
     단, 브라우저가 '화면을 누르기 전 소리'를 막으면 나지 않는다(아이폰, 홈 화면에 설치하지 않은 안드로이드 브라우저 등).
   - 악보를 보는 중(뷰어), 메트로놈·카운트인이 울리는 중에는 조용히 한다.
   - iOS에서는 무음 스위치를 따른다(메트로놈과 달리 꺼 두면 안 들린다). */
(() => {
  'use strict';
  const KEY = 'bs-ui-snd';
  let pref = true;
  try { pref = localStorage.getItem(KEY) !== 'off'; } catch (_) {}
  let last = 0, until = 0, relT = 0, noise = null, introOut = null;

  const viewerOpen = () => { const v = document.getElementById('viewer'); return !!v && !v.hidden; };
  const quiet = () => !pref || !window.Snd || document.hidden || viewerOpen() || Snd.busy('ui');

  // 소리 장치를 빌려 make(ac, t0, out)로 소리를 만든다.
  // 소리마다 출력 노드를 따로 두고, 장치는 지금 울리는 소리 중 가장 늦게 끝나는 것에 맞춰 돌려준다
  function play(make, len) {
    const ac = Snd.audio('ui', { ambient: true });
    if (!ac) return null;
    const out = ac.createGain();
    out.connect(ac.destination);
    make(ac, ac.currentTime + 0.02, out);
    setTimeout(() => out.disconnect(), (len + 0.3) * 1000);
    const end = performance.now() + (len + 0.15) * 1000;
    if (end > until) {
      until = end; clearTimeout(relT);
      relT = setTimeout(() => { until = 0; Snd.release('ui'); }, end - performance.now());
    }
    return out;
  }
  // 말랑한 '뽁': 사인파가 짧게 미끄러지며 사라진다
  function blip(ac, out, t, f0, f1, dur, vol, type = 'sine') {
    if (t < ac.currentTime) return; // 이미 지난 부분(시작 모션 도중부터 낼 때)
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(out);
    o.start(t); o.stop(t + dur + 0.02);
  }
  // 기타 줄을 튕긴 듯한 소리(톱니파 + 닫히는 저역 필터)
  function pluck(ac, out, t, f, dur, vol) {
    if (t < ac.currentTime) return; // 이미 지난 부분(시작 모션 도중부터 낼 때)
    const o = ac.createOscillator(), o2 = ac.createOscillator(), lp = ac.createBiquadFilter(), g = ac.createGain();
    o.type = 'sawtooth'; o2.type = 'triangle';
    o.frequency.value = f; o2.frequency.value = f * 1.003;
    lp.type = 'lowpass'; lp.Q.value = 2;
    lp.frequency.setValueAtTime(Math.min(4200, f * 8), t);
    lp.frequency.exponentialRampToValueAtTime(Math.max(300, f * 1.5), t + dur * 0.7);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(lp); o2.connect(lp); lp.connect(g).connect(out);
    o.start(t); o2.start(t); o.stop(t + dur + 0.02); o2.stop(t + dur + 0.02);
  }
  const kick = (ac, out, t, vol) => blip(ac, out, t, 150, 45, 0.22, vol);
  // 잡음: 휙(대역 필터가 쓸고 지나감) / 심벌(고역만 남겨 길게)
  function hiss(ac, out, t, dur, vol, type, f0, f1) {
    if (t < ac.currentTime) return; // 이미 지난 부분(시작 모션 도중부터 낼 때)
    if (!noise || noise.sampleRate !== ac.sampleRate) {
      noise = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
      const d = noise.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
    s.buffer = noise; f.type = type; f.Q.value = 0.8;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + dur * 0.35);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(out);
    s.start(t); s.stop(t + dur + 0.02);
  }

  const N = { E3: 164.81, E4: 329.63, Fs4: 369.99, Gs4: 415.3, A4: 440, B4: 493.88, Cs5: 554.37, Ds5: 622.25, E5: 659.25, Fs5: 739.99, Gs5: 830.61, B5: 987.77, C6: 1046.5, E6: 1318.5, G6: 1568, B6: 1975.5, Ds7: 2489, E7: 2637 };
  // 시작 화면 소리: 시작 모션(style.css의 in-* 애니메이션 시각)에 맞춘다
  function intro(ac, t, o) {
    hiss(ac, o, t + 0.1, 0.55, 0.1, 'bandpass', 300, 3200);                          // 0.1s 원이 쓸고 지나감
    [N.E4, N.B4, N.E5].forEach((f, i) => pluck(ac, o, t + 0.42 + i * 0.26, f, 0.6, 0.06)); // 집 선이 그려짐
    pluck(ac, o, t + 1.1, N.Gs5, 0.4, 0.05);                                           // 굴뚝
    kick(ac, o, t + 1.5, 0.3);                                                          // 집이 눌렸다 튐
    blip(ac, o, t + 1.62, 500, 1200, 0.12, 0.1); blip(ac, o, t + 1.7, N.E6, N.E6, 0.35, 0.05); // 음표가 톡
    [N.B6, N.Ds7, N.E7].forEach((f, i) => blip(ac, o, t + 2.05 + i * 0.05, f, f, 0.25, 0.03)); // 반짝
    [N.E4, N.Fs4, N.Gs4, N.A4, N.B4].forEach((f, i) => pluck(ac, o, t + 2.55 + i * 0.07, f, 0.3, 0.045)); // HOUSE
    [N.Cs5, N.Ds5, N.E5, N.Fs5, N.Gs5, N.B5].forEach((f, i) => pluck(ac, o, t + 2.85 + i * 0.07, f, 0.3, 0.045)); // CORNER
    [N.E3, N.E4, N.Gs4, N.B4, N.E5, N.Gs5].forEach((f, i) => pluck(ac, o, t + 3.4 + i * 0.018, f, 1.5, 0.05)); // 마지막 화음
    kick(ac, o, t + 3.4, 0.3);
    hiss(ac, o, t + 3.4, 1.2, 0.05, 'highpass', 7000, 5000);                           // 심벌
  }
  const SOUNDS = {
    tap: [0.08, (ac, t, o) => blip(ac, o, t, 560, 380, 0.07, 0.11)],
    primary: [0.16, (ac, t, o) => { blip(ac, o, t, 620, 880, 0.08, 0.12); blip(ac, o, t + 0.06, 880, 1240, 0.09, 0.1); }],
    tab: [0.08, (ac, t, o) => blip(ac, o, t, 480, 720, 0.07, 0.08, 'triangle')],
    on: [0.14, (ac, t, o) => { blip(ac, o, t, 660, 660, 0.06, 0.1); blip(ac, o, t + 0.06, 990, 990, 0.08, 0.1); }],
    off: [0.14, (ac, t, o) => { blip(ac, o, t, 990, 990, 0.06, 0.09); blip(ac, o, t + 0.06, 600, 560, 0.08, 0.09); }],
    yes: [0.4, (ac, t, o) => [N.C6, N.E6, N.G6].forEach((f, i) => blip(ac, o, t + i * 0.06, f, f, 0.28, 0.07))],
    thud: [0.16, (ac, t, o) => blip(ac, o, t, 230, 110, 0.14, 0.16)],
    open: [0.16, (ac, t, o) => blip(ac, o, t, 392, 784, 0.13, 0.1, 'triangle')],
    intro: [4.9, intro],
  };
  function sound(name) {
    const s = SOUNDS[name];
    if (!s || quiet()) return null;
    const now = performance.now();
    if (name !== 'intro' && now - last < 45) return null; // 연달아 눌러도 시끄럽지 않게
    last = now;
    return play(s[1], s[0]);
  }
  function stopIntro() {
    const o = introOut; introOut = null;
    if (!o) return;
    try { const t = o.context.currentTime; o.gain.setValueAtTime(o.gain.value, t); o.gain.linearRampToValueAtTime(0, t + 0.25); } catch (_) {}
  }

  // 메트로놈·카운트인을 켜는 버튼은 그 소리가 바로 나오므로 효과음을 겹치지 않는다
  const SILENT = '#setPlay, #fxSndTry, #mStart, #mCount, #uiSndTry, #intro, #intro *';
  // 무엇을 눌렀는지에 따라 소리를 고른다
  function pick(el) {
    if (el.matches('input[type=checkbox]')) return el.checked ? 'on' : 'off';
    if (el.closest('.rsvp')) return el.dataset.st === 'yes' && !el.classList.contains('on') ? 'yes' : el.dataset.st === 'no' ? 'thud' : 'tap';
    if (el.closest('.tabs') || el.closest('.seg')) return 'tab';
    if (/삭제|지우기|빼기/.test(el.textContent || '') || /del|remove/.test(el.dataset.act || '')) return 'thud';
    if (el.matches('.primary, .file')) return 'primary';
    if (el.matches('.nextev, .calcell') || (el.matches('.row, .row *') && !el.matches('button, .btn'))) return 'open';
    return 'tap';
  }
  document.addEventListener('click', e => {
    if (!e.isTrusted) return;
    const el = e.target.closest('button, .btn, label.file, input[type=checkbox], summary, .row, [role=button]');
    if (!el || el.disabled || el.matches(SILENT) || el.closest('#viewer')) return;
    sound(pick(el));
  }, true);

  // 시작 화면: 앱을 열자마자 시작 모션 시각에 맞춰 소리를 낸다. 건너뛰면 소리도 줄인다
  let skipped = false;
  document.addEventListener('bs-intro-skip', () => { skipped = true; stopIntro(); });
  function introAtOpen() {
    const t0 = window.__introT0;
    if (t0 == null || !document.getElementById('intro') || quiet()) return;
    const ac = Snd.audio('ui', { ambient: true });
    if (!ac) return;
    let done = false;
    const go = () => {
      if (done) return; done = true;
      const el = (performance.now() - t0) / 1000; // 모션이 이미 지난 시간
      // 소리가 막혔거나(장치가 안 깨어남), 건너뛰었거나, 모션이 거의 끝났으면 내지 않는다
      if (ac.state !== 'running' || skipped || !document.getElementById('intro') || el > 3.3 || quiet()) { Snd.release('ui'); return; }
      introOut = play((a, t, o) => intro(a, t - el, o), SOUNDS.intro[0] - el);
    };
    if (ac.state === 'running') go();
    else { ac.addEventListener('statechange', go, { once: true }); setTimeout(go, 1200); }
  }
  introAtOpen();

  // 설정 화면의 켜기/끄기와 들어 보기
  const box = document.getElementById('uiSnd'), tryBtn = document.getElementById('uiSndTry');
  if (box) {
    box.checked = pref;
    box.addEventListener('change', () => { pref = box.checked; try { localStorage.setItem(KEY, pref ? 'on' : 'off'); } catch (_) {} if (pref) sound('on'); });
  }
  if (tryBtn) tryBtn.addEventListener('click', () => { if (!pref) return; stopIntro(); introOut = sound('intro'); });

  window.Sfx = { play: sound, on: () => pref };
  document.dispatchEvent(new Event('bs-sfx-ready'));
})();
