/* 효과음: 앱을 열 때의 시작 소리와 버튼·체크·탭을 누를 때의 짧은 소리.
   파일 없이 소리 장치(audio.js의 Snd)로 그 자리에서 만든다.
   - 악보를 보는 중(뷰어), 메트로놈·카운트인이 울리는 중에는 조용히 한다.
   - iOS에서는 무음 스위치를 따른다(메트로놈과 달리 꺼 두면 안 들린다).
   - 브라우저는 사용자가 화면을 한 번 누르기 전에는 소리를 막는다. 막히면 시작 소리는 첫 터치 때 낸다. */
(() => {
  'use strict';
  const KEY = 'bs-ui-snd';
  let pref = true;
  try { pref = localStorage.getItem(KEY) !== 'off'; } catch (_) {}
  let last = 0, introDue = false, releaseT = 0;

  const viewerOpen = () => { const v = document.getElementById('viewer'); return !!v && !v.hidden; };
  const quiet = () => !pref || !window.Snd || document.hidden || viewerOpen() || Snd.busy('ui');

  // 소리 장치를 빌려 make(ac, t0, out)로 소리를 만든 뒤, 소리가 끝나면 돌려준다
  function play(make, len, mustRun) {
    const ac = Snd.audio('ui', { ambient: true });
    if (!ac) return false;
    // 터치 없이 막힌 상태에서 예약하면 나중에 풀릴 때 늦게 울리므로 예약하지 않는다
    if (mustRun && ac.state !== 'running') { Snd.release('ui'); return false; }
    const out = ac.createGain();
    out.gain.value = 0.9;
    out.connect(ac.destination);
    make(ac, ac.currentTime + 0.01, out);
    clearTimeout(releaseT);
    releaseT = setTimeout(() => { out.disconnect(); Snd.release('ui'); }, (len + 0.15) * 1000);
    return ac.state === 'running';
  }
  // 말랑한 '뽁': 사인파가 짧게 미끄러지며 사라진다
  function blip(ac, out, t, f0, f1, dur, vol, type = 'sine') {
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
  // 킥 드럼 한 번
  function kick(ac, out, t, vol) { blip(ac, out, t, 150, 45, 0.22, vol); }

  const N = { E4: 329.63, Gs4: 415.3, B4: 493.88, E5: 659.25, Gs5: 830.61, B5: 987.77, C6: 1046.5, E6: 1318.5, G6: 1568 };
  const SOUNDS = {
    tap: [0.08, (ac, t, o) => blip(ac, o, t, 560, 380, 0.07, 0.11)],
    primary: [0.16, (ac, t, o) => { blip(ac, o, t, 620, 880, 0.08, 0.12); blip(ac, o, t + 0.06, 880, 1240, 0.09, 0.1); }],
    tab: [0.08, (ac, t, o) => blip(ac, o, t, 480, 720, 0.07, 0.08, 'triangle')],
    on: [0.14, (ac, t, o) => { blip(ac, o, t, 660, 660, 0.06, 0.1); blip(ac, o, t + 0.06, 990, 990, 0.08, 0.1); }],
    off: [0.14, (ac, t, o) => { blip(ac, o, t, 990, 990, 0.06, 0.09); blip(ac, o, t + 0.06, 600, 560, 0.08, 0.09); }],
    yes: [0.4, (ac, t, o) => [N.C6, N.E6, N.G6].forEach((f, i) => blip(ac, o, t + i * 0.06, f, f, 0.28, 0.07))],
    thud: [0.16, (ac, t, o) => blip(ac, o, t, 230, 110, 0.14, 0.16)],
    open: [0.16, (ac, t, o) => blip(ac, o, t, 392, 784, 0.13, 0.1, 'triangle')],
    // 시작 소리: 킥 한 번 + E 코드 아르페지오 + 마지막 화음
    intro: [1.3, (ac, t, o) => {
      kick(ac, o, t, 0.35);
      [N.E4, N.Gs4, N.B4, N.E5].forEach((f, i) => pluck(ac, o, t + 0.05 + i * 0.09, f, 0.5, 0.09));
      [N.E5, N.Gs5, N.B5].forEach(f => pluck(ac, o, t + 0.45, f, 0.85, 0.07));
      kick(ac, o, t + 0.45, 0.25);
    }],
  };
  function sound(name) {
    const s = SOUNDS[name];
    if (!s || quiet()) return false;
    const now = performance.now();
    if (name !== 'intro' && now - last < 45) return false; // 연달아 눌러도 시끄럽지 않게
    last = now;
    return play(s[1], s[0], name === 'intro' && !navigator.userActivation?.isActive);
  }

  // 무엇을 눌렀는지에 따라 소리를 고른다
  function pick(el) {
    if (el.id === 'uiSndTry') return '';
    if (el.matches('input[type=checkbox]')) return el.checked ? 'on' : 'off';
    if (el.closest('.rsvp')) return el.dataset.st === 'yes' && !el.classList.contains('on') ? 'yes' : el.dataset.st === 'no' ? 'thud' : 'tap';
    if (el.closest('.tabs') || el.closest('.seg')) return 'tab';
    if (/삭제|지우기|빼기/.test(el.textContent || '') || /del|remove/.test(el.dataset.act || '')) return 'thud';
    if (el.matches('.primary, .file')) return 'primary';
    if (el.matches('.row, .row *') && !el.matches('button, .btn')) return 'open';
    if (el.matches('.nextev, .calcell')) return 'open';
    return 'tap';
  }
  // 브라우저가 막아 시작 소리를 못 냈으면 첫 터치(클릭) 때 버튼 소리 대신 낸다.
  // pointerdown은 폰에서 소리 허가로 치지 않으므로 click에서 처리한다
  document.addEventListener('click', e => {
    if (!e.isTrusted) return;
    if (introDue) { introDue = false; sound('intro'); return; }
    if (performance.now() - last < 45) return;
    const el = e.target.closest('button, .btn, label.file, input[type=checkbox], summary, .row, [role=button]');
    if (!el || el.disabled || el.closest('#viewer')) return;
    if (el.matches('label') && el.querySelector('input[type=checkbox]')) return; // 라벨 클릭은 체크박스 쪽에서 소리 낸다
    sound(pick(el));
  }, true);

  // 시작 소리: 시작 모션이 나올 때만
  function intro() {
    if (document.documentElement.classList.contains('no-intro') || !pref) return;
    // 소리가 허락된 브라우저(getAutoplayPolicy가 'allowed')만 바로 낸다. 모르면 장치를 만들지 않고(경고 방지) 첫 터치를 기다린다
    let ok = false;
    try { ok = navigator.getAutoplayPolicy?.('audiocontext') === 'allowed'; } catch (_) {}
    if (!ok || !sound('intro')) introDue = true;
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', intro); else intro();

  // 설정 화면의 켜기/끄기와 들어 보기
  const box = document.getElementById('uiSnd'), tryBtn = document.getElementById('uiSndTry');
  if (box) { box.checked = pref; box.addEventListener('change', () => { pref = box.checked; try { localStorage.setItem(KEY, pref ? 'on' : 'off'); } catch (_) {} if (pref) sound('on'); }); }
  if (tryBtn) tryBtn.addEventListener('click', () => { if (!pref) return; last = 0; sound('intro'); });

  window.Sfx = { play: sound, on: () => pref };
})();
