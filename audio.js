/* 소리 장치(AudioContext): 앱 전체에 하나. 메트로놈(app.js), 카운트인 스틱 소리(fx.js), 효과음(sfx.js)이 같이 쓴다.
   Snd.audio(who)로 빌리고 Snd.release(who)로 돌려준다. 아무도 안 쓰면 잠시 뒤 쉬게 해서 배터리를 아낀다. */
(() => {
  'use strict';
  let ac = null, idle = 0;
  const users = new Set();
  const busy = who => [...users].some(u => u !== who);
  // ambient: 버튼 효과음처럼 무음 스위치를 따라야 하는 소리. 메트로놈·카운트인이 쓰는 중이면 그쪽(playback)을 따른다
  function audio(who, { ambient = false } = {}) {
    try {
      // iOS: 기본 오디오 세션은 무음 스위치를 따르므로(ambient) 메트로놈은 'playback'으로 바꾼다 (Safari 17+)
      const type = ambient && !busy(who) ? 'ambient' : 'playback';
      try { if (navigator.audioSession && navigator.audioSession.type !== type) navigator.audioSession.type = type; } catch (_) {}
      ac ||= new (window.AudioContext || window.webkitAudioContext)();
      clearTimeout(idle); users.add(who);
      // 쉬게 하는 중(state는 아직 running)일 수도 있으니 빌릴 때마다 깨운다
      ac.resume().catch(() => {});
      return ac;
    } catch (_) { return null; }
  }
  function release(who) {
    users.delete(who); clearTimeout(idle);
    // 이미 예약해 둔 마지막 소리가 끝날 만큼 기다렸다가
    idle = setTimeout(() => {
      if (users.size || !ac || ac.state !== 'running') return;
      // 쉬는 사이에 누가 다시 빌렸으면 바로 깨운다
      ac.suspend().then(() => { if (users.size) ac.resume(); }).catch(() => {});
    }, 300);
  }
  window.Snd = { audio, release, busy };
})();
