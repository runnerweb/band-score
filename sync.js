/* 밴드 공유: Supabase (DB + 파일 저장소 + 실시간 채널).
   연결하지 않으면 앱은 이 기기 안에서만 동작한다. */
const Sync = (() => {
  'use strict';
  let client = null, ch = null, cfg = null, evOld = false;
  const st = { status: 'off', error: '', role: 'free', members: [] };
  const hooks = {};
  const BUCKET = 'scores';

  function emit() { hooks.onStatus && hooks.onStatus(st); }
  function set(status, error = '') { st.status = status; st.error = error; emit(); }

  function loadLib() {
    return new Promise((res, rej) => {
      if (window.supabase) return res();
      const s = document.createElement('script');
      s.src = 'vendor/supabase.js';
      s.onload = () => res();
      s.onerror = () => rej(new Error('Supabase 라이브러리를 불러오지 못했습니다'));
      document.head.append(s);
    });
  }

  /* 흔한 입력 실수를 바로잡는다: 대시보드 주소, 프로젝트 ID만 입력, /rest/v1 꼬리, 공백·따옴표 */
  function normUrl(raw) {
    let u = String(raw || '').trim().replace(/^["'<\s]+|["'>\s]+$/g, '');
    const dash = u.match(/supabase\.com\/dashboard\/project\/([a-z0-9]{15,30})/i);
    if (dash) return `https://${dash[1].toLowerCase()}.supabase.co`;
    if (/^[a-z0-9]{15,30}$/i.test(u)) return `https://${u.toLowerCase()}.supabase.co`;
    if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
    return u.replace(/\/(rest|auth|storage|realtime)\/v1.*$/i, '').replace(/[/?#]+$/, '');
  }
  function normKey(raw) {
    return String(raw || '').replace(/^\s*(bearer\s+)?/i, '').replace(/\s+/g, '').replace(/^["']+|["']+$/g, '');
  }
  function explain(stage, e) {
    const raw = (e && (e.message || e.toString())) || String(e);
    let msg;
    if (/secret key/i.test(raw) && stage === 'check') msg = raw;
    else if (/invalid supabaseurl|invalid url/i.test(raw)) msg = 'Supabase URL 형식이 잘못되었습니다. https://xxxx.supabase.co 형태여야 합니다.';
    else if (/failed to fetch|networkerror|load failed|network request failed|err_name/i.test(raw)) msg = 'Supabase 주소에 접속할 수 없습니다. URL 철자를 확인하세요. 프로젝트가 일시 중지(Paused)되어 있으면 대시보드에서 Restore를 누르세요.';
    else if (/api key|apikey|jwt|unauthorized|401|invalid.*key|no api key/i.test(raw)) msg = '키가 올바르지 않습니다. API Keys 화면의 Publishable key(sb_publishable_...)를 복사 버튼으로 다시 복사해 넣으세요.';
    else if (/permission denied/i.test(raw)) msg = '테이블 사용 권한이 없습니다. 새 supabase.sql 전체를 SQL Editor에서 다시 실행하세요. (권한을 주는 줄이 추가되었습니다)';
    else if (/relation|does not exist|schema cache|could not find the table/i.test(raw)) msg = '테이블이 없습니다. supabase.sql을 이 프로젝트의 SQL Editor에서 실행했는지 확인하세요.';
    else if (stage === 'realtime') msg = '데이터베이스는 연결됐지만 실시간 연결(리더 따라가기)에 실패했습니다.';
    else msg = '연결하지 못했습니다.';
    if (stage === 'check') return msg;
    const where = { check: '입력 확인', db: '데이터베이스', realtime: '실시간 채널' }[stage] || stage;
    return `${msg}\n(단계: ${where} · 원문: ${raw.slice(0, 160)})`;
  }

  async function connect(c) {
    await disconnect();
    cfg = { ...c, url: normUrl(c.url), key: normKey(c.key), band: c.band.trim() };
    set('connecting');
    let stage = 'check';
    try {
      if (/^sb_secret_/i.test(cfg.key)) throw new Error('Secret key(sb_secret_...)를 넣었습니다. 이 키는 관리자용이라 앱에 넣으면 안 됩니다. Publishable key(sb_publishable_...)를 넣으세요.');
      if (!/^(sb_publishable_|eyJ)/.test(cfg.key)) throw new Error('키 모양이 다릅니다. sb_publishable_ 로 시작하는 Publishable key를 넣으세요.');
      await loadLib();
      stage = 'db';
      client = window.supabase.createClient(cfg.url, cfg.key, { auth: { persistSession: false } });
      const test = await client.from('songs').select('id').limit(1);
      if (test.error) throw new Error(test.error.message || test.error.code || JSON.stringify(test.error));
      stage = 'realtime';
      ch = client.channel('band:' + cfg.band, {
        config: { broadcast: { self: false }, presence: { key: cfg.name + '#' + Math.random().toString(36).slice(2, 7) } },
      });
      ch.on('broadcast', { event: 'nav' }, ({ payload }) => hooks.onNav && hooks.onNav(payload))
        .on('broadcast', { event: 'lead' }, ({ payload }) => hooks.onLead && hooks.onLead(payload))
        .on('broadcast', { event: 'hello' }, ({ payload }) => hooks.onHello && hooks.onHello(payload))
        .on('broadcast', { event: 'lib' }, () => hooks.onLib && hooks.onLib())
        .on('broadcast', { event: 'ink' }, ({ payload }) => hooks.onInk && hooks.onInk(payload))
        .on('broadcast', { event: 'inkl' }, ({ payload }) => hooks.onInkLive && hooks.onInkLive(payload))
        .on('broadcast', { event: 'inkp' }, ({ payload }) => hooks.onInkPage && hooks.onInkPage(payload))
        .on('broadcast', { event: 'marks' }, ({ payload }) => hooks.onMarks && hooks.onMarks(payload))
        .on('presence', { event: 'sync' }, () => {
          st.members = Object.values(ch.presenceState()).flat().map(m => ({ name: m.name, role: m.role }));
          emit();
        });
      await new Promise((res, rej) => {
        let done = false;
        const timer = setTimeout(() => { if (!done) { done = true; rej(new Error('실시간 서버 응답 없음 (20초 초과)')); } }, 20000);
        ch.subscribe((status, err) => {
          if (status === 'SUBSCRIBED') {
            tracked = st.role; ch.track({ name: cfg.name, role: st.role });
            set('on');
            if (!done) { done = true; clearTimeout(timer); res(); }
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            if (!done) { done = true; clearTimeout(timer); rej(err || new Error(status)); }
            else set('error', explain('realtime', err || new Error(status)));
          } else if (status === 'CLOSED' && st.status === 'on') {
            set('off');
          }
        });
      });
    } catch (e) {
      console.warn('연결 실패', stage, e);
      set('error', explain(stage, e));
      throw e;
    }
  }

  async function disconnect() {
    if (ch) { try { await ch.unsubscribe(); } catch (_) {} }
    if (client && ch) { try { client.removeChannel(ch); } catch (_) {} }
    clearTimeout(trackT); trackT = null; tracked = null;
    ch = null; client = null; st.members = [];
    if (st.status !== 'off') set('off');
  }

  const on = () => st.status === 'on';
  function need() { if (!on()) throw new Error('밴드에 연결되어 있지 않습니다'); }
  function send(event, payload) {
    if (!on() || !ch) return;
    ch.send({ type: 'broadcast', event, payload: { ...payload, from: cfg.name } });
  }
  /* 역할을 서버(접속자 목록)에 알리기. 따라가기를 빠르게 껐다 켜도 마지막 값만 한 번 보낸다.
     (짧은 시간에 너무 많이 보내면 실시간 서버가 연결을 끊는다) */
  let trackT = null, tracked = null;
  function pushRole(force) {
    clearTimeout(trackT); trackT = null;
    if (!on() || !ch) return;
    if (!force && tracked === st.role) return;
    tracked = st.role;
    Promise.resolve(ch.track({ name: cfg.name, role: st.role })).catch(() => { tracked = null; });
  }
  async function setRole(role, { force = false } = {}) {
    st.role = role;
    emit();
    clearTimeout(trackT);
    // 리더가 되거나 그만둘 때는 바로, 따라가기 켬/끔은 모아서
    const now = force || role === 'lead' || tracked === 'lead';
    if (now) pushRole(force); else trackT = setTimeout(() => pushRole(false), 350);
  }
  const path = id => `${cfg.band}/${id}.pdf`;
  const apath = id => `${cfg.band}/audio/${id}`;
  const ok = r => {
    if (!r.error) return r.data;
    const m = r.error.message || '';
    throw new Error(/marks/.test(m) ? '서버에 구간 저장 칸이 없습니다. supabase.sql을 SQL Editor에서 다시 실행하세요.'
      : /permission denied/i.test(m) ? '테이블 사용 권한이 없습니다. 새 supabase.sql을 SQL Editor에서 다시 실행하세요.'
      : /events|rsvps/.test(m) && /exist|find|schema/i.test(m) ? '일정 기능용 테이블이 없습니다. 새 supabase.sql을 SQL Editor에서 다시 실행하세요.' : m);
  };

  async function pushSong(song, blob) {
    need();
    if (blob) ok(await client.storage.from(BUCKET).upload(path(song.id), blob, { upsert: true, contentType: 'application/pdf' }));
    const row = {
      id: song.id, band: cfg.band, title: song.title, artist: song.artist || '', key: song.key || '',
      bpm: song.bpm ? Number(song.bpm) : null, memo: song.memo || '', pages: song.pages || null, marks: song.marks || [],
      audio: song.audio && !song.audio.local ? song.audio : null, lyrics: song.lyrics || '', folder: song.folder || '', part: song.part || '', ord: typeof song.ord === 'number' ? song.ord : null, updated_at: new Date(song.updated || Date.now()).toISOString(),
    };
    // 서버가 예전 구조(음원·가사·폴더 칸 없음)면 그 칸만 빼고 저장한다. 서버는 없는 칸을 한 번에 하나씩 알려 주므로
    // 알려 준 칸을 빼고 다시, 더 이상 없을 때까지. 값이 실제로 있던 칸만 알린다(빈 칸은 잃을 것이 없다)
    const OPT = [['lyrics', '가사'], ['audio', '음원 정보'], ['folder', '곡 폴더'], ['part', '파트 이름'], ['ord', '파트 순서']];
    const has = v => v != null && v !== '' && !(Array.isArray(v) && !v.length);
    const missing = [];
    let r = await client.from('songs').upsert(row);
    const named = () => r.error && /column/i.test(r.error.message || '') && OPT.find(([col]) => col in row && new RegExp(`'${col}'|"${col}"|\\b${col}\\b column`).test(r.error.message));
    for (let c; (c = named());) { if (has(row[c[0]])) missing.push(c[1]); delete row[c[0]]; r = await client.from('songs').upsert(row); }
    if (missing.length) {
      ok(r);
      send('lib', {});
      throw Object.assign(new Error(`악보는 공유됐지만 ${missing.join('·')}는 서버에 저장하지 못했습니다. 새 supabase.sql을 Supabase SQL Editor에서 다시 실행하세요.`), { partial: true });
    }
    ok(r);
    send('lib', {});
  }
  async function uploadFile(id, blob) {
    need();
    ok(await client.storage.from(BUCKET).upload(path(id), blob, { upsert: true, contentType: 'application/pdf' }));
  }
  async function deleteSong(id) {
    need();
    await client.storage.from(BUCKET).remove([path(id), apath(id)]);
    ok(await client.from('annotations').delete().eq('band', cfg.band).eq('song_id', id));
    ok(await client.from('songs').delete().eq('band', cfg.band).eq('id', id));
    send('lib', {});
  }
  async function pushSet(s) {
    need();
    ok(await client.from('setlists').upsert({
      id: s.id, band: cfg.band, name: s.name, song_ids: s.songIds, updated_at: new Date(s.updated || Date.now()).toISOString(),
      ...(s.folder ? { folder: s.folder } : 'folder' in s ? { folder: '' } : {}),
    }));
    send('lib', {});
  }
  async function deleteSet(id) {
    need();
    ok(await client.from('setlists').delete().eq('band', cfg.band).eq('id', id));
    send('lib', {});
  }
  // 빈 폴더(곡) 목록: 악보가 들어 있는 폴더는 곡 정보로 알 수 있고, 아직 비어 있는 폴더만 여기 있어도 된다
  async function pushFolder(f, table = 'folders') {
    need();
    ok(await client.from(table).upsert({ id: f.id, band: cfg.band, name: f.name, updated_at: new Date(f.updated || Date.now()).toISOString() }));
    send('lib', {});
  }
  async function deleteFolder(id, table = 'folders') {
    need();
    ok(await client.from(table).delete().eq('band', cfg.band).eq('id', id));
    send('lib', {});
  }
  // 서버에 folders 표가 없으면(예전 supabase.sql) null
  async function pullFolders(table = 'folders') {
    need();
    try { const r = await client.from(table).select('*').eq('band', cfg.band); return r.error ? null : r.data || []; } catch (_) { return null; }
  }
  async function pullAll() {
    need();
    const [a, b] = await Promise.all([
      client.from('songs').select('*').eq('band', cfg.band),
      client.from('setlists').select('*').eq('band', cfg.band),
    ]);
    return { songs: ok(a), sets: ok(b) };
  }
  // 받는 양을 보여 주려고 서명 주소로 직접 받는다. 안 되면 예전 방식으로 받는다.
  async function download(id, onProg) {
    need();
    if (onProg && window.ReadableStream) {
      try {
        const u = await client.storage.from(BUCKET).createSignedUrl(path(id), 600);
        if (u.error || !u.data || !u.data.signedUrl) throw new Error('no url');
        const res = await fetch(u.data.signedUrl);
        if (!res.ok || !res.body) throw new Error('HTTP ' + res.status);
        const total = +res.headers.get('content-length') || 0, rd = res.body.getReader(), parts = [];
        let got = 0;
        for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; onProg(got, total); }
        return new Blob(parts, { type: 'application/pdf' });
      } catch (_) { /* 아래 방식으로 */ }
    }
    return ok(await client.storage.from(BUCKET).download(path(id)));
  }
  /* 연습 음원 */
  async function uploadAudio(id, blob) {
    need();
    ok(await client.storage.from(BUCKET).upload(apath(id), blob, { upsert: true, contentType: blob.type || 'audio/mpeg' }));
  }
  async function downloadAudio(id) { need(); return ok(await client.storage.from(BUCKET).download(apath(id))); }
  async function removeAudio(id) { need(); await client.storage.from(BUCKET).remove([apath(id)]); }

  /* 합주 일정과 참석 여부 */
  async function pushEvent(e) {
    need();
    const row = {
      id: e.id, band: cfg.band, title: e.title, kind: e.kind || '합주', series: e.series || null, starts: e.start, ends: e.end || '', place: e.place || '',
      set_id: e.setId || null, memo: e.memo || '', updated_at: new Date(e.updated || Date.now()).toISOString(),
    };
    let r = await client.from('events').upsert(row);
    // 서버가 예전 구조(종류·반복 칸 없음)여도 일정은 저장되게 한다
    if (r.error && /kind|series/.test(r.error.message || '')) { delete row.kind; delete row.series; r = await client.from('events').upsert(row); ok(r); send('lib', {}); evOld = true; return; }
    ok(r);
    send('lib', {});
  }
  async function deleteEvent(id) {
    need();
    ok(await client.from('rsvps').delete().eq('band', cfg.band).eq('event_id', id));
    ok(await client.from('events').delete().eq('band', cfg.band).eq('id', id));
    send('lib', {});
  }
  async function setRsvp(eventId, name, status) {
    need();
    ok(await client.from('rsvps').upsert({ band: cfg.band, event_id: eventId, name, status, updated_at: new Date().toISOString() }, { onConflict: 'band,event_id,name' }));
    send('lib', {});
  }
  async function pullEvents() {
    need();
    const [a, b] = await Promise.all([
      client.from('events').select('*').eq('band', cfg.band),
      client.from('rsvps').select('*').eq('band', cfg.band),
    ]);
    return { events: ok(a), rsvps: ok(b) };
  }

  async function pushInk(songId, page, strokes, notify = true) {
    need();
    ok(await client.from('annotations').upsert({
      band: cfg.band, song_id: songId, page, strokes, updated_by: cfg.name, updated_at: new Date().toISOString(),
    }, { onConflict: 'band,song_id,page' }));
    if (notify) send('ink', { songId, page }); // 실시간으로 이미 보낸 쪽은 다시 알리지 않는다
  }
  async function pullInk(songId) {
    need();
    return ok(await client.from('annotations').select('page,strokes').eq('band', cfg.band).eq('song_id', songId));
  }

  return {
    hooks, state: st, connect, disconnect, normUrl, normKey, setRole, send, isOn: on, name: () => cfg && cfg.name,
    pushSong, uploadFile, deleteSong, pushSet, deleteSet, pushFolder, deleteFolder, pullFolders, pullAll, download, pushInk, pullInk,
    uploadAudio, downloadAudio, removeAudio, pushEvent, deleteEvent, setRsvp, pullEvents,
    get evOld() { return evOld; },
  };
})();
