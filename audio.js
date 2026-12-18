/* 소리 장치(AudioContext): 앱 전체에 하나. 메트로놈(app.js), 카운트인 스틱 소리(fx.js), 효과음(sfx.js)이 같이 쓴다.
   Snd.audio(who)로 빌리고 Snd.release(who)로 돌려준다. 아무도 안 쓰면 잠시 뒤 쉬게 해서 배터리를 아낀다.
   iOS 오디오 세션(navigator.audioSession, Safari 17+)은 페이지 전체에 하나라서 여기서만 바꾼다.
   - 메트로놈·카운트인·연습 음원: 'playback'(무음 스위치와 상관없이 소리, 화면이 잠겨도 계속)
   - 버튼 효과음: 'ambient'(무음 스위치를 따름). 다 쓰면 'auto'로 되돌려 연습 음원에 남지 않게 한다 */
(() => {
  'use strict';
  let ac = null, idle = 0;
  const users = new Set();
  let media = false; // 연습 음원(<audio>, 유튜브)이 재생 중인지
  const setType = t => { try { if (navigator.audioSession && navigator.audioSession.type !== t) navigator.audioSession.type = t; } catch (_) {} };
  const busy = who => media || [...users].some(u => u !== who);
  // ambient: 버튼 효과음처럼 무음 스위치를 따라야 하는 소리. 메트로놈·카운트인이 쓰는 중이면 그쪽(playback)을 따른다
  function audio(who, { ambient = false } = {}) {
    try {
      // 다른 소리(메트로놈·카운트인·연습 음원)가 나는 중이면 그쪽(playback)을 따른다
      setType(ambient && !busy(who) ? 'ambient' : 'playback');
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
      if (users.size) return;
      if (!media) setType('auto'); // 효과음의 'ambient'가 다음 연습 음원에 남지 않게
      if (!ac || ac.state !== 'running') return;
      // 쉬는 사이에 누가 다시 빌렸으면 바로 깨운다
      ac.suspend().then(() => { if (users.size) ac.resume(); }).catch(() => {});
    }, 300);
  }
  // 연습 음원을 재생하기 직전(true)과 멈춘 뒤(false)에 app.js가 알려 준다
  function playing(on) { media = !!on; if (media) setType('playback'); else if (!users.size) setType('auto'); }
  window.Snd = { audio, release, busy, playing };
})();
