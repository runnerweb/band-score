/* 밴드 공유: Supabase (DB + 파일 저장소 + 실시간 채널).
   연결하지 않으면 앱은 이 기기 안에서만 동작한다. */
const Sync = (() => {
  'use strict';
  let client = null, ch = null, cfg = null;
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

  async function connect(c) {
    await disconnect();
    cfg = { ...c, url: c.url.trim().replace(/\/+$/, ''), key: c.key.trim(), band: c.band.trim() };
    set('connecting');
    try {
      await loadLib();
      client = window.supabase.createClient(cfg.url, cfg.key, { auth: { persistSession: false } });
      const test = await client.from('songs').select('id').limit(1);
      if (test.error) throw new Error(test.error.message);
      ch = client.channel('band:' + cfg.band, {
        config: { broadcast: { self: false }, presence: { key: cfg.name + '#' + Math.random().toString(36).slice(2, 7) } },
      });
      ch.on('broadcast', { event: 'nav' }, ({ payload }) => hooks.onNav && hooks.onNav(payload))
        .on('broadcast', { event: 'lead' }, ({ payload }) => hooks.onLead && hooks.onLead(payload))
        .on('broadcast', { event: 'hello' }, ({ payload }) => hooks.onHello && hooks.onHello(payload))
        .on('broadcast', { event: 'lib' }, () => hooks.onLib && hooks.onLib())
        .on('broadcast', { event: 'ink' }, ({ payload }) => hooks.onInk && hooks.onInk(payload))
        .on('presence', { event: 'sync' }, () => {
          st.members = Object.values(ch.presenceState()).flat().map(m => ({ name: m.name, role: m.role }));
          emit();
        });
      await new Promise((res, rej) => {
        let done = false;
        ch.subscribe((status, err) => {
          if (status === 'SUBSCRIBED') {
            ch.track({ name: cfg.name, role: st.role });
            set('on');
            if (!done) { done = true; res(); }
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            set('error', (err && err.message) || '실시간 채널 연결 실패');
            if (!done) { done = true; rej(new Error(st.error)); }
          } else if (status === 'CLOSED' && st.status === 'on') {
            set('off');
          }
        });
      });
    } catch (e) {
      let msg = e.message || String(e);
      if (/fetch|network|load failed/i.test(msg)) msg = 'Supabase 주소에 접속할 수 없습니다. URL과 인터넷 연결을 확인하세요.';
      else if (/api key|jwt|apikey|unauthorized|invalid/i.test(msg)) msg = '키가 올바르지 않습니다. Publishable key(sb_publishable_...)를 끝까지 복사했는지 확인하세요. Secret key는 넣으면 안 됩니다.';
      else if (/relation|does not exist|schema cache/i.test(msg)) msg = '테이블이 없습니다. supabase.sql을 SQL Editor에서 실행했는지 확인하세요.';
      set('error', msg);
      throw e;
    }
  }

  async function disconnect() {
    if (ch) { try { await ch.unsubscribe(); } catch (_) {} }
    if (client && ch) { try { client.removeChannel(ch); } catch (_) {} }
    ch = null; client = null; st.members = [];
    if (st.status !== 'off') set('off');
  }

  const on = () => st.status === 'on';
  function need() { if (!on()) throw new Error('밴드에 연결되어 있지 않습니다'); }
  function send(event, payload) {
    if (!on() || !ch) return;
    ch.send({ type: 'broadcast', event, payload: { ...payload, from: cfg.name } });
  }
  async function setRole(role) {
    st.role = role;
    if (on() && ch) await ch.track({ name: cfg.name, role });
    emit();
  }
  const path = id => `${cfg.band}/${id}.pdf`;
  const ok = r => {
    if (!r.error) return r.data;
    const m = r.error.message || '';
    throw new Error(/marks/.test(m) ? '서버에 구간 저장 칸이 없습니다. supabase.sql을 SQL Editor에서 다시 실행하세요.' : m);
  };

  async function pushSong(song, blob) {
    need();
    if (blob) ok(await client.storage.from(BUCKET).upload(path(song.id), blob, { upsert: true, contentType: 'application/pdf' }));
    ok(await client.from('songs').upsert({
      id: song.id, band: cfg.band, title: song.title, artist: song.artist || '', key: song.key || '',
      bpm: song.bpm ? Number(song.bpm) : null, memo: song.memo || '', pages: song.pages || null, marks: song.marks || [],
      updated_at: new Date(song.updated || Date.now()).toISOString(),
    }));
    send('lib', {});
  }
  async function deleteSong(id) {
    need();
    await client.storage.from(BUCKET).remove([path(id)]);
    ok(await client.from('annotations').delete().eq('band', cfg.band).eq('song_id', id));
    ok(await client.from('songs').delete().eq('band', cfg.band).eq('id', id));
    send('lib', {});
  }
  async function pushSet(s) {
    need();
    ok(await client.from('setlists').upsert({
      id: s.id, band: cfg.band, name: s.name, song_ids: s.songIds, updated_at: new Date(s.updated || Date.now()).toISOString(),
    }));
    send('lib', {});
  }
  async function deleteSet(id) {
    need();
    ok(await client.from('setlists').delete().eq('band', cfg.band).eq('id', id));
    send('lib', {});
  }
  async function pullAll() {
    need();
    const [a, b] = await Promise.all([
      client.from('songs').select('*').eq('band', cfg.band),
      client.from('setlists').select('*').eq('band', cfg.band),
    ]);
    return { songs: ok(a), sets: ok(b) };
  }
  async function download(id) {
    need();
    return ok(await client.storage.from(BUCKET).download(path(id)));
  }
  async function pushInk(songId, page, strokes) {
    need();
    ok(await client.from('annotations').upsert({
      band: cfg.band, song_id: songId, page, strokes, updated_by: cfg.name, updated_at: new Date().toISOString(),
    }, { onConflict: 'band,song_id,page' }));
    send('ink', { songId, page });
  }
  async function pullInk(songId) {
    need();
    return ok(await client.from('annotations').select('page,strokes').eq('band', cfg.band).eq('song_id', songId));
  }

  return {
    hooks, state: st, connect, disconnect, setRole, send, isOn: on, name: () => cfg && cfg.name,
    pushSong, deleteSong, pushSet, deleteSet, pullAll, download, pushInk, pullInk,
  };
})();
