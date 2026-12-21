{
'use strict';
/* ---------- 공통 ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2, 10));
const clone = v => JSON.parse(JSON.stringify(v ?? null));
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
// 폰·태블릿: 화면 자판은 사용자가 입력칸을 직접 누를 때만 뜨게 한다(앱이 알아서 입력칸에 커서를 두지 않음)
const TOUCH = matchMedia('(pointer: coarse)');
const typingEl = el => !!el && (el.matches('textarea, [contenteditable]:not([contenteditable=false])') || (el.matches('input') && !/^(checkbox|radio|button|submit|reset|range|color|file|image|hidden)$/.test(el.type)));
function focusField(el, select = false) {
  if (!el || TOUCH.matches) return;
  el.focus();
  if (select && el.select) el.select();
}
// 대화상자를 열 때 브라우저가 첫 입력칸에 커서를 두며 자판을 띄우는 것을 막는다(대화상자 자체에 초점)
function openDlg(d) {
  if (TOUCH.matches) { d.tabIndex = -1; d.autofocus = true; }
  d.showModal();
  if (TOUCH.matches && typingEl(document.activeElement)) { document.activeElement.blur(); d.focus({ preventScroll: true }); }
}

const CDN = window.BS_CDN; // 미리보기(demo-index.html)에서만 CDN 사용
const PDF_OK = typeof window.pdfjsLib !== 'undefined';
if (PDF_OK) pdfjsLib.GlobalWorkerOptions.workerSrc = CDN ? CDN + 'pdf.worker.min.js' : 'vendor/pdf.worker.min.js';
else if (window.bsShowError) window.bsShowError('PDF 엔진(vendor/pdf.min.js)을 불러오지 못했습니다. GitHub 저장소에 vendor 폴더가 올라갔는지 확인하세요.\n기기 정보: ' + navigator.userAgent);
const needPdf = () => { if (!PDF_OK) throw new Error('PDF 엔진이 없어 악보를 열 수 없습니다'); };
const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const STANDALONE = matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches || navigator.standalone === true;
const PDF_OPTS = CDN ? {} : { cMapUrl: 'vendor/cmaps/', cMapPacked: true, standardFontDataUrl: 'vendor/standard_fonts/' };
// PDF 해석기(워커)를 곡마다 새로 띄우지 않고 하나를 같이 쓴다(곡 여는 시간·메모리 절약)
let pdfW = null;
function openPdf(data) {
  if (!pdfW) { try { pdfW = new pdfjsLib.PDFWorker(); } catch (_) { pdfW = null; } }
  return pdfjsLib.getDocument({ data, ...PDF_OPTS, ...(pdfW ? { worker: pdfW } : {}) }).promise;
}
const mb = n => (n / 1048576).toFixed(n < 10485760 ? 1 : 0) + 'MB';

let toastT;
function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.remove('on'), ms);
}
function ask(msg, yes = '확인') {
  const d = $('#askDlg');
  $('#askMsg').textContent = msg;
  $('#askYes').textContent = yes;
  d.returnValue = '';
  openDlg(d);
  return new Promise(res => d.addEventListener('close', () => res(d.returnValue === 'yes'), { once: true }));
}

/* ---------- 상태 ---------- */
const APP_VERSION = 'v98'; // sw.js의 VERSION과 같이 올린다
const S = { songs: [], sets: [], folders: [], setFolders: [], events: [], rsvps: [], evErr: '', cfg: {}, openSetId: null };
const songById = id => S.songs.find(s => s.id === id);
const setById = id => S.sets.find(s => s.id === id);

async function loadAll() {
  // 첫 화면이 빨리 뜨게 한꺼번에 읽는다
  const [songs, sets, folders, setFolders, events, rsvps, cfg, mode] = await Promise.all([
    DB.all('songs'), DB.all('sets'), DB.get('kv', 'folders'), DB.get('kv', 'setFolders'), DB.all('events'), DB.all('rsvps'), DB.get('kv', 'cfg'), DB.get('kv', 'mode')]);
  Object.assign(S, { songs, sets, folders: folders || [], setFolders: setFolders || [], events, rsvps, cfg: cfg || {} });
  V.mode = mode || (Math.min(screen.width, screen.height) < 600 ? 'width' : 'page');
}

/* ---------- 탭 ---------- */
function showTab(name) {
  if (SEL.kind && SEL.kind !== name && !(SEL.kind === 'setsongs' && name === 'sets')) selEnd();
  for (const b of $$('.tabs button')) b.classList.toggle('on', b.dataset.tab === name);
  for (const v of $$('.view')) v.hidden = v.id !== 'tab-' + name;
  if (name === 'sets') renderSets();
  if (name === 'events') renderEvents();
}
for (const b of $$('[data-tab]')) b.addEventListener('click', () => showTab(b.dataset.tab));

/* ---------- 곡 목록 ---------- */
const initial = t => { const c = [...String(t || '').trim()][0] || '♪'; return c.toUpperCase(); };
/* 곡 폴더: 한 곡에 악기 파트별 악보가 여러 개일 때 같은 '곡(폴더)' 이름으로 묶는다. 파트마다 파일·필기·구간은 따로 */
const folderOf = s => (s && typeof s.folder === 'string' ? s.folder.trim() : '');
const songName = s => (s ? folderOf(s) || s.title : '');
const partName = s => (s ? (s.part || '').trim() || s.title : '');
const songLabel = s => (s ? (folderOf(s) ? `${folderOf(s)} · ${partName(s)}` : s.title) : '');
const PART_ORDER = ['전체', '총보', '보컬', '코러스', '기타', '리드 기타', '리듬 기타', '어쿠스틱 기타', '베이스', '키보드', '피아노', '신스', '드럼', '퍼커션', '브라스', '스트링'];
const partRank = s => { const i = PART_ORDER.indexOf((s.part || '').trim()); return i < 0 ? 99 : i; };
// 폴더 안 순서: 끌어서 정한 순서(ord)가 있으면 그 순서, 없으면 악기 순서
const partKey = s => (typeof s.ord === 'number' ? s.ord : 1e6 + partRank(s));
const byPart = (a, b) => partKey(a) - partKey(b) || partName(a).localeCompare(partName(b), 'ko');
const folderParts = f => S.songs.filter(s => folderOf(s) === f).sort(byPart);
// 셋리스트에서는 폴더 하나가 곡 하나다. 'f:폴더이름'으로 넣고, 열 때 각 멤버의 파트로 바뀐다(myPartOf).
// songKey: 셋리스트에 넣을 값(폴더 안 악보면 'f:폴더', 아니면 곡 id). 'f:…'는 그대로
const songKey = id => { const s = songById(id), f = folderOf(s); return f ? folderEntry(f) : id; };
const folderRep = f => { const p = folderParts(f); return p.length ? myPartOf(p[0].id) : null; };
// 빈 폴더도 같은 'f:폴더이름'. 나중에 파트 악보를 넣으면 그 악보가 열린다
const isFE = id => typeof id === 'string' && id.startsWith('f:');
const entryId = id => (isFE(id) ? folderRep(id.slice(2)) : id);
const entrySong = id => songById(entryId(id));
const entryName = id => (isFE(id) ? id.slice(2) : songName(songById(id)));
function folderEntry(f) { return 'f:' + f; }
// 이 폴더에 악보가 하나라도 있나 / '폴더 추가'로 만든 빈 폴더 기록이 있나
const folderHas = f => S.songs.some(s => folderOf(s) === f);
const folderKept = f => S.folders.some(x => x.name === f);
// 셋리스트 항목 고치기: fn(id)가 undefined면 그대로, null이면 빼고, 값이면 바꾼다.
// 바뀐 항목만 같은 곡이 이미 있을 때 뺀다(일부러 두 번 넣은 앙코르 곡 등은 건드리지 않는다)
function remapSets(fn) {
  const dirty = [];
  for (const set of S.sets) {
    const vals = set.songIds.map(fn);
    if (vals.every(v => v === undefined)) continue;
    const seen = new Set(set.songIds.filter((_, i) => vals[i] === undefined).map(songKey)), next = [];
    set.songIds.forEach((id, i) => {
      const v = vals[i], k = v && songKey(v);
      if (v === undefined) next.push(id);
      else if (v && !seen.has(k)) { seen.add(k); next.push(v); }
    });
    if (next.length !== set.songIds.length || next.some((x, i) => x !== set.songIds[i])) { set.songIds = next; dirty.push(set); }
  }
  return Promise.all(dirty.map(saveSet));
}
// 폴더 이름이 바뀌거나 폴더가 없어지면 셋리스트의 빈 폴더 항목도 고친다(to가 없으면 뺀다)
const fixSetEntries = (from, to) => remapSets(id => (id === folderEntry(from) ? to || null : undefined));
// 악보를 지우거나(to 없음) 폴더 to로 옮기기('' = 폴더에서 빼기) '전에' 부른다.
// 폴더 곡은 'f:폴더'로 들어 있어서 파트 하나가 빠져도 그대로다. 파트가 모두 빠질 때만 고친다:
// 옮기면 옮겨 간 곳(새 폴더, 또는 폴더 없는 내 파트)을 따라가고(빈 폴더로 남더라도),
// 지우면 셋리스트에서 뺀다. 단 빈 폴더로 남는 폴더('폴더 추가'로 만든 것)는 나중에 악보를 넣을 자리로 둔다
function setsLosing(list, to) {
  const ids = new Set(list.map(s => s.id)), del = to === undefined, map = new Map();
  for (const f of new Set(list.map(folderOf).filter(Boolean))) {
    const parts = folderParts(f);
    if (parts.some(p => !ids.has(p.id))) continue; // 남는 파트가 있다
    if (del && folderKept(f)) continue; // 빈 폴더로 남는다
    map.set(folderEntry(f), del ? null : to ? folderEntry(to) : myPartOf(parts[0].id));
  }
  return remapSets(id => {
    if (map.has(id)) return map.get(id);
    if (!del || !ids.has(id)) return undefined;
    // 예전 방식(파트 id)으로 남아 있던 항목: 폴더가 남으면 폴더로, 아니면 빼기
    const f = folderOf(songById(id));
    return f && !map.has(folderEntry(f)) ? folderEntry(f) : null;
  });
}
// 악보를 폴더 f로 옮기거나(f가 ''면 폴더에서 빼기) 할 때 셋리스트를 함께 맞춘다. apply()가 곡을 실제로 고치고 저장한다.
// 옮긴 뒤: 폴더 없던 곡이 폴더로 들어가면 'f:폴더'로 바꾸고, 같은 곡이 이미 있으면 그 항목만 뺀다
async function refile(list, f, apply) {
  const moving = list.filter(s => folderOf(s) !== f), ids = new Set(moving.map(s => s.id));
  await setsLosing(moving, f);
  await apply();
  if (f && ids.size) await remapSets(id => (ids.has(id) ? folderEntry(f) : undefined));
}
// 예전 셋리스트(폴더 곡을 대표 파트 id로 넣던 것)를 'f:폴더'로 바꾼다. 같은 곡이 두 번 되면 바뀐 쪽만 뺀다.
// clean: 악보도 빈 폴더 기록도 없는 폴더 항목은 뺀다. 혼자 쓸 때만 켠다.
// 밴드에서는 켜지 않는다: 다른 멤버가 폴더를 옮기는 중(셋리스트가 악보보다 먼저 올라감)에 받으면 멀쩡한 곡을 지워 버린다.
// 그런 항목은 셋리스트에 빈 폴더로 보이고 재생할 때 건너뛰며, ✕로 뺄 수 있다
const normSets = clean => remapSets(id => {
  if (!isFE(id)) return folderOf(songById(id)) ? songKey(id) : undefined;
  const f = id.slice(2);
  return clean && !folderHas(f) && !folderKept(f) ? null : undefined;
});
// 악보 지우기(밴드 공유본 포함). 셋리스트에서 폴더 곡이 빠지지 않게 먼저 고친다.
// 다른 멤버가 지운 것을 받을 때는 셋리스트도 서버에서 오므로 removeLocalSong만 쓴다
async function deleteSongs(list) {
  await setsLosing(list);
  for (const s of list) {
    if (V.open && V.song && V.song.id === s.id) { if (location.hash === '#play') history.back(); closeViewer(); }
    if (s.synced && Sync.isOn()) { try { await Sync.deleteSong(s.id); } catch (e) { toast(`'${s.title}' 밴드에서 지우지 못했습니다: ${e.message}`); } }
    await removeLocalSong(s.id);
  }
}
// 셋리스트는 곡 폴더로만 담는다. 폴더 없는 낱개 곡은 곡 제목과 같은 이름의 폴더로 정리한 뒤 넣는다
// (같은 이름 폴더가 이미 있으면 그 폴더의 파트로 들어간다. 셋리스트 안의 옛 항목도 'f:폴더'로 함께 바뀐다)
const looseName = s => (s.title || '').trim() || '제목 없음';
async function folderize(ids) {
  const loose = [...new Set(ids)].map(id => !isFE(id) && songById(id)).filter(s => s && !folderOf(s));
  for (const s of loose) await moveToFolder([s], looseName(s));
  return loose.length;
}
// 셋리스트에 남아 있는 낱개 곡 항목(예전에 넣은 것)을 폴더로 정리한다
async function folderizeSets() {
  const ids = S.sets.flatMap(st => st.songIds).filter(id => !isFE(id));
  if (ids.length && await folderize(ids)) { renderSongs(); renderSets(); }
}
function addToSet(set, ids) {
  const have = new Set(set.songIds.map(songKey)), add = [];
  for (const id of ids) { const k = id && songKey(id); if (!k || have.has(k)) continue; have.add(k); add.push(k); }
  set.songIds = set.songIds.concat(add);
  return add;
}
// 파일 이름에서 악기 파트를 짐작한다(파트 칸 기본값)
function guessPart(name) {
  const t = String(name || '').toLowerCase();
  const rules = [[/드럼|drum/, '드럼'], [/베이스|bass/, '베이스'], [/리드\s*기타|lead\s*(gtr|guitar)/, '리드 기타'], [/리듬\s*기타|rhythm\s*(gtr|guitar)/, '리듬 기타'], [/어쿠스틱|acoustic/, '어쿠스틱 기타'],
    [/기타|guitar|gtr/, '기타'], [/키보드|건반|keys?\b|keyboard/, '키보드'], [/피아노|piano/, '피아노'], [/신스|synth/, '신스'], [/코러스|chorus|backing/, '코러스'], [/보컬|vocal|vox|멜로디|melody/, '보컬'],
    [/총보|full\s*score|score/, '총보'], [/퍼커션|perc/, '퍼커션'], [/브라스|brass|horn/, '브라스'], [/스트링|string/, '스트링']];
  for (const [re, p] of rules) if (re.test(t)) return p;
  return '';
}
const openFolders = new Set();
// 모든 폴더 이름: 악보가 든 폴더 + 아직 빈 폴더
const allFolderNames = () => [...new Set([...S.songs.map(folderOf), ...S.folders.map(f => f.name)].filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ko'));
const folderOpts = () => allFolderNames().map(x => `<option value="${esc(x)}">`).join('');
const saveFolders = () => DB.put('kv', S.folders, 'folders');
let folderWarned = false;
async function folderUp(f, sets) {
  f.dirty = true;
  if (Sync.isOn()) {
    try { await Sync.pushFolder(f, sets ? 'set_folders' : 'folders'); f.synced = true; delete f.dirty; }
    catch (e) {
      if (!folderWarned) { folderWarned = true; toast('빈 폴더를 밴드 멤버와 공유하려면 Supabase SQL Editor에서 새 supabase.sql을 한 번 더 실행하세요. (지금은 이 기기에만 있음)', 6000); }
    }
  }
  await (sets ? saveSetFolders() : saveFolders());
}
/* 셋리스트 폴더: 셋리스트를 '공연', '정기 합주' 같은 폴더로 묶는다 */
const setFolderOf = s => (s && typeof s.folder === 'string' ? s.folder.trim() : '');
const saveSetFolders = () => DB.put('kv', S.setFolders, 'setFolders');
const allSetFolderNames = () => [...new Set([...S.sets.map(setFolderOf), ...S.setFolders.map(f => f.name)].filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ko'));
const openSetFolders = new Set();
function songRow(s, inFolder) {
  const label = inFolder ? partName(s) : s.title, sub = inFolder ? (s.part && s.part.trim() && s.title !== s.part.trim() ? s.title : '') : s.artist;
  return `
    <li class="row${inFolder ? ' part' : ''}" data-id="${esc(s.id)}">
      <button class="mono${s.audio ? ' has-audio' : ''}" data-act="open" tabindex="-1" aria-hidden="true">${esc(initial(label))}</button>
      <button class="open" data-act="open"><span class="t">${esc(label)}</span>${sub ? `<span class="sub">${esc(sub)}</span>` : ''}</button>
      <span class="meta">${s.key ? `<b class="key">${esc(s.key)}</b>` : ''}${s.bpm ? `<span class="bpm">${esc(s.bpm)} BPM</span>` : ''}${s.audio ? `<span class="aud">${isYt(s.audio) ? '유튜브' : '음원'}</span>` : ''}<span class="pg-n">${esc(s.pages || '?')}쪽</span>${s.synced ? '<span class="cloud">공유</span>' : ''}</span>
      <button class="icon" data-act="edit" aria-label="${esc(songLabel(s))} 정보 편집">⋯</button>
    </li>`;
}
function renderSongs() {
  const q = $('#q').value.trim().toLowerCase();
  const hit = s => !q || `${s.title} ${s.artist || ''} ${folderOf(s)} ${s.part || ''}`.toLowerCase().includes(q);
  // 폴더 없는 곡은 한 줄, 폴더는 한 줄(누르면 파트 목록이 펼쳐짐)
  const items = [], seen = new Set();
  for (const s of S.songs) {
    const f = folderOf(s);
    if (!f) { if (hit(s)) items.push({ name: s.title, s }); continue; }
    if (seen.has(f)) continue; seen.add(f);
    const parts = folderParts(f), shown = parts.filter(hit);
    if (shown.length) items.push({ name: f, f, parts, shown });
  }
  for (const fo of S.folders) {
    if (seen.has(fo.name)) continue; seen.add(fo.name);
    if (!q || fo.name.toLowerCase().includes(q)) items.push({ name: fo.name, f: fo.name, parts: [], shown: [] });
  }
  items.sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  $('#songList').innerHTML = items.map(it => {
    if (it.s) return songRow(it.s);
    const open = openFolders.has(it.f) || (q && it.shown.length);
    const anyAudio = it.parts.some(s => s.audio), shared = it.parts.some(s => s.synced);
    const names = it.parts.map(partName);
    return `
    <li class="row folder${open ? ' open' : ''}" data-folder="${esc(it.f)}">
      <button class="mono fold${anyAudio ? ' has-audio' : ''}" data-act="fold" tabindex="-1" aria-hidden="true">${esc(initial(it.f))}${it.parts.length ? `<b class="fcount">${it.parts.length}</b>` : ''}</button>
      <button class="open" data-act="fold" aria-expanded="${open ? 'true' : 'false'}"><span class="t">${esc(it.f)}</span><span class="sub">${it.parts.length ? `파트 ${it.parts.length}개 · ${esc(names.slice(0, 4).join(', '))}${names.length > 4 ? ' …' : ''}` : '빈 폴더 · 눌러서 파트 악보를 넣으세요'}</span></button>
      <span class="meta">${shared ? '<span class="cloud">공유</span>' : ''}<span class="chev" aria-hidden="true"></span></span>
      <button class="icon" data-act="frename" aria-label="${esc(it.f)} 폴더 이름 바꾸기·삭제">⋯</button>
    </li>` + (open ? (q ? it.shown : it.parts).map(s => songRow(s, true)).join('') + `
    <li class="row addpart" data-folder="${esc(it.f)}"><button class="open" data-act="addpart"><span class="t">＋ 이 곡에 파트 악보 추가</span></button></li>
    <li class="row addpart toset" data-folder="${esc(it.f)}"><button class="open" data-act="ftoset"><span class="t">♫ 이 곡을 셋리스트에 추가</span></button></li>` + (it.parts.length ? `` : `
    <li class="row addpart delfolder" data-folder="${esc(it.f)}"><button class="open" data-act="delfolder"><span class="t">빈 폴더 삭제</span></button></li>`) : '');
  }).join('');
  const any = S.songs.length + S.folders.length > 0;
  $('#songsEmpty').hidden = any;
  showCount('#songCount', new Set([...S.songs.map(s => folderOf(s) || '\u0000' + s.id), ...S.folders.map(f => f.name)]).size, '곡');
  $('.search').hidden = !any;
  if (any && !items.length) $('#songList').innerHTML = '<li class="row"><span class="open mute">검색 결과가 없습니다</span></li>';
  if (SEL.kind === 'songs') selDecorate();
}
$('#q').addEventListener('input', renderSongs);
$('#songList').addEventListener('click', e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const row = b.closest('.row'), id = row.dataset.id;
  if (b.dataset.act === 'fold') { const f = row.dataset.folder; if (openFolders.has(f)) openFolders.delete(f); else openFolders.add(f); renderSongs(); }
  else if (b.dataset.act === 'addpart') { $('#partIn').dataset.folder = row.dataset.folder; $('#partIn').click(); }
  else if (b.dataset.act === 'delfolder') askDelFolder(false, row.dataset.folder);
  else if (b.dataset.act === 'frename') openRename('songs', row.dataset.folder);
  else if (b.dataset.act === 'ftoset') openToSet([folderEntry(row.dataset.folder)], `'${row.dataset.folder}' 곡을 셋리스트에 추가`);
  else if (b.dataset.act === 'open') openSong(id);
  else editSong(id);
});

async function addFiles(files, folder = '') {
  const pdfs = [...files].filter(f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
  if (!pdfs.length) return toast('PDF 파일만 추가할 수 있습니다');
  if (!PDF_OK) return toast('PDF 엔진을 불러오지 못해 추가할 수 없습니다', 4000);
  let last = null;
  for (const [i, f] of pdfs.entries()) {
    if (pdfs.length > 1) toast(`추가하는 중 ${i + 1}/${pdfs.length}`);
    try {
      const buf = await f.arrayBuffer();
      const doc = await openPdf(new Uint8Array(buf.slice(0)));
      const song = { id: uid(), title: f.name.replace(/\.pdf$/i, '').replace(/[_]+/g, ' ').trim() || '제목 없음', artist: '', key: '', bpm: '', memo: '', pages: doc.numPages, updated: Date.now(), synced: false };
      if (folder) {
        song.folder = folder; song.part = guessPart(song.title);
        const first = folderParts(folder)[0]; // 같은 곡이면 아티스트·키·BPM은 이어받는다
        if (first) { song.artist = first.artist || ''; song.key = first.key || ''; song.bpm = first.bpm || ''; }
      }
      doc.destroy();
      const fast = await fastVersion(buf, song.pages, song.title);
      const blob = fast || new Blob([buf], { type: 'application/pdf' });
      markChecked(song.id, blob.size);
      if (fast) toast(`'${song.title}': 웹에서 저장한 느린 형식이라 빠르게 보기용으로 바꿨습니다`, 3500);
      await DB.put('files', blob, song.id);
      S.songs.push(song);
      await saveSong(song, blob);
      last = song;
    } catch (err) {
      console.error(err);
      toast(`${f.name}: PDF를 열 수 없습니다`);
    }
  }
  if (folder) openFolders.add(folder);
  renderSongs();
  if (pdfs.length === 1 && last) editSong(last.id, true);
  else if (last) toast(folder ? `'${folder}'에 파트 ${pdfs.length}개를 추가했습니다` : `${pdfs.length}곡을 추가했습니다`);
}
$('#fileIn').addEventListener('change', e => { addFiles(e.target.files); e.target.value = ''; });
$('#partIn').addEventListener('change', e => { addFiles(e.target.files, e.target.dataset.folder || ''); e.target.value = ''; });
// 폴더 추가: 곡 이름을 정하고 그 곡의 파트 PDF들을 한 번에 넣는다 (이미 있는 폴더 이름이면 그 폴더에 더한다)
function openNf(kind) {
  const sets = kind === 'sets';
  $('#nfDlg').dataset.kind = kind;
  $('#nfTitle').textContent = sets ? '셋리스트 폴더 추가' : '폴더(곡) 추가';
  $('#nfLbl').textContent = sets ? '폴더 이름' : '곡 이름';
  $('#nfName').placeholder = sets ? '예: 12월 공연' : '예: 갈채';
  $('#nfMsg').textContent = sets ? '빈 폴더를 만듭니다. 만든 뒤 폴더 안 \'＋ 이 폴더에 새 셋리스트\'를 누르거나, 셋리스트를 길게 눌러 폴더로 끌어 넣으세요.' : '빈 폴더를 만듭니다. 만든 뒤 폴더 안 \'＋ 이 곡에 파트 악보 추가\'로 PDF를 넣거나, 이미 있는 악보를 길게 눌러 폴더로 끌어 넣으세요.';
  $('#nfName').value = '';
  $('#nfList').innerHTML = (sets ? allSetFolderNames() : allFolderNames()).map(x => `<option value="${esc(x)}">`).join('');
  $('#nfName').classList.remove('bad');
  openDlg($('#nfDlg'));
  setTimeout(() => focusField($('#nfName')), 50);
}
$('#newFolder').addEventListener('click', () => openNf('songs'));
$('#newSetFolder').addEventListener('click', () => { if (SEL.kind === 'sets') selEnd(); openNf('sets'); });
async function nfGo() {
  const name = $('#nfName').value.trim();
  if (!name) { $('#nfName').classList.add('bad'); focusField($('#nfName')); return toast('곡(폴더) 이름을 입력하세요'); }
  $('#nfDlg').close('ok');
  if ($('#nfDlg').dataset.kind === 'sets') {
    openSetFolders.add(name);
    if (allSetFolderNames().includes(name)) { renderSets(); return toast(`'${name}' 폴더가 이미 있어 열어 두었습니다`); }
    const f = { id: uid(), name, updated: Date.now() };
    S.setFolders.push(f); renderSets();
    toast(`'${name}' 폴더를 만들었습니다 · 셋리스트를 길게 눌러 끌어 넣거나 폴더 안에서 새로 만드세요`, 4000);
    return folderUp(f, true);
  }
  openFolders.add(name);
  if (allFolderNames().includes(name)) { renderSongs(); showFolderRow(name); return toast(`'${name}' 폴더가 이미 있어 열어 두었습니다`); }
  const f = { id: uid(), name, updated: Date.now() };
  S.folders.push(f);
  renderSongs(); showFolderRow(name);
  toast(`'${name}' 폴더를 만들었습니다 · '＋ 이 곡에 파트 악보 추가'로 악보를 넣거나 곡을 길게 눌러 끌어 넣으세요`, 4000);
  await folderUp(f);
}
function showFolderRow(name) {
  const r = $$('#songList .row.folder').find(x => x.dataset.folder === name);
  if (r) r.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}
/* 폴더 이름 바꾸기: 안에 든 악보(셋리스트)의 폴더 이름을 모두 바꾼다. 이미 있는 이름이면 두 폴더를 합친다 */
function openRename(kind, name) {
  const fr = $('#frDlg');
  fr.dataset.kind = kind; fr.dataset.old = name;
  $('#frName').value = name; $('#frName').classList.remove('bad');
  $('#frMsg').textContent = kind === 'sets' ? '바꾼 이름은 밴드 멤버 모두에게 보입니다.' : '바꾼 이름은 밴드 멤버 모두에게 보입니다. 셋리스트에도 새 이름으로 나옵니다.';
  openDlg(fr);
  setTimeout(() => focusField($('#frName'), true), 50);
}
async function frGo() {
  const fr = $('#frDlg'), sets = fr.dataset.kind === 'sets', old = fr.dataset.old, name = $('#frName').value.trim();
  if (!name) { $('#frName').classList.add('bad'); return toast('폴더 이름을 입력하세요'); }
  if (name === old) return fr.close();
  const names = sets ? allSetFolderNames() : allFolderNames();
  if (names.includes(name) && !(await ask(`'${name}' 폴더가 이미 있습니다. 두 폴더를 하나로 합칠까요?`, '합치기'))) return;
  fr.close('ok');
  await renameFolder(sets, old, name);
}
async function renameFolder(sets, old, name) {
  const exists = (sets ? allSetFolderNames() : allFolderNames()).includes(name);
  const recs = sets ? S.setFolders : S.folders, table = sets ? 'set_folders' : 'folders';
  const opened = sets ? openSetFolders : openFolders;
  if (opened.has(old)) { opened.delete(old); opened.add(name); }
  // 빈 폴더 기록: 합치면 예전 것은 지우고, 아니면 이름만 바꾼다
  const mine = recs.filter(f => f.name === old);
  if (exists) {
    if (sets) S.setFolders = recs.filter(f => f.name !== old); else S.folders = recs.filter(f => f.name !== old);
    if (Sync.isOn()) for (const f of mine.filter(f => f.synced)) { try { await Sync.deleteFolder(f.id, table); } catch (_) {} }
    await (sets ? saveSetFolders() : saveFolders());
  } else for (const f of mine) { f.name = name; f.updated = Date.now(); await folderUp(f, sets); }
  let n = 0;
  // 빈 폴더면 셋리스트 항목만 바꾼다(파트가 있으면 아래 refile이 옮기면서 함께 바꾼다)
  if (!sets && !folderHas(old)) await fixSetEntries(old, folderEntry(name));
  if (sets) {
    for (const x of S.sets.filter(x => setFolderOf(x) === old)) { x.folder = name; await saveSet(x); n++; }
    renderSets();
  } else {
    // 내 파트 기억도 새 이름으로 옮긴다
    const pp = partPref(); if (pp[old] && !pp[name]) { pp[name] = pp[old]; delete pp[old]; try { localStorage.setItem(PARTK, JSON.stringify(pp)); } catch (_) {} }
    const moving = S.songs.filter(x => folderOf(x) === old);
    await refile(moving, name, async () => { for (const x of moving) { x.folder = name; if (exists) delete x.ord; await saveSong(x); n++; } });
    renderSongs(); renderSets();
    if (V.open) updateChrome();
  }
  toast(exists ? `'${old}' 폴더를 '${name}' 폴더에 합쳤습니다` : `폴더 이름을 '${name}'(으)로 바꿨습니다`);
}
$('#frOk').addEventListener('click', frGo);
$('#frDel').addEventListener('click', () => { const fr = $('#frDlg'); fr.close(); askDelFolder(fr.dataset.kind === 'sets', fr.dataset.old); });
/* 폴더 삭제: 비어 있으면 그냥 지우고, 안에 든 게 있으면 '폴더만 삭제'(내용은 목록으로 꺼냄) / '내용까지 삭제'를 고른다 */
function askFolderChoice(msg, allLabel) {
  const d = $('#fdDlg');
  $('#fdMsg').textContent = msg; $('#fdAll').textContent = allLabel;
  d.returnValue = ''; openDlg(d);
  return new Promise(res => d.addEventListener('close', () => res(d.returnValue), { once: true }));
}
async function askDelFolder(sets, name) {
  const inside = sets ? S.sets.filter(x => setFolderOf(x) === name) : folderParts(name);
  if (!inside.length) {
    if (!(await ask(`'${name}' 폴더를 삭제할까요?`, '삭제'))) return;
    return sets ? delSetFolder(name) : delFolder(name);
  }
  const n = inside.length, shared = Sync.isOn() && inside.some(x => x.synced);
  const msg = sets
    ? `'${name}' 폴더에 셋리스트 ${n}개가 있습니다.\n· 폴더만 삭제: 셋리스트는 목록에 그대로 남습니다.\n· 셋리스트까지 삭제: 셋리스트 ${n}개도 지웁니다(곡 파일은 남습니다).`
    : `'${name}' 폴더에 악보 ${n}개가 있습니다.\n· 폴더만 삭제: 악보는 곡 목록에 그대로 남습니다.\n· 악보까지 삭제: 악보 ${n}개도 지웁니다${shared ? '(밴드 멤버 모두에게서 지워집니다)' : ''}.`;
  const how = await askFolderChoice(msg, sets ? '셋리스트까지 삭제' : '악보까지 삭제');
  if (how === 'keep') return unfolderAll(sets, name);
  if (how !== 'all') return;
  if (!(await ask(sets ? `셋리스트 ${n}개를 정말 삭제할까요?` : `악보 ${n}개를 정말 삭제할까요? 되돌릴 수 없습니다.`, `${n}개 삭제`))) return;
  if (sets) {
    for (const s of inside) {
      if (s.synced && Sync.isOn()) { try { await Sync.deleteSet(s.id); } catch (e) { toast(e.message); } }
      S.sets = S.sets.filter(x => x.id !== s.id);
      await DB.del('sets', s.id);
      for (const e of S.events.filter(e => e.setId === s.id)) { e.setId = ''; await saveEvent(e); }
      if (S.openSetId === s.id) S.openSetId = null;
    }
  } else {
    await deleteSongs(inside);
  }
  await (sets ? delSetFolder(name, true) : delFolder(name, true));
  renderSongs(); renderSets();
  toast(`'${name}' 폴더와 ${sets ? '셋리스트' : '악보'} ${n}개를 삭제했습니다`);
}
async function unfolderAll(sets, name) {
  if (sets) { for (const x of S.sets.filter(x => setFolderOf(x) === name)) { x.folder = ''; await saveSet(x); } }
  else { const ps = folderParts(name); await refile(ps, '', async () => { for (const x of ps) { x.folder = ''; delete x.ord; await saveSong(x); } }); }
  await (sets ? delSetFolder(name, true) : delFolder(name, true));
  renderSongs(); renderSets();
  if (!sets && V.open) updateChrome();
  toast(`'${name}' 폴더를 삭제했습니다. 안에 있던 ${sets ? '셋리스트' : '악보'}는 목록에 남았습니다`);
}
$('#frName').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); frGo(); } });
$('#frName').addEventListener('input', () => $('#frName').classList.remove('bad'));
async function delSetFolder(name, quiet) {
  if (S.sets.some(s => setFolderOf(s) === name)) return toast('셋리스트가 들어 있는 폴더는 지울 수 없습니다. 먼저 셋리스트를 빼세요');
  const list = S.setFolders.filter(f => f.name === name);
  S.setFolders = S.setFolders.filter(f => f.name !== name);
  openSetFolders.delete(name);
  await saveSetFolders(); renderSets();
  if (!quiet) toast(`'${name}' 폴더를 지웠습니다`);
  if (Sync.isOn()) for (const f of list.filter(f => f.synced)) { try { await Sync.deleteFolder(f.id, 'set_folders'); } catch (_) {} }
}
async function delFolder(name, quiet) {
  if (folderHas(name)) return toast('악보가 들어 있는 폴더는 지울 수 없습니다. 먼저 악보를 빼거나 지우세요');
  await fixSetEntries(name, null);
  const list = S.folders.filter(f => f.name === name);
  S.folders = S.folders.filter(f => f.name !== name);
  openFolders.delete(name);
  await saveFolders(); renderSongs();
  if (!quiet) toast(`'${name}' 폴더를 지웠습니다`);
  if (Sync.isOn()) for (const f of list.filter(f => f.synced)) { try { await Sync.deleteFolder(f.id); } catch (_) {} }
}
$('#nfOk').addEventListener('click', nfGo);
$('#nfName').addEventListener('input', () => $('#nfName').classList.remove('bad'));
$('#nfName').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); nfGo(); } });

async function saveSong(song, blob) {
  song.updated = Date.now();
  await DB.put('songs', song);
  if (Sync.isOn()) {
    // 구간(이름표)은 서버 저장을 기다리지 않고 바로 멤버에게 보낸다
    if (song.synced) Sync.send('marks', { songId: song.id, marks: marksOf(song), lyrics: song.lyrics || '' });
    try { await Sync.pushSong(song, blob || (song.synced ? null : await DB.get('files', song.id))); song.synced = true; song.srv = song.updated; delete song.dirty; await DB.put('songs', song); }
    catch (e) {
      // 연결이 끊겨 못 올린 변경(구간·가사 등)은 기억해 두었다가 다음 받기 때 다시 올린다
      if (song.synced && !e.partial) { song.dirty = true; await DB.put('songs', song); }
      else if (e.partial) { song.synced = true; song.srv = song.updated; delete song.dirty; await DB.put('songs', song); }
      toast('밴드에 올리지 못했습니다: ' + e.message, 4000);
    }
  }
}

let editingId = null;
function editSong(id, isNew = false) {
  const s = songById(id); if (!s) return;
  editingId = id;
  const f = $('#songForm');
  for (const k of ['title', 'artist', 'key', 'bpm', 'memo', 'folder', 'part']) f.elements[k].value = s[k] || '';
  $('#folderList').innerHTML = folderOpts();
  $('#songDel').hidden = isNew;
  showFileInfo(s);
  openDlg($('#songDlg'));
}
const HEAVY = 1.2 * 1048576; // 한 쪽당 이보다 크면 '무거운 파일'(고해상도 스캔·사진)
async function showFileInfo(s) {
  const box = $('#fileInfo'), btn = $('#slimBtn');
  box.hidden = true; btn.hidden = true;
  const blob = await DB.get('files', s.id);
  if (!blob || editingId !== s.id) return;
  const per = blob.size / Math.max(1, s.pages || 1);
  box.textContent = `파일 ${mb(blob.size)} · ${s.pages || '?'}쪽` + (per > HEAVY ? ' — 고해상도 스캔이라 여는 데 오래 걸립니다' : '');
  box.classList.toggle('warn', per > HEAVY);
  box.hidden = false;
  btn.hidden = !(per > HEAVY && PDF_OK);
}
// 스캔 악보를 화면에 충분한 해상도(가로 2000px)의 JPEG로 다시 만들어 파일을 줄인다. 쪽 수·비율이 같아 필기는 그대로 맞는다.
function pdfFromJpegs(pages) {
  const enc = new TextEncoder(), parts = [], offs = [];
  let len = 0;
  const put = x => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); len += b.length; };
  const obj = (n, body) => { offs[n] = len; put(`${n} 0 obj\n`); for (const b of [].concat(body)) put(b); put('\nendobj\n'); };
  put('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');
  const n = pages.length, kids = pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Kids [${kids}] /Count ${n} >>`);
  pages.forEach((pg, i) => {
    const o = 3 + i * 3, w = pg.w.toFixed(2), h = pg.h.toFixed(2), cs = `q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`;
    obj(o, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 ${o + 2} 0 R >> >> /Contents ${o + 1} 0 R >>`);
    obj(o + 1, [`<< /Length ${cs.length} >>\nstream\n`, cs, '\nendstream']);
    obj(o + 2, [`<< /Type /XObject /Subtype /Image /Width ${pg.pw} /Height ${pg.ph} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${pg.jpg.length} >>\nstream\n`, pg.jpg, '\nendstream']);
  });
  const xref = len, total = 3 + n * 3;
  let x = `xref\n0 ${total}\n0000000000 65535 f \n`;
  for (let i = 1; i < total; i++) x += String(offs[i]).padStart(10, '0') + ' 00000 n \n';
  put(x + `trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}
// PDF의 각 쪽을 가로 2000px JPEG로 다시 그려 새 PDF를 만든다. 실패하면 null
async function rasterize(buf, label) {
  const doc = await openPdf(new Uint8Array(buf.slice(0))); // 원본 buf는 실패 시 그대로 써야 하므로 복사본을 넘긴다
  const out = [];
  try {
    for (let p = 1; p <= doc.numPages; p++) {
      toast(`${label} ${p}/${doc.numPages}쪽`, 60000);
      const page = await doc.getPage(p), base = page.getViewport({ scale: 1 });
      const vp = page.getViewport({ scale: Math.min(2000 / base.width, 4) });
      const cv = document.createElement('canvas'); cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
      const ctx = cv.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      const jb = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.82));
      cv.width = cv.height = 0; page.cleanup();
      if (!jb) throw new Error('이미지를 만들지 못했습니다');
      out.push({ w: base.width, h: base.height, pw: Math.round(vp.width), ph: Math.round(vp.height), jpg: new Uint8Array(await jb.arrayBuffer()) });
    }
  } finally { doc.destroy(); }
  const blob = pdfFromJpegs(out);
  const chk = await openPdf(new Uint8Array(await blob.arrayBuffer())); // 새 파일이 제대로 열리는지 확인
  const okPages = chk.numPages === out.length; chk.destroy();
  return okPages ? blob : null;
}
async function slimSong(id) {
  const s = songById(id); if (!s) return;
  const old = await DB.get('files', id); if (!old) return;
  const blob = await rasterize(await old.arrayBuffer(), '가볍게 만드는 중…');
  if (!blob) return toast('새 파일을 확인하지 못해 원본을 그대로 둡니다', 4000);
  if (blob.size > old.size * 0.8) return toast(`더 줄일 수 없습니다(${mb(old.size)} → ${mb(blob.size)})`, 4000);
  await DB.put('files', blob, id);
  dropDoc(id);
  if (V.song && V.song.id === id) { V.doc = await loadDoc(id); await render(); }
  toast(`가볍게 만들었습니다: ${mb(old.size)} → ${mb(blob.size)}`, 4000);
  if (s.synced && Sync.isOn()) {
    try { await Sync.pushSong(s, blob); } catch (e) { toast('이 기기에는 적용했지만 밴드에 올리지 못했습니다: ' + e.message, 4000); }
  }
}
/* 느린 형식 자동 변환: 웹사이트(Songsterr 등)에서 'PDF로 저장'한 악보는 악보 줄마다 투명 처리된 그림이라
   그릴 때 매우 느리다(같은 쪽 확대도 매번 느림). 원래 그림이라 그림 PDF로 바꿔도 화질 손실이 없고 5~10배 빨라진다.
   악보 프로그램(Finale·MuseScore 등)이 만든 글꼴·선 악보는 바꾸지 않는다(그대로가 더 빠르고 확대해도 선명). */
function slowPdf(buf, pages) {
  const t = new TextDecoder('latin1').decode(buf);
  const masks = (t.match(/\/S\s*\/(?:Alpha|Luminosity)\b/g) || []).length;
  const imgs = (t.match(/\/Subtype\s*\/Image\b/g) || []).length;
  return masks >= 3 * Math.max(1, pages) && imgs >= Math.max(1, pages);
}
const FCK = 'bs-fastchk'; // 확인한 파일(곡 id → 크기). 파일이 바뀌면 다시 확인
const fastChecked = () => { try { return JSON.parse(localStorage.getItem(FCK) || '{}'); } catch (_) { return {}; } };
function markChecked(id, size) { const c = fastChecked(); c[id] = size; try { localStorage.setItem(FCK, JSON.stringify(c)); } catch (_) {} }
// 느린 형식이면 바꾼 파일을, 아니면 null
async function fastVersion(buf, pages, title) {
  if (!PDF_OK || buf.byteLength > 8e6 || !slowPdf(buf, pages)) return null;
  return rasterize(buf, `'${title}' 빠르게 보기용으로 바꾸는 중…`).catch(e => { console.warn(e); return null; });
}
async function fastOne(s) {
  const old = await DB.get('files', s.id);
  if (!old || fastChecked()[s.id] === old.size) return;
  const nb = await fastVersion(await old.arrayBuffer(), s.pages || 1, s.title);
  if (!nb || !songById(s.id)) { if (old) markChecked(s.id, old.size); return; }
  await DB.put('files', nb, s.id);
  markChecked(s.id, nb.size);
  dropDoc(s.id);
  if (V.open && V.song && V.song.id === s.id) { V.doc = await loadDoc(s.id); await render(); }
  let up = '';
  if (s.synced && Sync.isOn()) {
    try { await Sync.uploadFile(s.id, nb); up = ' · 밴드에도 올렸습니다'; }
    catch (e) { up = ' (밴드에 올리지 못함: ' + e.message + ')'; }
  }
  toast(`'${s.title}'을(를) 빠르게 보기용으로 바꿨습니다${up}`, 4000);
}
let fastRun = null, fastAgain = false;
function autoFast() {
  if (fastRun) { fastAgain = true; return fastRun; }
  fastRun = (async () => {
    await null; // 곡이 없을 때도 fastRun이 정해진 다음에 끝나도록(동기로 끝나면 '실행 중' 표시가 남는다)
    try { for (const s of [...S.songs]) await fastOne(s).catch(e => console.warn(s.title, e)); }
    finally { fastRun = null; if (fastAgain) { fastAgain = false; setTimeout(autoFast, 100); } }
  })();
  return fastRun;
}
$('#slimBtn').addEventListener('click', async () => {
  const id = editingId; const b = $('#slimBtn');
  if (!(await ask('스캔 악보를 화면용 해상도로 다시 저장해 파일을 줄입니다. 여는 속도가 빨라지고 필기·구간은 그대로입니다. 원본보다 조금 덜 선명할 수 있습니다. 진행할까요?', '가볍게 만들기'))) return;
  b.disabled = true;
  try { await slimSong(id); } catch (e) { toast('가볍게 만들지 못했습니다: ' + e.message, 4000); }
  finally { b.disabled = false; const s = songById(id); if (s && $('#songDlg').open && editingId === id) showFileInfo(s); }
});
$('#songCancel').addEventListener('click', () => $('#songDlg').close());
$('#songForm').addEventListener('submit', async e => {
  e.preventDefault();
  const s = songById(editingId); if (!s) return;
  const f = e.target.elements;
  s.title = f.title.value.trim() || s.title;
  s.artist = f.artist.value.trim(); s.key = f.key.value.trim();
  s.bpm = f.bpm.value ? String(Math.round(+f.bpm.value)) : ''; s.memo = f.memo.value.trim();
  const nf = f.folder.value.trim();
  s.part = nf ? (f.part.value.trim() || guessPart(s.title)) : f.part.value.trim();
  if (nf) openFolders.add(nf);
  $('#songDlg').close();
  await refile([s], nf, () => { s.folder = nf; return saveSong(s); });
  renderSongs();
  if (V.song && V.song.id === s.id) updateChrome();
});
$('#songDel').addEventListener('click', async () => {
  const s = songById(editingId); if (!s) return;
  $('#songDlg').close();
  if (!(await ask(`'${s.title}'을(를) 삭제할까요?${s.synced && Sync.isOn() ? ' 밴드 멤버 모두에게서 지워집니다.' : ''}`, '삭제'))) return;
  await deleteSongs([s]);
  renderSongs(); renderSets();
});
async function removeLocalSong(id) {
  S.songs = S.songs.filter(s => s.id !== id);
  dropDoc(id);
  await Promise.all([DB.del('songs', id), DB.del('files', id), DB.del('audio', id), DB.del('ink', id + '|band'), DB.del('ink', id + '|me')]);
}

/* ---------- 셋리스트 ---------- */
async function saveSet(set) {
  set.updated = Date.now();
  await DB.put('sets', set);
  if (Sync.isOn()) {
    try { await Sync.pushSet(set); set.synced = true; set.srv = set.updated; delete set.dirty; await DB.put('sets', set); }
    catch (e) { set.dirty = true; await DB.put('sets', set); toast('셋리스트 공유 실패(연결되면 다시 올립니다): ' + e.message); }
  }
}
/* 제목 옆 동그라미 숫자 */
function showCount(sel, n, unit) { const el = $(sel); el.hidden = !n; el.textContent = n ? String(n) : ''; el.setAttribute('aria-label', n + unit); }
function renderSets() {
  showCount('#setCount', S.sets.length, '개');
  $('#newSetFolder').hidden = false;
  const open = S.openSetId && setById(S.openSetId);
  $('#setIndex').hidden = !!open;
  $('#setDetail').hidden = !open;
  if (!open) {
    if (SEL.kind === 'setsongs') selEnd();
    const sorted = [...S.sets].sort((a, b) => (b.updated || 0) - (a.updated || 0));
    const setRow = (s, inF) => `
      <li class="row${inF ? ' part' : ''}" data-id="${esc(s.id)}">
        <button class="mono" data-act="open" tabindex="-1" aria-hidden="true">${s.songIds.length}</button>
        <button class="open" data-act="open"><span class="t">${esc(s.name)}</span><span class="sub">${s.songIds.length}곡 · ${esc(s.songIds.map(entryName).filter(Boolean).slice(0, 3).join(', '))}${s.songIds.length > 3 ? ' …' : ''}</span></button>
        <button class="icon" data-act="play" aria-label="${esc(s.name)} 시작">▶</button>
      </li>`;
    // 최근에 바뀐 순서. 폴더는 안에서 가장 최근에 바뀐 셋리스트 기준
    const items = [], seen = new Set();
    for (const s of sorted) {
      const f = setFolderOf(s);
      if (!f) { items.push({ s, t: s.updated || 0 }); continue; }
      if (seen.has(f)) continue; seen.add(f);
      items.push({ f, list: sorted.filter(x => setFolderOf(x) === f).sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true })), t: s.updated || 0 });
    }
    for (const fo of S.setFolders) if (!seen.has(fo.name)) { seen.add(fo.name); items.push({ f: fo.name, list: [], t: fo.updated || 0 }); }
    items.sort((a, b) => b.t - a.t);
    $('#setList').innerHTML = items.map(it => {
      if (it.s) return setRow(it.s);
      const open = openSetFolders.has(it.f), n = it.list.length;
      return `
      <li class="row folder${open ? ' open' : ''}" data-sfolder="${esc(it.f)}">
        <button class="mono fold" data-act="sfold" tabindex="-1" aria-hidden="true">${esc(initial(it.f))}${n ? `<b class="fcount">${n}</b>` : ''}</button>
        <button class="open" data-act="sfold" aria-expanded="${open}"><span class="t">${esc(it.f)}</span><span class="sub">${n ? `셋리스트 ${n}개 · ${esc(it.list.slice(0, 3).map(x => x.name).join(', '))}${n > 3 ? ' …' : ''}` : '빈 폴더 · 셋리스트를 만들거나 끌어 넣으세요'}</span></button>
        <span class="meta"><span class="chev" aria-hidden="true"></span></span>
        <button class="icon" data-act="frename" aria-label="${esc(it.f)} 폴더 이름 바꾸기·삭제">⋯</button>
      </li>` + (open ? it.list.map(x => setRow(x, true)).join('') + `
      <li class="row addpart" data-sfolder="${esc(it.f)}"><button class="open" data-act="snew"><span class="t">＋ 이 폴더에 새 셋리스트</span></button></li>` + (n ? '' : `
      <li class="row addpart delfolder" data-sfolder="${esc(it.f)}"><button class="open" data-act="sdel"><span class="t">빈 폴더 삭제</span></button></li>`) : '');
    }).join('');
    $('#setsEmpty').hidden = S.sets.length + S.setFolders.length > 0;
    if (SEL.kind === 'sets') selDecorate();
    return;
  }
  if (document.activeElement !== $('#setName')) $('#setName').value = open.id === freshSet ? '' : open.name;
  $('#setSongs').innerHTML = open.songIds.map((id, i) => {
    // 셋리스트의 곡은 모두 폴더로 보인다: 📁 폴더 이름 + 파트 목록(키·BPM)
    const s = entrySong(id), nm = entryName(id), empty = isFE(id) && !s;
    const f = isFE(id) ? id.slice(2) : folderOf(s), parts = f ? folderParts(f) : [];
    const sub = empty ? '빈 폴더 · 악보 넣으면 열림'
      : [parts.length && `파트 ${parts.length}개 · ${parts.map(partName).join(', ')}`, s?.key && '키 ' + s.key, s?.bpm && s.bpm + ' BPM'].filter(Boolean).join(' · ');
    return `<li class="row${empty ? ' efold' : ''}" data-i="${i}" data-id="${i}">
      <button class="open" data-act="play"><span class="t">📁 ${esc(nm || '(이 기기에 없는 곡)')}</span><span class="sub">${esc(sub)}</span></button>
      <button class="icon" data-act="up" aria-label="위로" ${i === 0 ? 'disabled' : ''}>↑</button>
      <button class="icon" data-act="down" aria-label="아래로" ${i === open.songIds.length - 1 ? 'disabled' : ''}>↓</button>
      <button class="icon" data-act="rm" aria-label="빼기">✕</button>
      <span class="grip" aria-hidden="true" title="끌어서 순서 바꾸기"></span>
    </li>`;
  }).join('');
  $('#setSongsEmpty').hidden = open.songIds.length > 0;
  $('#setSelBtn').hidden = open.songIds.length < 2 && SEL.kind !== 'setsongs';
  if (SEL.kind === 'setsongs') selDecorate();
}
let freshSet = null; // 방금 만든 셋리스트: 제목 칸을 비워 안내 문구를 보여준다(제목을 안 적으면 날짜 이름을 그대로 쓴다)
$('#newSet').addEventListener('click', () => newSet(''));
async function newSet(folder) {
  const d = new Date();
  const set = { id: uid(), name: `${d.getMonth() + 1}월 ${d.getDate()}일 합주`, songIds: [], updated: Date.now(), synced: false };
  if (folder) { set.folder = folder; openSetFolders.add(folder); }
  S.sets.push(set);
  S.openSetId = set.id; freshSet = set.id;
  await saveSet(set);
  renderSets();
  pickSongs();
}
$('#setList').addEventListener('click', e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const row = b.closest('.row'), f = row.dataset.sfolder;
  if (b.dataset.act === 'sfold') { if (openSetFolders.has(f)) openSetFolders.delete(f); else openSetFolders.add(f); return renderSets(); }
  if (b.dataset.act === 'snew') return newSet(f);
  if (b.dataset.act === 'sdel') return delSetFolder(f);
  if (b.dataset.act === 'frename') return openRename('sets', f);
  const id = row.dataset.id;
  if (b.dataset.act === 'play') playSet(id);
  else { S.openSetId = id; renderSets(); }
});
$('#setBack').addEventListener('click', () => { if (SEL.kind === 'setsongs') selEnd(); S.openSetId = null; freshSet = null; renderSets(); });
$('#setName').addEventListener('change', async e => { const s = setById(S.openSetId); if (!s) return; const v = e.target.value.trim(); if (v) { s.name = v; freshSet = null; await saveSet(s); } });
// 처음부터 시작: 첫 곡 BPM에 맞춘 카운트인 1·2·3·4 뒤에 연다(재미 효과를 끄면 바로)
$('#setPlay').addEventListener('click', () => {
  const set = setById(S.openSetId);
  if (!set || !set.songIds.length) return playSet(S.openSetId);
  const first = entrySong(set.songIds[firstEntry(set)]);
  if (window.Fx && first) Fx.countIn(first.bpm, () => playSet(set.id)); else playSet(set.id);
});
$('#setDel').addEventListener('click', async () => {
  const s = setById(S.openSetId); if (!s) return;
  if (!(await ask(`'${s.name}' 셋리스트를 삭제할까요? 곡 파일은 지워지지 않습니다.`, '삭제'))) return;
  if (s.synced && Sync.isOn()) { try { await Sync.deleteSet(s.id); } catch (e) { toast(e.message); } }
  S.sets = S.sets.filter(x => x.id !== s.id);
  await DB.del('sets', s.id);
  S.openSetId = null; renderSets();
});
$('#setSongs').addEventListener('click', async e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const s = setById(S.openSetId); const i = +b.closest('.row').dataset.i;
  const a = s.songIds;
  if (b.dataset.act === 'play') return playSet(s.id, i);
  if (b.dataset.act === 'up' && i > 0) [a[i - 1], a[i]] = [a[i], a[i - 1]];
  if (b.dataset.act === 'down' && i < a.length - 1) [a[i + 1], a[i]] = [a[i], a[i + 1]];
  if (b.dataset.act === 'rm') a.splice(i, 1);
  renderSets(); await saveSet(s);
});
$('#setAdd').addEventListener('click', () => pickSongs());

const pickSel = new Set(); // 검색으로 가려진 곡도 선택이 유지되게 따로 기억한다. 폴더는 'f:이름'
function pickItems() {
  const seen = new Set(), out = [];
  for (const s of S.songs) {
    const f = folderOf(s);
    if (!f) { out.push({ key: s.id, name: looseName(s), folder: true, sub: `새 폴더로 정리해서 넣습니다${s.artist ? ' · ' + s.artist : ''}`, hay: `${s.title} ${s.artist}` }); continue; }
    if (seen.has(f)) continue; seen.add(f);
    const parts = folderParts(f);
    out.push({ key: folderEntry(f), name: f, folder: true, sub: `파트 ${parts.length}개 · ${parts.map(partName).join(', ')}`, hay: [f, ...parts.map(p => `${p.title} ${p.artist} ${p.part || ''}`)].join(' ') });
  }
  for (const f of S.folders.map(x => x.name)) {
    if (seen.has(f)) continue; seen.add(f);
    out.push({ key: folderEntry(f), name: f, folder: true, sub: '빈 폴더 · 나중에 넣는 파트 악보가 열립니다', hay: f });
  }
  return out.sort((x, y) => x.name.localeCompare(y.name, 'ko', { numeric: true }));
}
const pickShown = () => {
  const q = $('#pickQ').value.trim().toLowerCase();
  return pickItems().filter(it => !q || it.hay.toLowerCase().includes(q));
};
function pickStatus() {
  const shown = pickShown(), n = shown.filter(s => pickSel.has(s.key)).length;
  const all = $('#pickAll');
  all.checked = !!shown.length && n === shown.length;
  all.indeterminate = n > 0 && n < shown.length;
  all.disabled = !shown.length;
  $('#pickAllTxt').textContent = $('#pickQ').value.trim() ? `검색된 ${shown.length}곡 전체 선택` : '전체 선택';
  $('#pickCount').textContent = pickSel.size ? `${pickSel.size}곡 선택됨` : '';
  $('#pickOk').textContent = pickSel.size ? `${pickSel.size}곡 추가` : '추가';
}
function renderPick() {
  const set = setById(S.openSetId), have = new Set(set ? set.songIds.map(songKey) : []);
  $('#pickList').innerHTML = pickShown()
    .map(it => `<li${it.folder ? ' class="pf"' : ''}><label><input type="checkbox" value="${esc(it.key)}" ${pickSel.has(it.key) ? 'checked' : ''}><span>${it.folder ? '<span class="pfi" aria-hidden="true">📁</span>' : ''}${esc(it.name)}${have.has(it.key) ? ' <span class="pin">이미 있음</span>' : ''}${it.sub ? ` <span class="mute">· ${esc(it.sub)}</span>` : ''}</span></label></li>`).join('')
    || `<li class="mute" style="padding:12px 4px">${S.songs.length ? '검색 결과가 없습니다.' : '먼저 곡 탭에서 PDF를 추가하세요.'}</li>`;
  pickStatus();
}
function pickSongs() {
  $('#pickQ').value = '';
  pickSel.clear();
  renderPick();
  openDlg($('#pickDlg'));
}
$('#pickQ').addEventListener('input', renderPick);
$('#pickList').addEventListener('change', e => {
  const i = e.target.closest('input[type=checkbox]'); if (!i) return;
  if (i.checked) pickSel.add(i.value); else pickSel.delete(i.value);
  pickStatus();
});
$('#pickAll').addEventListener('change', e => {
  for (const s of pickShown()) { if (e.target.checked) pickSel.add(s.key); else pickSel.delete(s.key); }
  renderPick();
});
$('#pickDlg').addEventListener('close', async () => {
  if ($('#pickDlg').returnValue !== 'ok') return;
  const s = setById(S.openSetId); if (!s) return;
  // 고르는 창 순서(이름순)대로 추가. 폴더는 대표 파트 하나만
  const ids = pickItems().filter(it => pickSel.has(it.key)).map(it => it.key);
  const n = pickSel.size;
  pickSel.clear();
  await folderize(ids);
  const add = addToSet(s, ids);
  renderSongs(); renderSets(); await saveSet(s);
  if (n) toast(add.length ? `${add.length}곡을 추가했습니다${add.length < n ? ` (${n - add.length}곡은 이미 있음)` : ''}` : '모두 이미 들어 있는 곡입니다');
});
function playSet(id, idx) {
  const set = setById(id);
  if (!set || !set.songIds.length) return toast('셋리스트에 곡이 없습니다');
  V.cheered = null;
  // idx 없이 처음부터 틀면 첫 곡이 아직 빈 폴더여도 열 수 있는 곡부터. 줄을 직접 누르면 그 곡(빈 폴더면 안내)
  openEntry(set, idx ?? firstEntry(set));
}
// 열 수 있는 항목인가: 빈 폴더·이 기기에 없는 곡이 아니면(파트를 고르지 않고 있는지만 본다)
const canOpen = id => (isFE(id) ? folderHas(id.slice(2)) : !!songById(id));
// from 다음(dir 1)·이전(dir -1)에서 열 수 있는 곡 위치(없으면 -1)
function entryStep(set, from, dir) {
  for (let i = from + dir; i >= 0 && i < set.songIds.length; i += dir) if (canOpen(set.songIds[i])) return i;
  return -1;
}
const firstEntry = set => Math.max(0, entryStep(set, -1, 1));
// 셋리스트 idx번째 곡 열기. 빈 폴더면 안내만 한다
function openEntry(set, idx, opt = {}) {
  const raw = set.songIds[idx], id = entryId(raw);
  if (!id) return toast(isFE(raw) ? `'${raw.slice(2)}' 폴더에 아직 악보가 없습니다. 곡 탭에서 파트 악보를 넣으세요` : '이 기기에 없는 곡입니다', 3500);
  openSong(id, { set, idx, ...opt });
}

/* ---------- 뷰어 ---------- */
const V = {
  open: false, song: null, doc: null, page: 1, set: null, idx: 0, mode: 'page', spread: 1, token: 0,
  inking: false, tool: 'pen', color: '#e0313f', layer: 'band', ink: { band: {}, me: {} }, undo: [], penSeen: false, placing: false, navMark: null, zoom: 1, size: 1,
};
const stage = $('#stage');
const docs = new Map();

// 밴드 악보 파일 받기. 같은 파일을 동시에 두 번 받지 않는다(목록 받기 중에 곡을 열 때 등)
const fetching = new Map();
function fetchFile(id, show) {
  let p = fetching.get(id);
  if (!p) {
    p = (async () => {
      const blob = await Sync.download(id, (got, total) => { if (p.show) toast(total ? `악보를 받는 중… ${Math.floor(got / total * 100)}% (${mb(got)} / ${mb(total)})` : `악보를 받는 중… ${mb(got)}`, 60000); });
      await DB.put('files', blob, id);
      return blob;
    })();
    p.finally(() => fetching.delete(id)).catch(() => {});
    fetching.set(id, p);
  }
  if (show) { p.show = true; toast('악보를 받는 중…', 60000); p.then(() => toast('악보를 받았습니다', 1200), () => {}); }
  return p;
}

function dropDoc(id) { const d = docs.get(id); if (d) { docs.delete(id); d.then(x => x.destroy()).catch(() => {}); } }
function loadDoc(id) {
  if (docs.has(id)) { const d = docs.get(id); docs.delete(id); docs.set(id, d); return d; } // 최근에 쓴 것을 뒤로

  const p = (async () => {
    needPdf();
    let blob = await DB.get('files', id);
    if (!blob && Sync.isOn()) blob = await fetchFile(id, true);
    if (!blob) throw new Error('이 기기에 악보 파일이 없습니다. 밴드에 연결한 뒤 다시 열어보세요.');
    const buf = await blob.arrayBuffer();
    return openPdf(new Uint8Array(buf));
  })();
  p.catch(() => docs.delete(id));
  docs.set(id, p);
  for (const k of [...docs.keys()]) { if (docs.size <= 4) break; if (k !== id && !(V.song && V.song.id === k)) dropDoc(k); }
  return p;
}

const heavyTold = new Set();
// 이 기기에서 마지막으로 연 파트(곡마다, 그리고 전체 기본값). 셋리스트나 리더 따라가기로 열 때 같은 곡의 내 파트를 연다
const PARTK = 'bs-part';
const partPref = () => { try { return JSON.parse(localStorage.getItem(PARTK) || '{}'); } catch (_) { return {}; } };
function rememberPart(s) {
  const f = folderOf(s); if (!f) return;
  const p = partPref(); p[f] = s.id; if ((s.part || '').trim()) p['*'] = s.part.trim();
  try { localStorage.setItem(PARTK, JSON.stringify(p)); } catch (_) {}
}
function myPartOf(id) {
  const s = songById(id), f = folderOf(s); if (!f) return id;
  const parts = folderParts(f), p = partPref();
  const byId = parts.find(x => x.id === p[f]); if (byId) return byId.id;
  const byName = p['*'] && parts.find(x => (x.part || '').trim() === p['*']); if (byName) return byName.id;
  return id;
}
async function openSong(id, { page = 1, set = null, idx = 0, remote = false } = {}) {
  if (set || remote) id = myPartOf(id); // 같은 곡의 다른 파트(내 악기)
  const song = songById(id);
  if (!song) return toast('이 기기에 없는 곡입니다');
  if (!set && !remote) rememberPart(song);
  const tok = ++V.token;
  let doc;
  try { doc = await loadDoc(id); } catch (e) { return toast(e.message, 4000); }
  if (tok !== V.token) return;
  if (V.inking) setInking(false);
  stopPlacing();
  if (A.songId && A.songId !== id) audioReset();
  if (!V.song || V.song.id !== id) { V.zoom = 1; if (lyS) lyFlush(); }
  V.song = song; V.doc = doc; V.set = set; V.idx = idx; V.undo = [];
  V.page = Math.min(Math.max(1, page), doc.numPages);
  V.ink = { band: (await DB.get('ink', id + '|band')) || {}, me: (await DB.get('ink', id + '|me')) || {} };
  if (!V.open) {
    V.open = true;
    $('#viewer').hidden = false;
    document.body.style.overflow = 'hidden';
    if (location.hash !== '#play') location.hash = 'play';
    wake(true);
  }
  mSetBpm(+song.bpm || M.bpm);
  await render();
  renderAudio(); renderLyrics();
  if (!$('#audioPanel').hidden && song.audio) audioLoad(song);
  showChrome(!(remote && Date.now() - followTapAt < 6000)); // 방금 따라가기를 켰으면 메뉴를 그대로 둔다
  if (!remote) navOut();
  // 다음에 열릴 곡(빈 폴더는 건너뜀)을 미리 받아 둔다
  const ni = set ? entryStep(set, idx, 1) : -1;
  if (ni >= 0) loadDoc(entryId(set.songIds[ni])).catch(() => {});
  if (!remote && !heavyTold.has(id)) DB.get('files', id).then(b => {
    if (b && b.size / Math.max(1, doc.numPages) > HEAVY && V.song && V.song.id === id) { heavyTold.add(id); toast(`파일이 커서(${mb(b.size)}) 느립니다. 곡 목록의 ⋯ → '가볍게 만들기'로 줄일 수 있습니다`, 5000); }
  }).catch(() => {});
  if (Sync.isOn()) Sync.pullInk(id).then(rows => {
    if (!V.song || V.song.id !== id) return;
    for (const r of rows) if (!pendingInk.has(id + '|' + r.page)) setBandPage(r.page, r.strokes || []); // 아직 안 올린 내 필기는 덮지 않는다
    DB.put('ink', V.ink.band, id + '|band');
    redrawInk();
  }).catch(() => {});
}

function closeViewer() {
  if (!V.open) return;
  V.open = false; V.token++; stopHi(); V.lsel = null;
  if (V.inking) setInking(false);
  V.zoom = 1; stage.classList.remove('zoomed'); updateZoomUi();
  mStop();
  stopPlacing();
  audioReset();
  if (lyS) lyFlush();
  $('#metro').hidden = $('#marksPanel').hidden = $('#audioPanel').hidden = $('#lyPanel').hidden = true;
  $('#viewer').hidden = true;
  document.body.style.overflow = '';
  stage.innerHTML = '';
  V.song = null; V.doc = null;
  wake(false);
  renderSongs(); // 뷰어에서 바꾼 음원·구간 표시를 목록에 반영
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}
$('#vBack').addEventListener('click', () => { if (location.hash === '#play') history.back(); else closeViewer(); });
addEventListener('hashchange', () => { if (location.hash !== '#play') closeViewer(); });

function makeBox(p, w, h) {
  const box = document.createElement('div');
  box.className = 'pg'; box.dataset.p = p;
  box.dataset.bw = w; box.dataset.bh = h;
  box.style.width = Math.round(w * V.zoom) + 'px'; box.style.height = Math.round(h * V.zoom) + 'px';
  box.innerHTML = `<canvas class="pdf"></canvas><canvas class="ink"></canvas><span class="num">${p}</span>`;
  bindInk(box);
  drawTags(box);
  return box;
}
async function drawPage(box, tok) {
  if (box.dataset.done) return;
  box.dataset.done = '1';
  const rt = box._rt = (box._rt || 0) + 1;
  const page = await V.doc.getPage(+box.dataset.p);
  if (tok !== V.token || rt !== box._rt) return;
  const cssW = +box.dataset.bw; // 확대 전(100%) 크기 기준. 확대한 부분은 renderHi가 화면에 보이는 만큼만 선명하게 덧그린다
  const base = page.getViewport({ scale: 1 });
  // 화면의 실제 픽셀 밀도만큼 그려야 선명하다. 낮은 밀도 화면도 1.5배로 그려 글자를 또렷하게.
  let s = (cssW / base.width) * Math.min(Math.max(devicePixelRatio || 1, 1.5), 3);
  const maxPx = 8e6; // 큰 캔버스는 그리기·화면 이동이 모두 느려진다
  if (base.width * base.height * s * s > maxPx) s = Math.sqrt(maxPx / (base.width * base.height));
  const vp = page.getViewport({ scale: s });
  const cv = document.createElement('canvas'); cv.className = 'pdf';
  cv.width = Math.floor(vp.width); cv.height = Math.floor(vp.height);
  try { await page.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise; } catch (_) { delete box.dataset.done; return; }
  if (rt !== box._rt) return;
  const old = box.querySelector('.pdf'); old.width = old.height = 0; old.replaceWith(cv);
  drawInk(box);
}

/* 확대 상태에서는 화면에 보이는 부분(+여유)만 확대 배율로 그린다. 페이지 전체를 확대 배율로 그리면
   캔버스가 수천만 픽셀이 되어 확대·이동이 크게 끊긴다. 끌거나 확대하는 동안은 바탕 악보가 보이고, 멈추면 선명해진다. */
const HI_MAX = 6e6;
let hiGen = 0;
const hiTasks = new Set();
function stopHi() { hiGen++; for (const t of hiTasks) t.cancel(); hiTasks.clear(); }
function dropInkHi(box) {
  const c = box.querySelector('canvas.inkhi'); if (c) { c.width = c.height = 0; c.remove(); }
  if (!box._ih) return;
  box._ih = null; drawInk(box); // 가려 두었던 바탕 필기를 다시 보이게
}
function clearHi() {
  stopHi();
  for (const h of stage.querySelectorAll('canvas.hi')) { h.width = h.height = 0; h.remove(); }
  for (const b of stage.querySelectorAll('.pg')) if (b._ih) dropInkHi(b);
}
const onScreen = box => { const r = stage.getBoundingClientRect(), b = box.getBoundingClientRect(); return b.right > r.left && b.left < r.right && b.bottom > r.top && b.top < r.bottom; };
const hasInk = p => (V.ink.band[p] || []).length || (V.ink.me[p] || []).length || (live.size && [...live.values()].some(l => l.page === p));
function placeInkHi(box, x, y, w, h, d, bw, bh) {
  if (!hasInk(+box.dataset.p) && !V.inking) return dropInkHi(box);
  let cv = box.querySelector('canvas.inkhi');
  if (!cv) { cv = document.createElement('canvas'); cv.className = 'inkhi'; box.querySelector('.ink').after(cv); }
  cv.width = Math.round(w * d); cv.height = Math.round(h * d);
  Object.assign(cv.style, { left: x + 'px', top: y + 'px', width: cv.width / d + 'px', height: cv.height / d + 'px' });
  box._ih = { x, y, w, h, d, bw, bh };
  drawInk(box); // 바탕 필기(덧그린 영역은 비움) + 덧그린 필기
}
async function renderHi() {
  stopHi();
  const gen = hiGen, doc = V.doc, z = V.zoom;
  if (!doc || !V.open) return;
  if (z <= 1) return clearHi();
  const r = stage.getBoundingClientRect(), mx = r.width * 0.25, my = r.height * 0.25;
  for (const box of stage.querySelectorAll('.pg')) {
    const br = box.getBoundingClientRect();
    const L = Math.max(br.left, r.left - mx), T = Math.max(br.top, r.top - my), Rr = Math.min(br.right, r.right + mx), B = Math.min(br.bottom, r.bottom + my);
    const old = box.querySelector('canvas.hi');
    if (Rr - L < 2 || B - T < 2) { if (old) { old.width = old.height = 0; old.remove(); } if (box._ih) dropInkHi(box); continue; }
    const x = Math.floor(L - br.left), y = Math.floor(T - br.top), w = Math.ceil(Rr - L), h = Math.ceil(B - T);
    let d = Math.min(Math.max(devicePixelRatio || 1, 1), 3);
    if (w * h * d * d > HI_MAX) d = Math.sqrt(HI_MAX / (w * h));
    placeInkHi(box, x, y, w, h, d, br.width, br.height); // 필기는 바로 그린다(악보보다 훨씬 가볍다)
    const page = await doc.getPage(+box.dataset.p);
    if (gen !== hiGen) return;
    const vp = page.getViewport({ scale: br.width / page.getViewport({ scale: 1 }).width * d });
    const cv = document.createElement('canvas'); cv.className = 'hi';
    cv.width = Math.round(w * d); cv.height = Math.round(h * d);
    Object.assign(cv.style, { left: x + 'px', top: y + 'px', width: cv.width / d + 'px', height: cv.height / d + 'px' });
    const task = page.render({ canvasContext: cv.getContext('2d'), viewport: vp, transform: [1, 0, 0, 1, -x * d, -y * d] });
    hiTasks.add(task);
    try { await task.promise; } catch (_) { cv.width = cv.height = 0; return; } // 새로 확대·이동해서 취소됨
    hiTasks.delete(task);
    if (gen !== hiGen || !box.isConnected) { cv.width = cv.height = 0; return; }
    const prev = box.querySelector('canvas.hi');
    if (prev) { prev.width = prev.height = 0; prev.replaceWith(cv); } else box.querySelector('.ink').before(cv);
  }
}
const scheduleHi = debounce(renderHi, 140);
stage.addEventListener('scroll', () => { if (V.zoom > 1 && V.open) scheduleHi(); }, { passive: true });

let io = null;
async function render() {
  const tok = ++V.token;
  stopHi(); V.lsel = null;
  const doc = V.doc, n = doc.numPages;
  const W = stage.clientWidth, H = stage.clientHeight;
  if (io) { io.disconnect(); io = null; }
  stage.classList.toggle('page-mode', V.mode === 'page');
  stage.classList.toggle('width-mode', V.mode === 'width');
  $('#vMode').textContent = V.mode === 'page' ? '폭 맞춤' : '페이지 보기';
  const vps = [];
  if (V.mode === 'page') {
    V.spread = W > H && W >= 900 && n > 1 ? 2 : 1;
    if (V.spread === 2 && V.page === n) V.page = Math.max(1, n - 1);
    const ps = V.spread === 2 ? [V.page, V.page + 1].filter(p => p <= n) : [V.page];
    for (const p of ps) vps.push([p, (await doc.getPage(p)).getViewport({ scale: 1 })]);
    if (tok !== V.token) return;
    const pad = 6, gap = 8, cols = V.spread;
    const boxes = vps.map(([p, vp]) => {
      const sc = Math.min((W - pad * 2 - gap * (cols - 1)) / cols / vp.width, (H - pad * 2) / vp.height);
      return makeBox(p, Math.floor(vp.width * sc), Math.floor(vp.height * sc));
    });
    stage.replaceChildren(...boxes);
    await Promise.all(boxes.map(b => drawPage(b, tok)));
  } else {
    V.spread = 1;
    for (let p = 1; p <= n; p++) vps.push([p, (await doc.getPage(p)).getViewport({ scale: 1 })]);
    if (tok !== V.token) return;
    const w = Math.min(W - 12, 1200);
    const boxes = vps.map(([p, vp]) => makeBox(p, Math.floor(w), Math.floor(w * vp.height / vp.width)));
    stage.replaceChildren(...boxes);
    stage.scrollTop = V.page > 1 ? boxes[V.page - 1].offsetTop - 8 : 0;
    // 화면 근처 페이지만 고해상도로 그리고, 멀어진 페이지는 메모리를 비운다(폰 메모리 보호)
    io = new IntersectionObserver(ents => {
      for (const en of ents) {
        if (en.isIntersecting) drawPage(en.target, tok);
        else if (en.target.dataset.done) { delete en.target.dataset.done; en.target._rt = (en.target._rt || 0) + 1; const c = document.createElement('canvas'); c.className = 'pdf'; const o = en.target.querySelector('.pdf'); o.width = o.height = 0; o.replaceWith(c); }
      }
    }, { root: stage, rootMargin: '150% 0px' });
    // 지금 보는 쪽을 먼저 그리고 나서 주변 쪽을 그린다(곡을 열 때 첫 화면이 빨리 뜨도록)
    const first = boxes[V.page - 1];
    if (first) { await drawPage(first, tok); if (tok !== V.token) return; }
    boxes.forEach(b => io.observe(b));
  }
  stage.classList.toggle('zoomed', V.zoom > 1);
  updateZoomUi();
  updateChrome();
  renderMarks();
  if (V.zoom > 1) scheduleHi();
}

function updateChrome() {
  const s = V.song; if (!s || !V.doc) return;
  const n = V.doc.numPages;
  $('#vTitle').textContent = songName(s);
  const parts = folderOf(s) ? folderParts(folderOf(s)) : [];
  $('#vPart').hidden = parts.length < 2;
  if (parts.length > 1) $('#vPart').innerHTML = parts.map(x => `<option value="${esc(x.id)}"${x.id === s.id ? ' selected' : ''}>${esc(partName(x))}</option>`).join('');
  $('#vSub').textContent = [s.artist, s.key && '키 ' + s.key, s.bpm && s.bpm + ' BPM', s.memo].filter(Boolean).join(' · ');
  const last = V.mode === 'page' && V.spread === 2 ? Math.min(n, V.page + 1) : V.page;
  $('#vPage').textContent = (last > V.page ? `${V.page}–${last}` : V.page) + ' / ' + n;
  const set = V.set;
  $('#vSet').hidden = !set;
  if (set) {
    // 이전·다음 버튼은 실제로 열릴 곡(빈 폴더·없는 곡은 건너뜀)
    const pi = entryStep(set, V.idx, -1), ni = entryStep(set, V.idx, 1);
    const prev = pi >= 0 && entrySong(set.songIds[pi]), next = ni >= 0 && entrySong(set.songIds[ni]);
    $('#vSetPos').textContent = `${V.idx + 1} / ${set.songIds.length}곡`;
    $('#vPrevSong').textContent = prev ? '◀ ' + (prev.title || '곡') : '처음 곡';
    $('#vNextSong').textContent = next ? (next.title || '곡') + ' ▶' : '마지막 곡';
    $('#vPrevSong').disabled = !prev; $('#vNextSong').disabled = !next;
  }
  $('#vInk').classList.toggle('on', V.inking);
  $('#vMetro').classList.toggle('on', !$('#metro').hidden);
  $('#vMarks').classList.toggle('on', !$('#marksPanel').hidden || V.placing);
  $('#vAudio').classList.toggle('on', !$('#audioPanel').hidden);
  $('#vLyrics').classList.toggle('on', !$('#lyPanel').hidden);
  $('#viewer').style.setProperty('--vtop-h', $('.vtop').offsetHeight + 'px');
  curChip();
}

function goPage(p) {
  if (!V.doc) return;
  p = Math.min(Math.max(1, p), V.doc.numPages);
  if (V.mode === 'page') { if (p !== V.page) { V.page = p; render(); } }
  else if (p !== V.page) { const b = stage.children[p - 1]; if (b) stage.scrollTo({ top: b.offsetTop - 8, behavior: 'smooth' }); V.page = p; updateChrome(); }
}
function next() {
  if (!V.doc) return;
  const n = V.doc.numPages;
  if (V.mode === 'page') {
    if (V.page + V.spread <= n) { V.page += V.spread; render(); navOut(); }
    else nextSong();
  } else if (stage.scrollTop + stage.clientHeight >= stage.scrollHeight - stage.clientHeight * 0.4 - 4) nextSong();
  else stage.scrollBy({ top: stage.clientHeight * 0.85, behavior: 'smooth' });
}
function prev() {
  if (!V.doc) return;
  if (V.mode === 'page') {
    if (V.page > 1) { V.page = Math.max(1, V.page - V.spread); render(); navOut(); }
    else prevSong();
  } else if (stage.scrollTop <= 4) prevSong();
  else stage.scrollBy({ top: -stage.clientHeight * 0.85, behavior: 'smooth' });
}
function nextSong() {
  const set = V.set, i = set ? entryStep(set, V.idx, 1) : -1;
  if (i >= 0) { openEntry(set, i); if (i > V.idx + 1) toast(`악보가 없는 곡 ${i - V.idx - 1}개를 건너뛰었습니다`); }
  else {
    toast(set ? '셋리스트의 마지막 곡입니다' : '마지막 페이지입니다');
    // 셋리스트를 다 마치면 한 번만 축하(다시 열기 전까지)
    if (set && set.songIds.length > 1 && window.Fx && V.cheered !== set.id) { V.cheered = set.id; Fx.finale(); }
  }
}
function prevSong() {
  const set = V.set;
  const i = set ? entryStep(set, V.idx, -1) : -1;
  if (i >= 0) openEntry(set, i, { page: entrySong(set.songIds[i]).pages || 1 });
  else toast('첫 페이지입니다');
}
$('#vNextSong').addEventListener('click', nextSong);
// 같은 곡의 다른 파트로 바꾸기(셋리스트 위치는 그대로)
$('#vPart').addEventListener('change', e => { const id = e.target.value; if (!V.song || id === V.song.id) return; const s = songById(id); if (s) rememberPart(s); openSong(id, { page: 1, set: V.set, idx: V.idx }); });
$('#vPrevSong').addEventListener('click', prevSong);

let scrollRaf = 0;
stage.addEventListener('scroll', () => {
  if (V.mode !== 'width' || scrollRaf) return;
  scrollRaf = requestAnimationFrame(() => {
    scrollRaf = 0;
    const mid = stage.scrollTop + stage.clientHeight * 0.3;
    let p = 1;
    for (const b of stage.children) if (b.offsetTop <= mid) p = +b.dataset.p;
    if (p !== V.page) { V.page = p; updateChrome(); navOut(); }
  });
}, { passive: true });

/* 탭 영역과 스와이프 */
let tp = null;
stage.addEventListener('pointerdown', e => {
  if (V.inking || LOCK || (e.pointerType === 'mouse' && e.button !== 0)) return;
  tp = { x: e.clientX, y: e.clientY, t: Date.now(), id: e.pointerId };
});
stage.addEventListener('pointercancel', () => { tp = null; });
stage.addEventListener('pointerup', e => {
  if (!tp || e.pointerId !== tp.id || V.inking || LOCK) return;
  const dx = e.clientX - tp.x, dy = e.clientY - tp.y, dt = Date.now() - tp.t;
  tp = null;
  if (V.placing && Math.abs(dx) < 14 && Math.abs(dy) < 14) {
    const box = e.target.closest('.pg');
    if (!box) return toast('악보 위를 탭하세요');
    const pos = barAt(box, e.clientX, e.clientY);
    stopPlacing();
    if (V.moveId) return moveMark(V.moveId, pos);
    return openMarkDlg(null, pos);
  }
  if (V.zoom === 1 && V.mode === 'page' && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) return dx < 0 ? next() : prev();
  if (Math.abs(dx) < 14 && Math.abs(dy) < 14 && dt < 500) {
    const r = stage.getBoundingClientRect();
    const fx = (e.clientX - r.left) / r.width;
    if (fx < 0.3) prev(); else if (fx > 0.7) next(); else toggleChrome();
  }
});
addEventListener('keydown', e => {
  if (!V.open || $('dialog[open]') || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) return;
  if ((e.key === ' ' || e.key === 'Enter') && document.activeElement && document.activeElement.closest && document.activeElement.closest('button, a, summary')) return;
  if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(e.key)) { e.preventDefault(); next(); }
  else if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(e.key)) { e.preventDefault(); prev(); }
  else if (/^[1-9]$/.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey) { const m = sortedMarks()[+e.key - 1]; if (m) { e.preventDefault(); jumpToMark(m.id); } }
  else if (e.key === 'Escape') {
    if (V.placing) stopPlacing();
    else if (V.inking) setInking(false);
    else if (!$('#metro').hidden || !$('#marksPanel').hidden || !$('#audioPanel').hidden || !$('#lyPanel').hidden) { $('#metro').hidden = $('#marksPanel').hidden = $('#audioPanel').hidden = $('#lyPanel').hidden = true; updateChrome(); renderAudio(); }
    else $('#vBack').click();
  }
});
addEventListener('resize', debounce(() => { if (V.open && V.doc) render(); }, 200));

let chromeT;
function showChrome(autoHide) {
  $('#viewer').classList.remove('hide-chrome');
  clearTimeout(chromeT);
  if (autoHide) chromeT = setTimeout(() => { if (!V.inking && !V.placing && $('#metro').hidden && $('#marksPanel').hidden && $('#audioPanel').hidden && $('#lyPanel').hidden) $('#viewer').classList.add('hide-chrome'); }, 3500);
}
$('.vtop').addEventListener('pointerdown', () => clearTimeout(chromeT));
function toggleChrome() {
  const hidden = $('#viewer').classList.toggle('hide-chrome');
  clearTimeout(chromeT);
  if (!hidden) showChrome(false);
}

$('#vMode').addEventListener('click', () => {
  V.mode = V.mode === 'page' ? 'width' : 'page';
  DB.put('kv', V.mode, 'mode');
  render();
});
$('#vFull').addEventListener('click', async () => {
  const el = document.documentElement;
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else if (el.requestFullscreen) await el.requestFullscreen();
    else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen();
    else throw 0;
  } catch (_) { toast('이 기기에서는 "홈 화면에 추가" 후 열면 전체화면이 됩니다', 3500); }
});

let wl = null;
async function wake(on) {
  try {
    if (on && 'wakeLock' in navigator && !wl) { wl = await navigator.wakeLock.request('screen'); wl.addEventListener('release', () => { wl = null; }); }
    else if (!on && wl) { await wl.release(); wl = null; }
  } catch (_) { /* 지원하지 않는 기기 */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  if (V.open) wake(true);
  if (Sync.isOn()) setTimeout(() => Sync.setRole(Sync.state.role, { force: true }).catch(() => {}), 1500);
  else if (dropped && S.cfg.auto !== false) reconnectSoon(0);
});

/* ---------- 필기 ---------- */
/* 빠른 탭: 손가락으로 선을 긋자마자 버튼을 누르면 브라우저가 click을 빠뜨리는 경우가 있어,
   악보 화면의 버튼은 손을 뗄 때(pointerup) 바로 누른 것으로 처리한다. 뒤따라오는 진짜 click은 한 번 무시한다. */
const FAST = '#inkBar, #lockZoom, .vtop, #audioPanel, #marksPanel, #lyPanel'; // 터치로 끈 직후 click이 빠지는 경우를 막는다
let fastDown = null, fastSkip = 0;
addEventListener('pointerdown', e => {
  if (e.pointerType === 'mouse') return;
  const b = e.target.closest && e.target.closest('button');
  fastDown = b && b.closest(FAST) ? { b, x: e.clientX, y: e.clientY } : null;
}, true);
addEventListener('pointerup', e => {
  const d = fastDown; fastDown = null;
  if (!d || e.pointerType === 'mouse') return;
  const b = e.target.closest && e.target.closest('button');
  if (b !== d.b || b.disabled || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 20) return;
  fastSkip = Date.now() + 600;
  b.click();
}, true);
addEventListener('click', e => {
  if (e.isTrusted && Date.now() < fastSkip && e.target.closest && e.target.closest(FAST)) { fastSkip = 0; e.preventDefault(); e.stopImmediatePropagation(); }
}, true);

const inkKey = layer => V.song.id + '|' + layer;
const strokesOf = (layer, p) => (V.ink[layer][p] ||= []);

function setInking(on) {
  V.inking = on;
  if (V.zoom > 1 && V.open) scheduleHi();
  stage.classList.toggle('inking', on);
  document.body.classList.toggle('inking', on);
  $('#inkBar').hidden = !on;
  if (on) {
    stopPlacing(); $('#metro').hidden = $('#marksPanel').hidden = $('#audioPanel').hidden = $('#lyPanel').hidden = true; showChrome(false);
    if (!V.zoomHint) { V.zoomHint = true; toast('두 손가락으로 벌리면 확대, 끌면 이동합니다', 3500); }
  } else {
    showChrome(true);
    lassoClear();
    if (V.tool === 'hand' || V.tool === 'lasso') $('#inkBar [data-tool=pen]').click();
  }
  if (typeof renderAudio === 'function') renderAudio();
  updateChrome();
}
$('#vInk').addEventListener('click', () => setInking(!V.inking));
$('#inkDone').addEventListener('click', () => setInking(false));
$('#inkBar').addEventListener('click', e => {
  const b = e.target.closest('[data-tool]'); if (!b) return;
  V.tool = b.dataset.tool;
  if (b.dataset.color) V.color = b.dataset.color;
  for (const x of $$('#inkBar [data-tool]')) x.classList.toggle('on', x === b);
  if (V.tool !== 'lasso') lassoClear();
  else if (!V.lassoHint) { V.lassoHint = true; toast('옮길 필기를 손가락이나 펜으로 둘러서 고른 뒤, 고른 상자를 끌어 옮기세요', 3500); }
});
const INK_PEN_PX = [1.2, 2.5, 4.5, 8], INK_HL_PX = [8, 14, 22, 32];
const INK_SIZES = INK_PEN_PX;
function setInkSize(i, save) {
  V.size = Math.min(INK_SIZES.length - 1, Math.max(0, i | 0));
  for (const x of $$('#inkSize button')) x.classList.toggle('on', +x.dataset.size === V.size);
  if (save) { S.cfg.inkSize = V.size; DB.put('kv', S.cfg, 'cfg'); }
}
$('#inkSize').addEventListener('click', e => { const b = e.target.closest('[data-size]'); if (b) setInkSize(+b.dataset.size, true); });
$('#inkLayer').addEventListener('click', e => {
  const b = e.target.closest('[data-layer]'); if (!b) return;
  V.layer = b.dataset.layer;
  lassoClear();
  for (const x of $$('#inkLayer button')) x.classList.toggle('on', x === b);
  toast(V.layer === 'band' ? '밴드 공용 필기: 연결된 멤버 모두에게 보입니다' : '나만 보기 필기: 이 기기에만 저장됩니다');
});
$('#inkUndo').addEventListener('click', () => {
  const u = V.undo.pop(); if (!u) return toast('되돌릴 필기가 없습니다');
  lassoClear();
  // 통째로 예전 상태로 되돌리지 않고 내가 바꾼 것만 되돌린다 (그 사이 다른 멤버가 그린 선은 남긴다)
  for (const x of u.multi || [u]) {
    const ops = { add: x.removed, del: x.added.map(skey) };
    V.ink[x.layer][x.page] = applyOps(V.ink[x.layer][x.page] || [], ops);
    saveInk(x.page, x.layer, null, ops);
  }
  redrawInk();
  if (u.multi) toast('지운 필기를 되살렸습니다');
});
/* 모두 지우기: 지금 고른 필기(밴드 공용 / 나만 보기)를 이 쪽 또는 곡 전체에서 지운다 */
const shownPages = () => V.mode === 'page' ? Array.from({ length: V.spread }, (_, i) => V.page + i).filter(p => V.doc && p <= V.doc.numPages) : [V.page];
const inkCount = (layer, pages) => pages.reduce((n, p) => n + (V.ink[layer][p] || []).length, 0);
$('#inkClear').addEventListener('click', () => {
  if (!V.song) return;
  const layer = V.layer, pages = shownPages();
  const allPages = Object.keys(V.ink[layer]).map(Number).filter(p => (V.ink[layer][p] || []).length);
  const nAll = inkCount(layer, allPages), nPage = inkCount(layer, pages);
  const lname = layer === 'band' ? '밴드 공용' : '나만 보기';
  if (!nAll) return toast(`지울 ${lname} 필기가 없습니다`);
  $('#inkClrMsg').textContent = `${lname} 필기를 지웁니다.${layer === 'band' && Sync.isOn() ? ' 밴드 멤버 모두의 화면에서 지워집니다.' : ''} 지운 뒤에도 [되돌리기]로 되살릴 수 있습니다.`;
  const pl = pages.length > 1 ? `${pages[0]}–${pages[pages.length - 1]}쪽` : `${pages[0]}쪽`;
  $('#inkClrPage').textContent = `이 쪽만 지우기 (${pl} · ${nPage}개)`;
  $('#inkClrPage').disabled = !nPage;
  $('#inkClrAll').textContent = `곡 전체 지우기 (${allPages.length}쪽 · ${nAll}개)`;
  $('#inkClrDlg').returnValue = '';
  openDlg($('#inkClrDlg'));
});
$('#inkClrDlg').addEventListener('close', () => {
  const v = $('#inkClrDlg').returnValue; if (v !== 'page' && v !== 'all') return;
  const layer = V.layer;
  const pages = v === 'page' ? shownPages() : Object.keys(V.ink[layer]).map(Number);
  const multi = [];
  for (const p of pages) {
    const removed = V.ink[layer][p] || []; if (!removed.length) continue;
    V.ink[layer][p] = [];
    multi.push({ layer, page: p, added: [], removed });
    saveInk(p, layer, null, { add: [], del: removed.map(skey) });
  }
  if (!multi.length) return;
  V.undo.push({ multi }); if (V.undo.length > 60) V.undo.shift();
  redrawInk();
  toast(`필기 ${multi.reduce((n, x) => n + x.removed.length, 0)}개를 지웠습니다 · [되돌리기]로 되살릴 수 있습니다`, 3500);
});
/* 선 하나를 알아보는 키 (다른 기기에서 받은 선도 같은 키가 나온다) */
const skey = s => s.i || [s.k, s.c, s.w, (s.p || []).length, (s.p || []).slice(0, 6).join(',')].join('|');
function applyOps(list, ops) {
  const del = new Set(ops.del || []);
  const out = list.filter(s => !del.has(skey(s)));
  const have = new Set(out.map(skey));
  for (const s of ops.add || []) if (!have.has(skey(s))) { out.push(s); have.add(skey(s)); }
  return out;
}
function diffOps(prev, next) {
  const pk = new Set(prev.map(skey)), nk = new Set(next.map(skey));
  return { added: next.filter(s => !pk.has(skey(s))), removed: prev.filter(s => !nk.has(skey(s))) };
}

function drawInk(box) {
  const cv = box.querySelector('.ink');
  const p = +box.dataset.p;
  if (V.lsel && V.lsel.page === p && !V.lmove) lassoPaint(box); // 고른 필기를 다른 멤버가 지웠으면 상자도 맞춘다
  // 필기가 없는 쪽은 캔버스를 비워 둔다(투명한 큰 캔버스도 화면 이동을 느리게 한다)
  if (!(V.ink.band[p] || []).length && !(V.ink.me[p] || []).length && !(live.size && [...live.values()].some(l => l.page === p))) {
    if (cv.width !== 1) { cv.width = 1; cv.height = 1; }
    if (box._ih) drawInkHi(box); // 다 지웠으면 덧그린 필기도 비운다
    return;
  }
  // 바탕 필기는 100% 크기 기준(화면 픽셀 밀도까지). 확대하면 보이는 부분은 drawInkHi가 확대 배율로 선명하게 덧그린다
  const w = +box.dataset.bw, h = +box.dataset.bh;
  let dpr = Math.min(Math.max(devicePixelRatio || 1, 1.5), 3);
  if (w * h * dpr * dpr > 8e6) dpr = Math.sqrt(8e6 / (w * h));
  if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
  const ctx = cv.getContext('2d');
  ctx.clearRect(0, 0, cv.width, cv.height);
  for (const layer of ['band', 'me']) for (const s of V.ink[layer][p] || []) paintStroke(ctx, cv, s);
  if (live.size) drawLive(ctx, cv, p);
  // 덧그린 영역 아래의 흐린 바탕 필기는 지운다(겹쳐 번져 보이지 않게). 영역 밖은 남겨 이동 중에도 필기가 보인다
  if (box._ih) { const ih = box._ih, k = cv.width / ih.bw; ctx.clearRect(ih.x * k, ih.y * k, ih.w * k, ih.h * k); drawInkHi(box); }
  else if (V.zoom > 1 && V.open && onScreen(box)) scheduleHi(); // 확대 중 이 쪽(화면에 보이는 쪽)에 처음 쓴 필기도 곧 선명하게
}
// 확대 상태: 보이는 영역의 필기를 확대 배율로 그린다(영역·배율은 renderHi가 정해 box._ih에 둔다)
function drawInkHi(box) {
  const ih = box._ih, cv = box.querySelector('canvas.inkhi'); if (!ih || !cv) return;
  const ctx = cv.getContext('2d'), p = +box.dataset.p;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, cv.width, cv.height);
  ctx.setTransform(1, 0, 0, 1, -ih.x * ih.d, -ih.y * ih.d);
  const full = { width: ih.bw * ih.d, height: ih.bh * ih.d }; // 확대된 쪽 전체 크기(장치 픽셀)
  for (const layer of ['band', 'me']) for (const s of V.ink[layer][p] || []) paintStroke(ctx, full, s);
  if (live.size) drawLive(ctx, full, p);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}
function paintStroke(ctx, cv, s) {
  {
    const pts = s.p; if (!pts || pts.length < 2) return;
    ctx.save();
    ctx.globalAlpha = s.k === 'hl' ? 0.35 : 1;
    ctx.strokeStyle = ctx.fillStyle = s.c;
    ctx.lineWidth = Math.max(1, s.w * cv.width);
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(pts[0] * cv.width, pts[1] * cv.height);
    if (pts.length === 2) ctx.lineTo(pts[0] * cv.width + 0.1, pts[1] * cv.height);
    for (let i = 2; i < pts.length; i += 2) {
      const x = pts[i] * cv.width, y = pts[i + 1] * cv.height;
      const px = pts[i - 2] * cv.width, py = pts[i - 1] * cv.height;
      ctx.quadraticCurveTo(px, py, (px + x) / 2, (py + y) / 2);
    }
    ctx.lineTo(pts[pts.length - 2] * cv.width, pts[pts.length - 1] * cv.height);
    ctx.stroke();
    ctx.restore();
  }
}
/* 필기 선택(올가미): 둘러서 고른 필기를 끌어서 옮긴다. 옮긴 선은 새 선으로 저장해 멤버 화면에서도 옮겨진다 */
function lassoLayer(box) {
  let o = box.querySelector(':scope > .lasso');
  if (!o) { o = document.createElement('div'); o.className = 'lasso'; box.append(o); }
  return o;
}
function lassoSel(page) {
  const L = V.lsel; if (!L || L.page !== page) return [];
  return strokesOf(L.layer, page).filter(s => L.keys.has(skey(s)));
}
function selBox(list) {
  let x0 = 1, y0 = 1, x1 = 0, y1 = 0;
  for (const s of list) {
    const h = (s.w || 0) / 2;
    for (let i = 0; i < s.p.length; i += 2) {
      x0 = Math.min(x0, s.p[i] - h); x1 = Math.max(x1, s.p[i] + h);
      y0 = Math.min(y0, s.p[i + 1] - h); y1 = Math.max(y1, s.p[i + 1] + h);
    }
  }
  return { x0, y0, x1, y1 };
}
function lassoPaint(box, poly, objs) {
  const o = lassoLayer(box), page = +box.dataset.p;
  if (poly) {
    const pts = []; for (let i = 0; i < poly.length; i += 2) pts.push(`${poly[i]},${poly[i + 1]}`);
    o.innerHTML = `<svg viewBox="0 0 1 1" preserveAspectRatio="none"><polygon points="${pts.join(' ')}"/></svg>`;
    return;
  }
  const list = objs || lassoSel(page);
  if (!list.length) { o.innerHTML = ''; if (!objs && V.lsel && V.lsel.page === page) V.lsel = null; return; }
  const b = selBox(list), pad = 0.008;
  const L = Math.max(0, b.x0 - pad), T = Math.max(0, b.y0 - pad), W = Math.min(1, b.x1 + pad) - L, H = Math.min(1, b.y1 + pad) - T;
  o.innerHTML = `<div class="lsel" style="left:${L * 100}%;top:${T * 100}%;width:${W * 100}%;height:${H * 100}%"><b>${list.length}</b></div>`;
}
function lassoClear() {
  V.lsel = null; V.lmove = false;
  for (const o of stage.querySelectorAll('.pg > .lasso')) o.innerHTML = '';
}
function inPoly(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
    const xi = poly[i], yi = poly[i + 1], xj = poly[j], yj = poly[j + 1];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function lassoPlace(c, d) {
  for (const [s, base] of c.objs) s.p = base.map((v, i) => Math.round((v + d[i % 2]) * 1e4) / 1e4);
}
function lassoEnd(box, page, c) {
  const lname = l => (l === 'band' ? '밴드 공용' : '나만 보기');
  if (c.lasso === 'draw') {
    const poly = c.poly;
    if (poly.length < 8) { lassoClear(); return; } // 그냥 누름: 고르기 해제
    const pick = layer => strokesOf(layer, page).filter(s => {
      let n = 0; const m = s.p.length / 2;
      for (let i = 0; i < s.p.length; i += 2) if (inPoly(s.p[i], s.p[i + 1], poly)) n++;
      return m > 0 && n * 2 >= m;
    });
    const got = pick(V.layer);
    if (!got.length) {
      lassoLayer(box).innerHTML = '';
      const other = V.layer === 'band' ? 'me' : 'band';
      return toast(pick(other).length ? `고른 곳에는 ${lname(other)} 필기만 있습니다. 위쪽에서 '${lname(other)}'를 누른 뒤 다시 고르세요` : '둘러싼 곳에 필기가 없습니다', 3500);
    }
    V.lsel = { page, layer: V.layer, keys: new Set(got.map(skey)) };
    lassoPaint(box);
    toast(`필기 ${got.length}개를 골랐습니다 · 상자를 끌어 옮기세요 (바깥을 누르면 해제)`, 2500);
    return;
  }
  V.lmove = false;
  const r = box.getBoundingClientRect();
  const list = strokesOf(c.layer, page), objs = [...c.objs.keys()].filter(s => list.includes(s));
  if (Math.hypot(c.d[0] * r.width, c.d[1] * r.height) < 3 || !objs.length) { lassoPlace(c, [0, 0]); drawInk(box); lassoPaint(box); return; }
  lassoPlace(c, c.d);
  for (const s of objs) s.i = uid().slice(0, 12); // 옮긴 선은 새 선(멤버 화면에서 예전 자리 선은 지워지고 새 자리에 그려진다)
  V.lsel = { page, layer: c.layer, keys: new Set(objs.map(skey)) };
  const d = diffOps(c.prev, list);
  if (d.added.length || d.removed.length) {
    V.undo.push({ layer: c.layer, page, added: d.added, removed: d.removed }); if (V.undo.length > 60) V.undo.shift();
    saveInk(page, c.layer, null, { add: d.added, del: d.removed.map(skey) });
  }
  drawInk(box); lassoPaint(box);
}
// 고른 필기 지우기: Delete 키
addEventListener('keydown', e => {
  if (!V.open || !V.inking || !V.lsel || !(e.key === 'Delete' || e.key === 'Backspace')) return;
  if (e.target.closest && e.target.closest('input, textarea, [contenteditable]')) return;
  const L = V.lsel, prev = clone(strokesOf(L.layer, L.page));
  V.ink[L.layer][L.page] = strokesOf(L.layer, L.page).filter(s => !L.keys.has(skey(s)));
  const d = diffOps(prev, V.ink[L.layer][L.page]);
  lassoClear();
  if (d.removed.length) {
    V.undo.push({ layer: L.layer, page: L.page, added: [], removed: d.removed });
    saveInk(L.page, L.layer, null, { add: [], del: d.removed.map(skey) });
    redrawInk(); toast(`고른 필기 ${d.removed.length}개를 지웠습니다`);
  }
  e.preventDefault();
});
function redrawInk() { for (const b of stage.children) if (b.classList.contains('pg')) drawInk(b); }

const pendingInk = new Map(); // '곡|쪽' → { songId, page, strokes, sent } (곡을 바꿔도 앞 곡 필기가 제 곡으로 저장되게)
const flushInk = debounce(() => {
  if (!Sync.isOn()) return pendingInk.clear();
  for (const q of pendingInk.values()) Sync.pushInk(q.songId, q.page, q.strokes, !q.sent).catch(e => toast('필기 공유 실패: ' + e.message));
  pendingInk.clear();
}, 700);
const INK_LIVE_MAX = 200 * 1024; // 실시간 메시지 한도(256KB)보다 작게
function saveInk(page, layer = V.layer, sid = null, ops = null) {
  if (!V.song) return;
  DB.put('ink', V.ink[layer], inkKey(layer));
  if (layer !== 'band') return;
  const songId = V.song.id, strokes = V.ink.band[page] || [];
  let sent = false;
  if (Sync.isOn()) {
    // 바뀐 것(ops)을 같이 보내 받는 쪽이 자기 선을 잃지 않게 합치고, 쪽 전체(strokes)는 예전 버전 앱용
    const msg = { songId, page, sid };
    if (ops) msg.ops = { add: ops.add || [], del: ops.del || [] };
    msg.strokes = strokes;
    if (JSON.stringify(msg).length >= INK_LIVE_MAX) delete msg.strokes; // 너무 크면 바뀐 것만
    if ((msg.strokes || msg.ops) && JSON.stringify(msg).length < INK_LIVE_MAX) { Sync.send('inkp', msg); sent = true; }
  }
  const k = songId + '|' + page, old = pendingInk.get(k);
  pendingInk.set(k, { songId, page, strokes, sent: (old ? old.sent : true) && sent });
  flushInk();
}

/* 실시간 필기: 긋는 중인 선을 0.1초마다 멤버에게 보낸다 */
const live = new Map(); // sid → { page, s, t } 다른 멤버가 긋는 중인 선
let liveOut = null, liveT = 0, liveTimer = 0;
function liveSend(force) {
  clearTimeout(liveTimer); liveTimer = 0;
  if (!liveOut || !Sync.isOn() || !V.song) return;
  const now = Date.now();
  if (!force && now - liveT < 100) { liveTimer = setTimeout(() => liveSend(true), 100 - (now - liveT)); return; }
  liveT = now;
  const { sid, page, s } = liveOut;
  if (s.p.length > 6000) return; // 아주 긴 선은 펜을 뗄 때 한 번에 보낸다
  Sync.send('inkl', { songId: V.song.id, page, sid, k: s.k, c: s.c, w: s.w, p: s.p });
}
function drawLive(ctx, cv, page) {
  for (const [sid, l] of live) {
    if (Date.now() - l.t > 6000) { live.delete(sid); continue; }
    if (l.page === page) paintStroke(ctx, cv, l.s);
  }
}

function bindInk(box) {
  const cv = box.querySelector('.ink');
  const page = +box.dataset.p;
  let cur = null;
  const pos = e => {
    const r = cv.getBoundingClientRect();
    return [Math.round((e.clientX - r.left) / r.width * 1e4) / 1e4, Math.round((e.clientY - r.top) / r.height * 1e4) / 1e4];
  };
  const erase = ([x, y]) => {
    const r = cv.getBoundingClientRect();
    const list = strokesOf(V.layer, page);
    const keep = list.filter(s => {
      for (let i = 0; i < s.p.length; i += 2) {
        if (Math.hypot((s.p[i] - x) * r.width, (s.p[i + 1] - y) * r.height) < 14) return false;
      }
      return true;
    });
    if (keep.length !== list.length) { V.ink[V.layer][page] = keep; cur.changed = true; }
  };
  cv.addEventListener('pointerdown', e => {
    if (!V.inking) return;
    if (e.pointerType === 'pen') V.penSeen = true;
    else if (e.pointerType === 'touch' && V.penSeen) return; // 펜을 쓰면 손바닥 터치는 무시
    e.preventDefault(); e.stopPropagation();
    try { cv.setPointerCapture(e.pointerId); } catch (_) {}
    if (V.tool === 'lasso') {
      const pt = pos(e), list = lassoSel(page), b = list.length ? selBox(list) : null, m = 0.02;
      if (b && pt[0] > b.x0 - m && pt[0] < b.x1 + m && pt[1] > b.y0 - m && pt[1] < b.y1 + m) {
        const layer = V.lsel.layer;
        cur = { id: e.pointerId, lasso: 'move', start: pt, d: [0, 0], layer, prev: clone(strokesOf(layer, page)), objs: new Map(list.map(s => [s, s.p.slice()])) };
        V.lmove = true;
      } else {
        if (V.lsel) lassoClear();
        cur = { id: e.pointerId, lasso: 'draw', poly: pt.slice() };
        lassoPaint(box, cur.poly);
      }
      const mine = cur;
      inkAbort = () => {
        if (cur !== mine) return;
        cur = null;
        if (mine.lasso === 'move') { lassoPlace(mine, [0, 0]); V.lmove = false; drawInk(box); lassoPaint(box); } else lassoLayer(box).innerHTML = '';
      };
      return;
    }
    const prevStrokes = clone(strokesOf(V.layer, page));
    cur = { id: e.pointerId, prev: prevStrokes };
    const layer = V.layer, mine = cur;
    inkAbort = () => {
      if (cur !== mine) return;
      if (mine.s) V.ink[layer][page] = strokesOf(layer, page).filter(x => x !== mine.s); // 그리다 만 선만 뺀다
      else V.ink[layer][page] = applyOps(strokesOf(layer, page), { add: diffOps(mine.prev, strokesOf(layer, page)).removed });
      cur = null; inkNow = null;
      if (liveOut) { clearTimeout(liveTimer); liveOut = null; if (Sync.isOn() && V.song) Sync.send('inkp', { songId: V.song.id, page, sid: mine.sid, ops: { add: [], del: [] } }); }
      drawInk(box);
    };
    if (V.tool === 'eraser') { cur.erase = true; erase(pos(e)); drawInk(box); return; }
    // 두께는 지금 화면에 보이는 크기 기준(px)으로 정한다: 폰처럼 악보가 작게 보여도 단계 차이가 분명하고, 확대하면 더 가늘게 쓸 수 있다
    const shownW = cv.getBoundingClientRect().width || 1;
    const px = (V.tool === 'hl' ? INK_HL_PX : INK_PEN_PX)[V.size] ?? 3;
    cur.s = { i: uid().slice(0, 12), k: V.tool, c: V.color, w: Math.round(px / shownW * 1e5) / 1e5, p: pos(e) };
    strokesOf(V.layer, page).push(cur.s);
    cur.changed = true;
    if (V.layer === 'band') { cur.sid = uid(); liveOut = { sid: cur.sid, page, s: cur.s }; liveT = 0; liveSend(true); }
    inkNow = { page, layer: V.layer, s: cur.s };
    drawInk(box);
  });
  cv.addEventListener('pointermove', e => {
    if (!cur || e.pointerId !== cur.id) return;
    e.preventDefault();
    if (cur.lasso) {
      const pt = pos(e);
      if (cur.lasso === 'draw') {
        const q = cur.poly, r = cv.getBoundingClientRect();
        if (Math.hypot((pt[0] - q[q.length - 2]) * r.width, (pt[1] - q[q.length - 1]) * r.height) > 4) { q.push(...pt); lassoPaint(box, q); }
      } else {
        cur.d = [pt[0] - cur.start[0], pt[1] - cur.start[1]];
        lassoPlace(cur, cur.d); drawInk(box); lassoPaint(box, null, [...cur.objs.keys()]);
      }
      return;
    }
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    for (const ev of (evs.length ? evs : [e])) { const pt = pos(ev); if (cur.erase) erase(pt); else cur.s.p.push(...pt); }
    if (cur.sid) liveSend();
    drawInk(box);
  });
  const end = e => {
    if (!cur || e.pointerId !== cur.id) return;
    if (cur.lasso) { const c = cur; cur = null; inkAbort = () => {}; if (e.type === 'pointercancel') { if (c.lasso === 'move') { lassoPlace(c, [0, 0]); V.lmove = false; drawInk(box); } lassoPaint(box); } else lassoEnd(box, page, c); return; }
    clearTimeout(liveTimer); liveOut = null; inkNow = null;
    if (cur.changed) {
      const d = diffOps(cur.prev, strokesOf(V.layer, page));
      if (d.added.length || d.removed.length) {
        V.undo.push({ layer: V.layer, page, added: d.added, removed: d.removed }); if (V.undo.length > 60) V.undo.shift();
      }
      saveInk(page, V.layer, cur.sid || null, { add: d.added, del: d.removed.map(skey) });
    }
    cur = null; inkAbort = () => {};
  };
  cv.addEventListener('pointerup', end);
  cv.addEventListener('pointercancel', end);
}

/* ---------- 필기 중 확대 ----------
   필기 좌표는 페이지 크기에 대한 비율로 저장되므로 확대해도 그대로 맞는다.
   두 손가락: 벌리면 확대, 끌면 이동. 펜을 쓰는 중이면 손가락 하나로도 이동. "이동" 도구, Ctrl+휠도 된다. */
let inkAbort = () => {};
let inkNow = null; // 내가 지금 긋고 있는 선 (멤버 필기가 들어와도 지워지지 않게)
const ZMIN = 1, ZMAX = 4;
function updateZoomUi() {
  const t = Math.round(V.zoom * 100) + '%';
  $('#zVal').textContent = $('#lzVal').textContent = $('#vzVal').textContent = t;
  $('#zOut').disabled = $('#lzOut').disabled = $('#vzOut').disabled = V.zoom <= ZMIN;
  $('#zIn').disabled = $('#lzIn').disabled = $('#vzIn').disabled = V.zoom >= ZMAX;
  $('#vzVal').classList.toggle('on', V.zoom > 1);
  $('#lockZoom').hidden = !V.open;
}
const canZoom = () => V.open;
const redrawZoomed = debounce(() => {
  if (!V.doc) return;
  const r = stage.getBoundingClientRect();
  for (const b of stage.querySelectorAll('.pg')) {
    const br = b.getBoundingClientRect();
    if (br.bottom > r.top - r.height && br.top < r.bottom + r.height) drawInk(b); // 필기 해상도만 맞춘다(먼 페이지는 그대로)
  }
  renderHi();
}, 150);
function setZoom(z, cx, cy) {
  z = Math.min(ZMAX, Math.max(ZMIN, Math.round(z * 100) / 100));
  if (!V.doc || z === V.zoom) return;
  const r = stage.getBoundingClientRect();
  if (cx == null) { cx = r.left + r.width / 2; cy = r.top + r.height / 2; }
  const ax = cx - r.left, ay = cy - r.top;
  const ox = stage.scrollLeft + ax, oy = stage.scrollTop + ay;
  const k = z / V.zoom;
  V.zoom = z;
  clearHi();
  for (const b of stage.querySelectorAll('.pg')) {
    b.style.width = Math.round(b.dataset.bw * z) + 'px';
    b.style.height = Math.round(b.dataset.bh * z) + 'px';
  }
  stage.classList.toggle('zoomed', z > 1);
  stage.scrollLeft = ox * k - ax;
  stage.scrollTop = oy * k - ay;
  updateZoomUi();
  redrawZoomed();
}
$('#zIn').addEventListener('click', () => setZoom(V.zoom >= 2 ? V.zoom + 1 : V.zoom + 0.5));
$('#zOut').addEventListener('click', () => setZoom(V.zoom > 2 ? V.zoom - 1 : V.zoom - 0.5));
$('#zVal').addEventListener('click', () => setZoom(V.zoom > 1 ? 1 : 2));
$('#vzIn').addEventListener('click', () => setZoom(V.zoom >= 2 ? V.zoom + 1 : V.zoom + 0.5));
$('#vzOut').addEventListener('click', () => setZoom(V.zoom > 2 ? V.zoom - 1 : V.zoom - 0.5));
$('#vzVal').addEventListener('click', () => setZoom(V.zoom > 1 ? 1 : 2));
$('#lzIn').addEventListener('click', () => setZoom(V.zoom >= 2 ? V.zoom + 1 : V.zoom + 0.5));
$('#lzOut').addEventListener('click', () => setZoom(V.zoom > 2 ? V.zoom - 1 : V.zoom - 0.5));
$('#lzVal').addEventListener('click', () => setZoom(V.zoom > 1 ? 1 : 2));
stage.addEventListener('wheel', e => {
  if (!canZoom() || !(e.ctrlKey || e.metaKey)) return;
  e.preventDefault();
  setZoom(V.zoom * Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY);
}, { passive: false });

const G = { pts: new Map(), g: null };
const gMid = () => { const a = [...G.pts.values()]; return a.length > 1 ? { x: (a[0].x + a[1].x) / 2, y: (a[0].y + a[1].y) / 2, d: Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y) } : { x: a[0].x, y: a[0].y, d: 0 }; };
stage.addEventListener('pointerdown', e => {
  if (!canZoom()) return;
  const normal = !V.inking && !LOCK;
  const panOnly = !!LOCK || (V.inking && (V.tool === 'hand' || (e.pointerType === 'touch' && V.penSeen)));
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  if (!normal && e.pointerType !== 'touch' && !panOnly && !G.g) return; // 필기 중 펜, 마우스는 그대로 그린다
  G.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  G.moved = false;
  if (G.g || panOnly || G.pts.size >= 2) {
    e.stopPropagation(); e.preventDefault();
    if (G.pts.size >= 2) inkAbort();
    const m = gMid();
    G.g = { z0: V.zoom, d0: m.d, x: m.x, y: m.y, n: G.pts.size };
    try { stage.setPointerCapture(e.pointerId); } catch (_) {}
    lpStop(); // 두 손가락 확대·이동 중에는 꾹 누르기를 취소
  }
}, true);
stage.addEventListener('pointermove', e => {
  if (!G.pts.has(e.pointerId)) return;
  const last = G.pts.get(e.pointerId);
  G.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (!G.g) {
    // 평소 보기에서 확대된 상태: 손가락 하나(또는 마우스)로 끌면 이동, 탭은 그대로 페이지 넘김
    // 구간 이름표를 끄는 중이면 악보는 그대로 둔다
    if (!V.inking && !LOCK && V.zoom > 1 && G.pts.size === 1 && !(mkDrag && mkDrag.id === e.pointerId) && (e.pointerType !== 'mouse' || e.buttons & 1)) {
      const dx = e.clientX - last.x, dy = e.clientY - last.y;
      stage.scrollLeft -= dx; stage.scrollTop -= dy;
      if (Math.abs(dx) + Math.abs(dy) > 0) G.moved = true;
      e.preventDefault();
    }
    return;
  }
  e.stopPropagation(); e.preventDefault();
  const m = gMid();
  if (G.pts.size !== G.g.n) { G.g = { z0: V.zoom, d0: m.d, x: m.x, y: m.y, n: G.pts.size }; return; }
  if (G.pts.size >= 2 && G.g.d0 > 10) setZoom(G.g.z0 * m.d / G.g.d0, m.x, m.y);
  stage.scrollLeft -= m.x - G.g.x; stage.scrollTop -= m.y - G.g.y;
  G.g.x = m.x; G.g.y = m.y;
}, true);
const gEnd = e => {
  if (!G.pts.delete(e.pointerId)) return;
  if (G.g) { e.stopPropagation(); if (G.pts.size) { const m = gMid(); G.g = { z0: V.zoom, d0: m.d, x: m.x, y: m.y, n: G.pts.size }; } else G.g = null; }
};
stage.addEventListener('pointerup', gEnd, true);
for (const t of ['touchstart', 'touchmove']) stage.addEventListener(t, e => { if (V.open && e.touches.length >= 2) e.preventDefault(); }, { passive: false });
stage.addEventListener('pointercancel', gEnd, true);

/* ---------- 구간 바로가기 ---------- */
const marksOf = s => (s && Array.isArray(s.marks) ? s.marks : []);
const sortedMarks = () => [...marksOf(V.song)].sort((a, b) => a.page - b.page || (Math.abs(a.y - b.y) > 0.025 ? a.y - b.y : (a.x ?? 0) - (b.x ?? 0)));

function drawTags(box) {
  for (const t of box.querySelectorAll('.mk')) t.remove();
  const p = +box.dataset.p;
  for (const m of marksOf(V.song).filter(m => m.page === p)) {
    const t = document.createElement('div');
    t.className = 'mk'; t.dataset.mk = m.id;
    t.style.top = (m.y * 100) + '%'; t.style.left = ((m.x ?? 0.02) * 100) + '%';
    if (m.h) { const i = document.createElement('i'); i.style.height = (m.h * box.dataset.bh / box.dataset.bw * 100) + 'cqw'; t.append(i); }
    const s = document.createElement('span'); s.textContent = m.label; t.append(s);
    box.append(t);
  }
}
/* 3칸까지만 보이고 나머지는 스크롤: 위아래에 더 있으면 흐리게 표시 */
function fadeMore(el) {
  if (!el) return;
  const upd = () => {
    el.classList.toggle('more', el.scrollHeight - el.scrollTop - el.clientHeight > 2);
    el.classList.toggle('less', el.scrollTop > 2);
  };
  if (!el._fm) { el._fm = true; el.addEventListener('scroll', upd, { passive: true }); }
  requestAnimationFrame(upd);
}
function renderMarks() {
  const ms = sortedMarks();
  const chips = $('#vChips');
  chips.hidden = !ms.length;
  chips.innerHTML = ms.map((m, i) => `<button class="chip" data-mk="${esc(m.id)}">${i < 9 ? `<i>${i + 1}</i>` : ''}${esc(m.label)}</button>`).join('');
  $('#mkList').innerHTML = ms.length
    ? ms.map(m => `<li data-mk="${esc(m.id)}"><button class="vbtn" data-act="go">${esc(m.label)} <span>· ${m.page}쪽</span></button><button class="vbtn" data-act="edit" aria-label="${esc(m.label)} 고치기">✎</button></li>`).join('')
    : '<li class="hint">아직 구간이 없습니다.</li>';
  for (const b of stage.querySelectorAll('.pg')) drawTags(b);
  fadeMore($('#mkList'));
  mkSelDecorate();
  updateChrome();
}
/* 지금 보고 있는 위치의 구간을 빨간 칩으로 표시 */
/* 폭 맞춤에서 구간으로 이동하면 그 구간 줄이 오는 위치 (화면 위 메뉴 아래 + 30px) */
const markLine = () => ($('#viewer').classList.contains('hide-chrome') ? 24 : $('.vtop').offsetHeight + 16) + 30;
function curChip() {
  const ms = sortedMarks(); if (!ms.length) return;
  let cur = null;
  if (V.mode === 'width') {
    const line = stage.scrollTop + markLine() + 6;
    for (const m of ms) { const b = stage.children[m.page - 1]; if (b && b.offsetTop + m.y * b.offsetHeight <= line) cur = m; }
  } else {
    const last = V.page + V.spread - 1;
    for (const m of ms) if (m.page <= last) cur = m;
  }
  // 방금 누른 구간: 악보가 그 자리에 머물러 있으면 그 구간을 표시 (끝까지 스크롤이 안 되는 마지막 구간, 한 쪽에 구간이 여러 개인 경우)
  const j = V.jumped, jm = j && ms.find(m => m.id === j.id);
  if (jm && j.mode === V.mode) {
    const still = V.mode === 'width'
      ? Math.abs(stage.scrollTop - Math.min(j.top, stage.scrollHeight - stage.clientHeight)) < 12
      : jm.page >= V.page && jm.page <= V.page + V.spread - 1;
    if (still) cur = jm;
  }
  // 음원이 악보를 넘기는 중이면 음원 위치의 구간을 표시 (마지막 쪽처럼 끝까지 스크롤이 안 되는 경우)
  if (typeof A !== 'undefined' && A.followMark && audioReady() && !AU.paused && S.cfg.audioFollow !== false && !LOCK) cur = ms.find(m => m.id === A.followMark) || cur;
  for (const c of $$('#vChips .chip')) c.classList.toggle('cur', !!cur && c.dataset.mk === cur.id);
}
stage.addEventListener('scroll', debounce(curChip, 80), { passive: true });

async function jumpToMark(id, remote = false, fromAudio = false) {
  const m = marksOf(V.song).find(x => x.id === id);
  if (!m || !V.doc) return;
  $('#marksPanel').hidden = true;
  if (V.mode === 'page') {
    V.jumped = { id, mode: 'page' };
    const shown = [...stage.querySelectorAll('.pg')].some(b => +b.dataset.p === m.page);
    if (!shown) { V.page = m.page; await render(); }
  } else {
    const b = stage.children[m.page - 1];
    if (b) {
      V.page = m.page;
      const top = Math.max(0, b.offsetTop + m.y * b.offsetHeight - markLine());
      V.jumped = { id, mode: V.mode, top };
      stage.scrollTo({ top, behavior: 'smooth' });
    }
  }
  updateChrome();
  const t = stage.querySelector(`.mk[data-mk="${CSS.escape(id)}"]`);
  if (t) { t.classList.remove('hit'); void t.offsetWidth; t.classList.add('hit'); }
  for (const c of $$('#vChips .chip')) c.classList.toggle('cur', c.dataset.mk === id);
  if (!remote) { V.navMark = id; navOut(); }
  if (!remote && !fromAudio && m.t != null && audioReady()) {
    // 구간을 누르면 음원도 그 지점으로 (멈춰 있으면 위치만 옮긴다)
    if (A.loop && (m.t < (A.a || 0) || (A.b != null && m.t >= A.b))) { A.loop = false; A.loopMark = null; }
    A.followMark = m.id; AU.currentTime = m.t; renderAudio();
  }
}

/* 탭한 곳 근처의 마디선(세로줄)을 찾아 그 마디 시작에 구간을 붙인다 */
function barAt(box, cx, cy) {
  const r = box.getBoundingClientRect();
  const cl = v => Math.round(Math.min(1, Math.max(0, v)) * 1e4) / 1e4;
  const pos = { page: +box.dataset.p, x: cl((cx - r.left) / r.width), y: cl((cy - r.top) / r.height) };
  try {
    const cv = box.querySelector('canvas.pdf');
    if (!cv || !cv.width) return pos;
    const k = cv.width / r.width; // 화면 px → 캔버스 px
    const px = (cx - r.left) * k, py = (cy - r.top) * k;
    const wx = Math.round(28 * k), wy = Math.round(70 * k);
    const x0 = Math.max(0, Math.round(px - wx)), x1 = Math.min(cv.width, Math.round(px + wx));
    const y0 = Math.max(0, Math.round(py - wy)), y1 = Math.min(cv.height, Math.round(py + wy));
    const W = x1 - x0, H = y1 - y0; if (W < 3 || H < 3) return pos;
    const d = cv.getContext('2d', { willReadFrequently: true }).getImageData(x0, y0, W, H).data;
    const ty = Math.round(py - y0);
    let best = null;
    const cols = [];
    for (let x = 0; x < W; x++) {
      // 탭한 높이를 지나는 어두운 세로 줄의 길이
      const dark = yy => { const i = (yy * W + x) * 4; return d[i + 3] > 128 && d[i] + d[i + 1] + d[i + 2] < 330; };
      let a = ty, b = ty, gap = 0;
      if (!dark(ty)) { let f = -1; for (let o = 1; o <= Math.round(6 * k) && f < 0; o++) { if (ty - o >= 0 && dark(ty - o)) f = ty - o; else if (ty + o < H && dark(ty + o)) f = ty + o; } if (f < 0) { cols.push(0); continue; } a = b = f; }
      while (a > 0 && (dark(a - 1) || (gap < 2 && ++gap))) a--;
      gap = 0; while (b < H - 1 && (dark(b + 1) || (gap < 2 && ++gap))) b++;
      cols.push(b - a); if (!best || b - a > best.len) best = { len: b - a };
      cols[x] = { len: b - a, a, b };
    }
    const minLen = 14 * k;
    if (!best || best.len < minLen) return pos;
    // 충분히 긴 세로줄 중 탭한 곳에서 가장 가까운 것 (가는 줄은 여러 칸이므로 가운데로)
    let pick = null;
    for (let x = 0; x < W; x++) {
      const c = cols[x]; if (!c || !c.len || c.len < Math.max(minLen, best.len * 0.75)) continue;
      const dist = Math.abs(x + x0 - px);
      if (!pick || dist < pick.dist) pick = { x, dist, c };
    }
    if (!pick) return pos;
    let xa = pick.x, xb = pick.x;
    while (xa > 0 && cols[xa - 1] && cols[xa - 1].len >= pick.c.len * 0.75) xa--;
    while (xb < W - 1 && cols[xb + 1] && cols[xb + 1].len >= pick.c.len * 0.75) xb++;
    if ((xb - xa) > 4 * k) return pos; // 굵은 덩어리(음표 머리, 글자)는 마디선이 아니다
    pos.x = cl(((xa + xb) / 2 + x0) / cv.width);
    pos.y = cl((pick.c.a + y0) / cv.height);
    pos.h = cl((pick.c.b - pick.c.a) / cv.height);
    pos.snap = true;
  } catch (_) {}
  return pos;
}
/* 악보 위 구간 이름표를 끌어서 아무 곳으로나 옮긴다 (다른 쪽으로도 가능) */
let mkDrag = null;
stage.addEventListener('pointerdown', e => {
  const sp = e.target.closest('.mk span');
  if (!sp || V.inking || V.placing || LOCK) return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  const t = sp.parentElement, box = t.closest('.pg'), r = box.getBoundingClientRect();
  mkDrag = { id: e.pointerId, t, sp, box, sx: e.clientX, sy: e.clientY, on: false,
    ox: e.clientX - (r.left + parseFloat(t.style.left) / 100 * r.width),
    oy: e.clientY - (r.top + parseFloat(t.style.top) / 100 * r.height) };
  try { sp.setPointerCapture(e.pointerId); } catch (_) {}
});
function mkDragPos(e, d = mkDrag) {
  const under = document.elementsFromPoint(e.clientX, e.clientY).map(el => el.closest && el.closest('.pg')).find(Boolean);
  const box = under || d.box, r = box.getBoundingClientRect();
  const cl = v => Math.round(Math.min(1, Math.max(0, v)) * 1e4) / 1e4;
  return { box, page: +box.dataset.p, x: cl((e.clientX - d.ox - r.left) / r.width), y: cl((e.clientY - d.oy - r.top) / r.height) };
}
stage.addEventListener('pointermove', e => {
  const d = mkDrag; if (!d || e.pointerId !== d.id) return;
  if (!d.on) {
    if (Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 6) return;
    d.on = true; tp = null; d.t.classList.add('drag');
    const i = d.t.querySelector('i'); if (i) i.remove();
  }
  e.preventDefault();
  const q = mkDragPos(e);
  if (q.box !== d.t.parentElement) q.box.append(d.t);
  d.t.style.left = (q.x * 100) + '%'; d.t.style.top = (q.y * 100) + '%';
});
const mkDragEnd = e => {
  const d = mkDrag; if (!d || e.pointerId !== d.id) return;
  mkDrag = null;
  if (!d.on) return; // 그냥 탭: 평소처럼 (화면 탭 동작)
  d.t.classList.remove('drag'); tp = null;
  if (e.type === 'pointercancel') return renderMarks();
  const q = mkDragPos(e, d);
  moveMark(d.t.dataset.mk, { page: q.page, x: q.x, y: q.y }, '구간 표시를 옮겼습니다');
};
stage.addEventListener('pointerup', mkDragEnd);
stage.addEventListener('pointercancel', mkDragEnd);
/* 꾹 누르기: 이름표 → 삭제, 악보 → 그 자리(마디선)에 구간 추가 */
let lp = null;
const lpStop = () => { if (lp) { clearTimeout(lp.timer); if (lp.sp) lp.sp.classList.remove('press'); lp = null; } };
stage.addEventListener('pointerdown', e => {
  lpStop();
  if (V.inking || V.placing || LOCK || !V.song || (e.pointerType === 'mouse' && e.button !== 0)) return;
  if (G.pts.size > 1) return;
  const sp = e.target.closest('.mk span');
  const box = e.target.closest('.pg'); if (!sp && !box) return;
  const x = e.clientX, y = e.clientY;
  lp = { id: e.pointerId, x, y, sp };
  if (sp) sp.classList.add('press');
  lp.timer = setTimeout(async () => {
    const L = lp; lp = null; if (!L) return;
    if (L.sp) L.sp.classList.remove('press');
    if ((mkDrag && mkDrag.on) || G.g || G.pts.size > 1 || !V.open || V.inking || LOCK || $('dialog[open]')) return;
    tp = null; mkDrag = null;
    if (navigator.vibrate) try { navigator.vibrate(15); } catch (_) {}
    if (L.sp) {
      const id = L.sp.parentElement.dataset.mk, m = marksOf(V.song).find(q => q.id === id); if (!m) return;
      if (!await ask(`'${m.label}' 구간을 삭제할까요?`, '삭제')) return;
      const s = V.song; s.marks = marksOf(s).filter(q => q.id !== id);
      renderMarks(); toast(`'${m.label}' 구간을 삭제했습니다`);
      await saveSong(s);
    } else {
      const b = document.elementsFromPoint(x, y).map(el => el.closest && el.closest('.pg')).find(Boolean) || box;
      if (!b.isConnected) return;
      // [+ 구간 추가]처럼, 음악이 나오는 중이면 지금 음원 시간을 새 구간에 연결한다
      A.placeT = audioReady() && !AU.paused ? Math.round(AU.currentTime * 10) / 10 : null;
      showChrome(true); // 새 이름표가 보이게
      openMarkDlg(null, barAt(b, x, y));
    }
  }, 550);
});
stage.addEventListener('pointermove', e => {
  if (lp && e.pointerId === lp.id && Math.hypot(e.clientX - lp.x, e.clientY - lp.y) > 10) lpStop();
  else if (lp && e.pointerId !== lp.id) lpStop();
});
for (const t of ['pointerup', 'pointercancel']) stage.addEventListener(t, e => { if (lp && e.pointerId === lp.id) lpStop(); });
stage.addEventListener('scroll', lpStop, { passive: true });
stage.addEventListener('contextmenu', e => e.preventDefault());
async function moveMark(id, pos, msg) {
  V.moveId = null;
  const s = V.song; if (!s) return;
  s.marks = marksOf(s).map(m => (m.id === id ? { ...m, page: pos.page, x: pos.x, y: pos.y, h: pos.h || null } : m));
  renderMarks();
  const t = stage.querySelector(`.mk[data-mk="${CSS.escape(id)}"]`);
  if (t) t.classList.add('hit');
  toast(msg || (pos.snap ? '마디선에 맞춰 옮겼습니다' : '탭한 위치로 옮겼습니다'));
  await saveSong(s);
}
function startPlacing() {
  if (V.inking) setInking(false);
  V.placing = true;
  $('#marksPanel').hidden = true;
  stage.classList.add('placing');
  showChrome(false); updateChrome();
  toast(V.moveId ? '새 위치의 마디 시작(마디선 근처)을 탭하세요 (취소: Esc)' : '구간이 시작하는 마디의 마디선 근처를 탭하세요 (취소: Esc)', 4000);
}
function stopPlacing() {
  if (!V.placing) return;
  V.placing = false;
  if (!$('#markDlg').open) A.placeT = null;
  stage.classList.remove('placing');
  $('#toast').classList.remove('on');
  updateChrome();
}

let mkEdit = null;
function openMarkDlg(id, pos) {
  const m = id ? marksOf(V.song).find(x => x.id === id) : null;
  mkEdit = { id: m ? m.id : null, ...(pos || {}) };
  $('#mkTitle').textContent = m ? '구간 고치기' : `${pos.page}쪽에 구간 추가`;
  $('#mkLabel').value = m ? m.label : '';
  $('#mkDel').hidden = $('#mkMove').hidden = !m;
  openDlg($('#markDlg'));
}
/* 같은 이름이 이미 있으면 번호를 붙인다: Verse → Verse 2 */
function numbered(label) {
  const names = new Set(marksOf(V.song).filter(m => m.id !== mkEdit.id).map(m => m.label));
  if (!names.has(label)) return label;
  let n = 2; while (names.has(`${label} ${n}`)) n++;
  return `${label} ${n}`;
}
async function saveMark(label) {
  label = label.trim().slice(0, 40);
  if (!label || !V.song || !mkEdit) return;
  const s = V.song;
  s.marks = marksOf(s).slice();
  let id = mkEdit.id;
  if (id) s.marks = s.marks.map(m => (m.id === id ? { ...m, label } : m));
  else {
    id = uid();
    const m = { id, label, page: mkEdit.page, x: mkEdit.x, y: mkEdit.y };
    if (mkEdit.h) m.h = mkEdit.h;
    if (A.placeT != null && audioReady()) { m.t = A.placeT; A.followMark = id; toast(`'${label}'을(를) 음원 ${fmt1(m.t)}에 연결했습니다`); }
    s.marks.push(m);
  }
  A.placeT = null;
  $('#markDlg').close();
  mkEdit = null;
  renderMarks();
  const t = stage.querySelector(`.mk[data-mk="${CSS.escape(id)}"]`);
  if (t) t.classList.add('hit');
  await saveSong(s);
}
$('#vMarks').addEventListener('click', () => {
  if (V.placing) { V.moveId = null; return stopPlacing(); }
  const p = $('#marksPanel'); p.hidden = !p.hidden;
  if (!p.hidden) { if (V.inking) setInking(false); $('#metro').hidden = $('#audioPanel').hidden = $('#lyPanel').hidden = true; renderAudio(); fadeMore($('#mkList')); }
  showChrome(p.hidden); updateChrome();
});
$('#mkAdd').addEventListener('click', () => {
  // 음악을 들으며 구간이 시작될 때 누르면 그 순간의 음원 시간을 새 구간에 연결한다
  V.moveId = null;
  A.placeT = audioReady() && (!AU.paused || AU.currentTime > 0) ? Math.round(AU.currentTime * 10) / 10 : null;
  startPlacing();
});
$('#mkPlay').addEventListener('click', audioToggle);
$('#mkBack').addEventListener('click', async () => { if (audioReady() || await audioLoad(V.song)) AU.currentTime = Math.max(0, AU.currentTime - 5); });
$('#mkFwd').addEventListener('click', async () => { if (audioReady() || await audioLoad(V.song)) AU.currentTime = Math.min(AU.duration || 1e9, AU.currentTime + 5); });
$('#vChips').addEventListener('click', e => { const c = e.target.closest('[data-mk]'); if (c) jumpToMark(c.dataset.mk); });
$('#mkList').addEventListener('click', e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const id = b.closest('[data-mk]').dataset.mk;
  if (b.dataset.act === 'go') jumpToMark(id); else openMarkDlg(id);
});
$('#mkPresets').addEventListener('click', e => { const b = e.target.closest('[data-label]'); if (b) saveMark(numbered(b.dataset.label)); });
$('#markForm').addEventListener('submit', e => { e.preventDefault(); saveMark($('#mkLabel').value); });
$('#mkCancel').addEventListener('click', () => { $('#markDlg').close(); mkEdit = null; A.placeT = null; });
$('#mkMove').addEventListener('click', () => {
  if (!mkEdit || !mkEdit.id) return;
  V.moveId = mkEdit.id; $('#markDlg').close(); mkEdit = null;
  startPlacing();
});
$('#mkDel').addEventListener('click', async () => {
  const s = V.song; if (!s || !mkEdit || !mkEdit.id) return;
  s.marks = marksOf(s).filter(m => m.id !== mkEdit.id);
  $('#markDlg').close(); mkEdit = null;
  renderMarks();
  await saveSong(s);
});

/* ---------- 연습 음원 ---------- */
const NA = new Audio();
NA.preload = 'auto';
try { NA.preservesPitch = true; NA.webkitPreservesPitch = true; } catch (_) {}

/* 유튜브 플레이어를 <audio>처럼 쓰기 위한 어댑터 (IFrame Player API) */
const ytId = u => {
  u = String(u || '').trim();
  if (/^[\w-]{11}$/.test(u)) return u;
  try {
    const x = new URL(/^https?:/i.test(u) ? u : 'https://' + u);
    const h = x.hostname.replace(/^(www|m|music)\./, '');
    let id = '';
    if (h === 'youtu.be') id = x.pathname.slice(1).split('/')[0];
    else if (h === 'youtube.com' || h === 'youtube-nocookie.com') {
      id = x.searchParams.get('v') || '';
      const m = x.pathname.match(/^\/(?:shorts|embed|live|v)\/([\w-]{11})/);
      if (!id && m) id = m[1];
    }
    return /^[\w-]{11}$/.test(id) ? id : null;
  } catch (_) { return null; }
};
let ytApi = null;
function loadYtApi() {
  if (window.YT && window.YT.Player) return Promise.resolve();
  if (ytApi) return ytApi;
  ytApi = new Promise((res, rej) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { if (prev) try { prev(); } catch (_) {} res(); };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => { ytApi = null; rej(new Error('유튜브에 연결할 수 없습니다. 인터넷 연결을 확인하세요')); };
    document.head.append(s);
    setTimeout(() => { if (!(window.YT && window.YT.Player)) { ytApi = null; rej(new Error('유튜브 플레이어를 불러오지 못했습니다')); } }, 15000);
  });
  return ytApi;
}
class YtAudio extends EventTarget {
  constructor() { super(); this.p = null; this.vid = null; this.st = -1; this.pend = null; this.rate = 1; this.dur = 0; this.title = ''; }
  get paused() { return !(this.st === 1 || this.st === 3); }
  get duration() { const d = this.p && this.p.getDuration ? this.p.getDuration() : 0; if (d) this.dur = d; return this.dur; }
  get currentTime() { if (this.pend != null) return this.pend; return this.p && this.p.getCurrentTime ? this.p.getCurrentTime() || 0 : 0; }
  set currentTime(t) {
    t = Math.max(0, +t || 0);
    if (!this.p || !this.p.seekTo || this.st === -1 || this.st === 5) this.pend = t; // 아직 시작 전: 재생할 때 옮긴다
    else this.p.seekTo(t, true);
    this.dispatchEvent(new Event('timeupdate'));
  }
  get playbackRate() { return this.rate; }
  set playbackRate(r) { this.rate = +r || 1; if (this.p && this.p.setPlaybackRate) this.p.setPlaybackRate(this.rate); }
  set defaultPlaybackRate(_) {}
  play() {
    if (!this.p || !this.p.playVideo) return Promise.reject(new Error('유튜브 플레이어가 아직 준비되지 않았습니다'));
    if (this.pend != null && this.st !== -1 && this.st !== 5) { this.p.seekTo(this.pend, true); this.pend = null; }
    this.p.playVideo(); return Promise.resolve();
  }
  pause() { if (this.p && this.p.pauseVideo && !this.paused) this.p.pauseVideo(); }
  stop() { if (this.p && this.p.stopVideo) try { this.p.stopVideo(); } catch (_) {} this.st = -1; this.pend = null; }
  async load(id) {
    await loadYtApi();
    this.pend = null; this.dur = 0; this.title = '';
    if (this.p && this.vid === id) return;
    this.vid = id;
    if (this.p) { this.st = -1; this.p.cueVideoById(id); return this.ready(); }
    await new Promise((res, rej) => {
      this.p = new YT.Player('ytPlayer', {
        videoId: id,
        playerVars: { playsinline: 1, rel: 0, origin: location.origin },
        events: {
          onReady: () => { this.p.setPlaybackRate(this.rate); res(); },
          onStateChange: e => this.state(e.data),
          onPlaybackRateChange: e => { if (Math.abs(e.data - this.rate) > 0.01) this.dispatchEvent(new CustomEvent('ratefix', { detail: e.data })); },
          onError: e => { this.dispatchEvent(new CustomEvent('yterror', { detail: e.data })); rej(new Error('yt ' + e.data)); }
        }
      });
    });
    this.meta();
  }
  ready() { return new Promise(r => setTimeout(() => { this.meta(); r(); }, 300)); }
  meta() {
    try { const d = this.p.getVideoData(); if (d && d.title) this.title = d.title; } catch (_) {}
    this.dispatchEvent(new Event('loadedmetadata'));
  }
  state(s) {
    const was = this.paused; this.st = s;
    if (s === 1 && this.pend != null) { const t = this.pend; this.pend = null; this.p.seekTo(t, true); }
    if (s === 1 || s === 5) this.meta();
    if (was && !this.paused) this.dispatchEvent(new Event('play'));
    else if (!was && this.paused) this.dispatchEvent(new Event(s === 0 ? 'ended' : 'pause'));
    else if (s === 0) this.dispatchEvent(new Event('ended'));
  }
}
const YTA = new YtAudio();
let AU = NA;
const isYt = a => !!(a && a.kind === 'yt');
const A = { songId: null, url: null, a: null, b: null, loop: false, loopMark: null, raf: 0, loading: false, followMark: null };
let seeking = false;
const fmt = t => { if (!isFinite(t) || t < 0) t = 0; return `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`; };
const fmt1 = t => { const d = Math.max(0, Math.round((+t || 0) * 10)); return `${fmt(Math.floor(d / 10))}.${d % 10}`; };
const audioReady = () => !!(V.song && A.url && A.songId === V.song.id);

function audioReset() {
  AU.pause();
  if (A.url && A.url.startsWith('blob:')) URL.revokeObjectURL(A.url);
  A.url = null;
  NA.removeAttribute('src');
  try { NA.load(); } catch (_) {}
  if (AU === YTA) YTA.stop();
  AU = NA;
  $('#ytWrap').hidden = true;
  Object.assign(A, { songId: null, a: null, b: null, loop: false, loopMark: null, followMark: null, ytEdit: false });
  $('#aCur').textContent = '0:00'; $('#aSeek').value = 0;
  $('#aMini').hidden = true;
}
async function audioLoad(song) {
  if (!song || !song.audio) return false;
  if (audioReady()) return true;
  if (A.loading) return false;
  A.loading = true;
  try {
    if (isYt(song.audio)) {
      audioReset();
      $('#ytWrap').hidden = false; placeYt();
      AU = YTA;
      A.songId = song.id; A.url = 'yt:' + song.audio.id;
      YTA.rate = +$('#aRate').value;
      try { await YTA.load(song.audio.id); }
      catch (e) { if (!/^yt /.test(e.message)) { audioReset(); toast(e.message, 4000); return false; } }
      if (!V.song || V.song.id !== song.id) return false;
      if (YTA.title && song.audio.name !== YTA.title) { song.audio = { ...song.audio, name: YTA.title }; saveSong(song); }
      return true;
    }
    let rec = await DB.get('audio', song.id);
    if ((!rec || rec.v !== song.audio.v) && Sync.isOn() && !song.audio.local) {
      toast('연습 음원을 받는 중…', 60000);
      rec = { v: song.audio.v, blob: await Sync.downloadAudio(song.id) };
      await DB.put('audio', rec, song.id);
      toast('연습 음원을 받았습니다');
    }
    if (!rec) { toast('이 기기에 음원 파일이 없습니다. 밴드에 연결한 뒤 다시 열어보세요', 4000); return false; }
    if (!V.song || V.song.id !== song.id) return false;
    audioReset();
    A.songId = song.id;
    A.url = URL.createObjectURL(rec.blob);
    AU.src = A.url;
    AU.defaultPlaybackRate = AU.playbackRate = +$('#aRate').value;
    return true;
  } catch (e) {
    toast('음원을 불러오지 못했습니다: ' + e.message, 4000);
    return false;
  } finally { A.loading = false; renderAudio(); }
}

function renderAudio() {
  const s = V.song;
  const panelOpen = !$('#audioPanel').hidden;
  $('#vAudio').classList.toggle('on', panelOpen);
  $('#aMini').hidden = AU.paused || panelOpen || !V.open;
  if (!s) return;
  $('#mkAudio').hidden = !s.audio;
  $('#mkPlay').textContent = AU.paused ? '재생' : '일시정지';
  if (!seeking) $('#mkTime').textContent = fmt1(audioReady() ? AU.currentTime : 0);
  $('#mkHelp').textContent = s.audio ? '음악을 들으며 구간이 시작될 때 [+ 구간 추가]를 누르고 악보에서 그 마디를 탭하면, 누른 순간의 음원 시간이 함께 연결됩니다.'
    : '추가를 누른 뒤 구간이 시작하는 마디의 마디선 근처를 탭하세요. 숫자 키 1~9로도 이동할 수 있습니다.';
  const has = !!s.audio;
  $('#aEmpty').hidden = has; $('#aMain').hidden = !has;
  $('#aName').textContent = has ? (isYt(s.audio) ? '유튜브 · ' : '') + s.audio.name + (s.audio.local ? ' · 이 기기에만 있음' : '') : '';
  const compact = has && !!S.cfg.aCompact;
  $('#audioPanel').classList.toggle('compact', compact);
  $('#aCollapse').hidden = !has;
  $('#aCollapse').textContent = compact ? '펼치기' : '접기';
  $('#aCollapse').setAttribute('aria-label', compact ? '음원 카드 펼치기' : '음원 카드 접기');
  $('#aYtForm').hidden = (has && !A.ytEdit) || compact;
  $('#aYtUrl').placeholder = has ? '바꿀 유튜브 링크를 붙여넣으세요' : '유튜브 링크를 붙여넣으세요';
  $('#ytWrap').hidden = !(V.open && audioReady() && AU === YTA);
  placeYt();
  $('#aDur').textContent = fmt(audioReady() ? AU.duration : 0);
  $('#aPlay').textContent = AU.paused ? '재생' : '일시정지';
  $('#aLoop').textContent = A.loop ? '반복 켬' : '반복 끔';
  $('#aLoop').classList.toggle('on', A.loop);
  $('#aSetA').textContent = A.a != null ? `A ${fmt1(A.a)}` : 'A 지점';
  $('#aSetB').textContent = A.b != null ? `B ${fmt1(A.b)}` : 'B 지점';
  const lm = A.loopMark && marksOf(s).find(m => m.id === A.loopMark);
  $('#aLoopInfo').textContent = lm ? `'${lm.label}' 구간 반복 중 (${fmt1(A.a)} ~ ${A.b != null ? fmt1(A.b) : '끝'})`
    : A.loop ? `${fmt1(A.a || 0)} ~ ${A.b != null ? fmt1(A.b) : '끝'} 반복 중`
    : 'A·B 지점을 찍으면 그 사이만 되풀이합니다.';
  const fo = S.cfg.audioFollow !== false;
  $('#aFollow').textContent = fo ? '악보 자동 넘김 켬' : '악보 자동 넘김 끔';
  $('#aFollow').classList.toggle('on', fo);
  const ms = sortedMarks();
  const linked = ms.filter(m => m.t != null).length;
  $('#aFollowInfo').textContent = !ms.length ? '악보에 구간을 표시하고 시간을 연결하면, 재생할 때 악보가 자동으로 넘어갑니다.'
    : !linked ? '아래 구간마다 [지금]으로 시간을 연결하면 재생할 때 악보가 자동으로 넘어갑니다.'
    : LOCK ? '리더를 따라가는 중이라 내 음원으로는 악보를 넘기지 않습니다.'
    : `구간 ${linked}/${ms.length}개 연결됨 · 악보 칩을 누르면 음원도 그 지점으로 갑니다.`;
  $('#aMarks').innerHTML = ms.length
    ? '<p class="ainfo">구간 연결: 노래가 그 구간에 왔을 때 [지금]을 누르세요.</p><div class="amlist">' + ms.map(m => `
      <div class="amark${A.followMark === m.id ? ' now' : ''}" data-mk="${esc(m.id)}">
        <span>${esc(m.label)}<i>${m.t != null ? fmt1(m.t) : '시간 없음'}</i></span>
        <button class="vbtn" data-a="set" aria-label="${esc(m.label)}에 지금 위치 연결">지금</button>
        <button class="vbtn" data-a="go" ${m.t == null ? 'disabled' : ''} aria-label="${esc(m.label)}부터 재생">▶</button>
        <button class="vbtn${A.loopMark === m.id ? ' on' : ''}" data-a="loop" ${m.t == null ? 'disabled' : ''} aria-label="${esc(m.label)} 반복">↻</button>
      </div>`).join('') + '</div>'
    : '<p class="ainfo">악보에 구간(Verse, Chorus…)을 표시해 두면 구간마다 음원 시간을 연결해 "코러스만 반복"을 할 수 있습니다.</p>';
  fadeMore($('#aMarks .amlist'));
}
/* 음원 위치에 맞춰 악보 넘기기: 연결된 시간을 지나면 그 구간으로 이동 */
function audioFollow() {
  if (!audioReady() || !V.open) return;
  const now = AU.currentTime + 0.05;
  let cur = null;
  for (const m of marksOf(V.song)) if (m.t != null && m.t <= now && (!cur || m.t >= cur.t)) cur = m;
  const id = cur ? cur.id : null;
  if (id === A.followMark) return;
  A.followMark = id;
  for (const el of $$('#aMarks .amark')) el.classList.toggle('now', el.dataset.mk === id);
  if (!cur || seeking || S.cfg.audioFollow === false || LOCK || V.inking || V.placing) return;
  jumpToMark(id, false, true);
}
function audioTick() {
  if (A.loop && A.b != null && AU.currentTime >= A.b) AU.currentTime = A.a || 0;
  audioFollow();
  if (!seeking) {
    $('#aCur').textContent = fmt(AU.currentTime);
    $('#mkTime').textContent = fmt1(AU.currentTime);
    if (AU.duration) $('#aSeek').value = Math.round(AU.currentTime / AU.duration * 1000);
  }
  A.raf = AU.paused ? 0 : requestAnimationFrame(audioTick);
}
for (const el of [NA, YTA]) {
  el.addEventListener('play', () => { if (el !== AU) return; if (window.Snd) Snd.playing(true); if (!A.raf) A.raf = requestAnimationFrame(audioTick); renderAudio(); });
  el.addEventListener('pause', () => { if (window.Snd && NA.paused && YTA.paused) Snd.playing(false); if (el === AU) renderAudio(); });
  el.addEventListener('loadedmetadata', () => { if (el !== AU) return; if (el === NA) AU.playbackRate = +$('#aRate').value; renderAudio(); audioTick(); });
  el.addEventListener('timeupdate', () => { if (el === AU && !A.raf) audioTick(); });
  el.addEventListener('ended', () => { if (el !== AU) return; if (A.loop) { AU.currentTime = A.a || 0; AU.play().catch(() => {}); } else renderAudio(); });
}
NA.addEventListener('error', () => { if (A.url && AU === NA) toast('이 음원 형식은 이 기기에서 재생할 수 없습니다. MP3로 바꿔보세요', 4000); });
YTA.addEventListener('yterror', e => {
  const c = e.detail;
  toast(c === 101 || c === 150 ? '이 영상은 올린 사람이 다른 앱에서 재생하지 못하게 막아 두었습니다. 다른 영상을 고르세요'
    : c === 100 ? '영상을 찾을 수 없습니다(삭제되었거나 비공개)' : c === 2 ? '유튜브 링크가 올바르지 않습니다' : '유튜브 영상을 재생할 수 없습니다 (' + c + ')', 5000);
});
YTA.addEventListener('ratefix', e => toast(`유튜브는 이 속도를 지원하지 않아 ${e.detail}배로 재생합니다`, 3500));
function placeYt() {
  const w = $('#ytWrap'); if (w.hidden) return;
  w.classList.toggle('big', !!S.cfg.ytBig);
  const p = $('#audioPanel');
  const pos = S.cfg.ytPos;
  w.classList.toggle('moved', !!pos);
  w.classList.toggle('up', !pos && !p.hidden && innerWidth <= 600);
  if (!pos) { w.style.left = w.style.top = ''; return; }
  const a = ytArea(w);
  // 화면 밖으로 나가지 않게 실제 화면 크기로 한 번 더 제한
  const L = Math.min(Math.round(a.x0 + pos.x * a.mx), innerWidth - w.offsetWidth - 6), T = Math.min(Math.round(a.y0 + pos.y * a.my), innerHeight - w.offsetHeight - 6);
  w.style.left = Math.max(6, L) + 'px'; w.style.top = Math.max(a.y0, T) + 'px';
}
/* 옮길 수 있는 범위: 위 메뉴 아래부터 화면 끝까지 (메뉴 버튼을 가리지 않게) */
function ytArea(w) {
  const host = w.offsetParent || document.body;
  const x0 = 6, y0 = ($('.vtop') ? $('.vtop').offsetHeight : 0) + 6;
  return { host, x0, y0, mx: Math.max(0, host.clientWidth - w.offsetWidth - x0 * 2), my: Math.max(0, host.clientHeight - w.offsetHeight - y0 - 6) };
}
/* 유튜브 창 끌어서 옮기기 (영상 위는 유튜브가 터치를 받으므로 위쪽 손잡이로 옮긴다) */
{
  const w = $('#ytWrap'), g = $('#ytGrip');
  let d = null, lastTap = 0;
  g.addEventListener('pointerdown', e => {
    if (LOCK || e.target.closest('#ytSize')) return;
    e.preventDefault();
    const a = ytArea(w), hr = a.host.getBoundingClientRect(), r = w.getBoundingClientRect();
    d = { id: e.pointerId, dx: e.clientX - r.left, dy: e.clientY - r.top, hr, a, moved: false, sx: e.clientX, sy: e.clientY };
    try { g.setPointerCapture(e.pointerId); } catch (_) {}
  });
  g.addEventListener('pointermove', e => {
    if (!d || e.pointerId !== d.id) return;
    if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 4) return;
    d.moved = true; w.classList.add('dragging', 'moved'); w.classList.remove('up');
    const { x0, y0, mx, my } = d.a;
    const x = Math.min(x0 + mx, Math.max(x0, e.clientX - d.hr.left - d.dx)), y = Math.min(y0 + my, Math.max(y0, e.clientY - d.hr.top - d.dy));
    w.style.left = x + 'px'; w.style.top = y + 'px';
    d.pos = { x: mx ? (x - x0) / mx : 0, y: my ? (y - y0) / my : 0 };
  });
  const end = e => {
    if (!d || e.pointerId !== d.id) return;
    w.classList.remove('dragging');
    if (d.moved && d.pos) { S.cfg.ytPos = d.pos; DB.put('kv', S.cfg, 'cfg'); }
    else if (Date.now() - lastTap < 350) { delete S.cfg.ytPos; DB.put('kv', S.cfg, 'cfg'); placeYt(); toast('유튜브 창을 원래 자리로 돌렸습니다'); }
    else lastTap = Date.now();
    d = null;
  };
  g.addEventListener('pointerup', end); g.addEventListener('pointercancel', end);
  // 크기: 기본은 작게(절반), ⤢ 로 원래 크기와 전환
  const size = () => { w.classList.toggle('big', !!S.cfg.ytBig); $('#ytSize').setAttribute('aria-label', S.cfg.ytBig ? '유튜브 창 작게' : '유튜브 창 크게'); };
  $('#ytSize').addEventListener('click', e => { e.stopPropagation(); S.cfg.ytBig = !S.cfg.ytBig; DB.put('kv', S.cfg, 'cfg'); size(); placeYt(); });
}
addEventListener('resize', debounce(placeYt, 120));

function audioPlay() {
  if (A.loop && A.b != null && (AU.currentTime >= A.b || AU.currentTime < (A.a || 0))) AU.currentTime = A.a || 0;
  if (window.Snd) Snd.playing(true); // iOS: 무음 스위치와 상관없이, 화면이 잠겨도 나오게
  const p = AU.play();
  if (p) p.catch(e => toast(e.name === 'NotAllowedError' ? '재생 버튼을 한 번 더 눌러주세요' : '재생할 수 없습니다: ' + e.message));
}
async function audioToggle() {
  if (audioReady()) return AU.paused ? audioPlay() : AU.pause(); // 탭 직후 바로 재생해야 iPhone에서도 소리가 난다
  if (await audioLoad(V.song)) audioPlay();
}
async function addYoutube(url) {
  const s = V.song; if (!s) return;
  const id = ytId(url);
  if (!id) return toast('유튜브 영상 링크를 붙여넣으세요 (youtube.com/watch?v=… 또는 youtu.be/…)', 4000);
  const old = s.audio;
  audioReset();
  if (old && !isYt(old)) { // 파일 음원을 유튜브로 바꾸면 저장 공간을 비운다
    if (!old.local && Sync.isOn()) { try { await Sync.removeAudio(s.id); } catch (_) {} }
    await DB.del('audio', s.id);
  }
  s.audio = { kind: 'yt', id, name: '유튜브 영상', v: Date.now() };
  A.ytEdit = false; $('#aYtUrl').value = '';
  await saveSong(s);
  renderAudio();
  if (await audioLoad(s)) toast(Sync.isOn() ? '유튜브 영상을 연결하고 멤버와 공유했습니다' : '유튜브 영상을 연결했습니다');
}
$('#aCollapse').addEventListener('click', () => {
  S.cfg.aCompact = !S.cfg.aCompact; DB.put('kv', S.cfg, 'cfg');
  A.ytEdit = false; renderAudio();
});
$('#aYtForm').addEventListener('submit', e => { e.preventDefault(); addYoutube($('#aYtUrl').value); });
$('#aYtShow').addEventListener('click', () => { A.ytEdit = !A.ytEdit; renderAudio(); if (A.ytEdit) focusField($('#aYtUrl')); });
async function addAudio(file) {
  const s = V.song;
  if (!s || !file) return;
  if (!/^audio\//.test(file.type) && !/\.(mp3|m4a|wav|aac|ogg)$/i.test(file.name)) return toast('음원 파일만 추가할 수 있습니다');
  const blob = file.type ? file : new Blob([file], { type: 'audio/mpeg' });
  const v = Date.now();
  await DB.put('audio', { v, blob }, s.id);
  audioReset();
  s.audio = { name: file.name, size: file.size, type: blob.type, v };
  if (Sync.isOn()) {
    if (file.size > 50 * 1024 * 1024) { s.audio.local = true; toast('50MB가 넘어 이 기기에서만 씁니다. 공유하려면 더 작은 MP3로 바꾸세요', 5000); }
    else {
      try { toast('음원을 밴드에 올리는 중…', 60000); await Sync.uploadAudio(s.id, blob); toast('음원을 밴드와 공유했습니다'); }
      catch (e) { s.audio.local = true; toast('음원 공유 실패(이 기기에서만 사용): ' + e.message, 5000); }
    }
  } else s.audio.local = true;
  await saveSong(s);
  await audioLoad(s);
}
for (const id of ['#aFile', '#aFile2']) $(id).addEventListener('change', e => { addAudio(e.target.files[0]); e.target.value = ''; });
$('#vAudio').addEventListener('click', async () => {
  const p = $('#audioPanel'); p.hidden = !p.hidden;
  if (!p.hidden) { if (V.inking) setInking(false); stopPlacing(); $('#metro').hidden = $('#marksPanel').hidden = $('#lyPanel').hidden = true; }
  showChrome(p.hidden); updateChrome(); renderAudio();
  if (!p.hidden && V.song && V.song.audio) audioLoad(V.song);
});
$('#aPlay').addEventListener('click', audioToggle);
$('#aFollow').addEventListener('click', () => {
  S.cfg.audioFollow = S.cfg.audioFollow === false; DB.put('kv', S.cfg, 'cfg');
  if (S.cfg.audioFollow) A.followMark = null; // 켜는 순간 지금 구간으로 맞춘다
  renderAudio(); audioFollow();
  toast(S.cfg.audioFollow ? '재생 위치에 맞춰 악보를 넘깁니다' : '악보 자동 넘김을 껐습니다');
});
$('#aMini').addEventListener('click', () => AU.pause());
$('#aBack').addEventListener('click', () => { if (audioReady()) AU.currentTime = Math.max(0, AU.currentTime - 5); });
$('#aFwd').addEventListener('click', () => { if (audioReady()) AU.currentTime = Math.min(AU.duration || 0, AU.currentTime + 5); });
$('#aRate').addEventListener('change', e => { AU.defaultPlaybackRate = AU.playbackRate = +e.target.value; });
$('#aSeek').addEventListener('input', e => { seeking = true; if (AU.duration) $('#aCur').textContent = fmt(e.target.value / 1000 * AU.duration); });
$('#aSeek').addEventListener('change', e => { if (audioReady() && AU.duration) AU.currentTime = e.target.value / 1000 * AU.duration; seeking = false; });
$('#aSetA').addEventListener('click', () => {
  if (!audioReady()) return toast('먼저 재생을 눌러 음원을 불러오세요');
  A.a = AU.currentTime; A.loopMark = null;
  if (A.b != null && A.b <= A.a) A.b = null;
  renderAudio();
});
$('#aSetB').addEventListener('click', () => {
  if (!audioReady()) return toast('먼저 재생을 눌러 음원을 불러오세요');
  const t = AU.currentTime;
  if (t <= (A.a || 0)) return toast('B 지점은 A 지점보다 뒤여야 합니다');
  if (A.a == null) A.a = 0;
  A.b = t; A.loop = true; A.loopMark = null;
  AU.currentTime = A.a;
  renderAudio();
});
$('#aLoop').addEventListener('click', () => {
  A.loop = !A.loop;
  if (A.loop && A.a == null) A.a = 0;
  if (!A.loop) A.loopMark = null;
  renderAudio();
});
$('#aMarks').addEventListener('click', async e => {
  const b = e.target.closest('[data-a]'); if (!b || !V.song) return;
  const m = marksOf(V.song).find(x => x.id === b.closest('[data-mk]').dataset.mk); if (!m) return;
  if (b.dataset.a === 'set') {
    if (!audioReady()) return toast('먼저 재생을 눌러 음원을 들으면서 연결하세요');
    const t = Math.round(AU.currentTime * 10) / 10;
    V.song.marks = marksOf(V.song).map(x => (x.id === m.id ? { ...x, t } : x));
    A.followMark = m.id; renderAudio(); toast(`'${m.label}'을(를) ${fmt1(t)}에 연결했습니다`);
    await saveSong(V.song);
    return;
  }
  if (!audioReady() && !(await audioLoad(V.song))) return;
  if (b.dataset.a === 'go') { A.loop = false; A.loopMark = null; AU.currentTime = m.t; audioPlay(); }
  if (b.dataset.a === 'loop') {
    if (A.loopMark === m.id) { A.loop = false; A.loopMark = null; renderAudio(); return; }
    const later = marksOf(V.song).filter(x => x.t != null && x.t > m.t).map(x => x.t);
    A.a = m.t; A.b = later.length ? Math.min(...later) : null; A.loop = true; A.loopMark = m.id;
    AU.currentTime = A.a; audioPlay();
  }
  renderAudio();
});
$('#aDel').addEventListener('click', async () => {
  const s = V.song; if (!s || !s.audio) return;
  if (!(await ask(`'${s.audio.name}' ${isYt(s.audio) ? '유튜브 연결을' : '음원을'} 삭제할까요?${!s.audio.local && Sync.isOn() ? ' 밴드 멤버 모두에게서 지워집니다.' : ''}`, '삭제'))) return;
  if (!s.audio.local && !isYt(s.audio) && Sync.isOn()) { try { await Sync.removeAudio(s.id); } catch (e) { toast(e.message); } }
  audioReset();
  await DB.del('audio', s.id);
  s.audio = null;
  for (const m of marksOf(s)) delete m.t;
  await saveSong(s);
  renderAudio();
});

/* ---------- 합주 일정 ---------- */
const DOW = ['일', '월', '화', '수', '목', '금', '토'];
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/* ---------- 한국 공휴일 (관공서의 공휴일에 관한 규정 기준) ----------
   음력 공휴일(설날·부처님오신날·추석)은 한국천문연구원 월력요항의 양력 날짜.
   대체공휴일 규칙: 설·추석 연휴가 일요일 또는 다른 공휴일과 겹치면 연휴 다음 첫 평일,
   어린이날은 토·일·다른 공휴일과 겹치면, 3·1절·노동절·제헌절·광복절·개천절·한글날·부처님오신날·성탄절은 토·일과 겹치면 다음 첫 평일.
   신정·현충일·선거일은 대체공휴일이 없다. */
const LUNAR = { // 설날 당일, 부처님오신날, 추석 당일
  2024: ['02-10', '05-15', '09-17'], 2025: ['01-29', '05-05', '10-06'], 2026: ['02-17', '05-24', '09-25'],
  2027: ['02-07', '05-13', '09-15'], 2028: ['01-26', '05-02', '10-03'], 2029: ['02-13', '05-20', '09-22'],
  2030: ['02-03', '05-09', '09-12'],
};
const EXTRA_HOL = { // 선거일·임시공휴일 (발표된 것만)
  '2024-04-10': '국회의원선거', '2024-10-01': '임시공휴일(국군의 날)', '2025-01-27': '임시공휴일', '2025-06-03': '대통령선거',
  '2026-06-03': '전국동시지방선거', '2028-04-12': '국회의원선거',
};
const HOL_CONFIRMED_TO = 2027; // 이 해까지는 공표된 달력과 맞춰 보았고, 이후는 규정으로 계산한 값
const holCache = new Map();
function holidays(y) {
  if (holCache.has(y)) return holCache.get(y);
  const H = new Map(); // 'YYYY-MM-DD' → [이름]
  const add = (d, n) => { if (!H.has(d)) H.set(d, []); H.get(d).push(n); };
  const day = md => `${y}-${md}`;
  const shift = (d, k) => { const [a, b, c] = d.split('-').map(Number); return ymd(new Date(a, b - 1, c + k)); };
  const wd = d => { const [a, b, c] = d.split('-').map(Number); return new Date(a, b - 1, c).getDay(); };
  const WEEKEND = new Set(), SUNONLY = new Set(), OVERLAP = new Set(); // 대체공휴일 대상 종류
  const fixed = [['01-01', '신정'], ['03-01', '삼일절', 'we'], ['05-05', '어린이날', 'we+'], ['06-06', '현충일'], ['08-15', '광복절', 'we'], ['10-03', '개천절', 'we'], ['10-09', '한글날', 'we'], ['12-25', '성탄절', 'we']];
  if (y >= 2026) fixed.push(['05-01', '노동절', 'we'], ['07-17', '제헌절', 'we']);
  const rule = {};
  for (const [md, n, r] of fixed) { add(day(md), n); if (r) rule[n] = r; }
  const L = LUNAR[y];
  const blocks = [];
  if (L) {
    for (const [md, n] of [[L[0], '설날'], [L[2], '추석']]) {
      const c = day(md), b = [shift(c, -1), c, shift(c, 1)];
      b.forEach((d, i) => add(d, i === 1 ? n : n + ' 연휴'));
      blocks.push({ name: n, days: b });
    }
    add(day(L[1]), '부처님오신날'); rule['부처님오신날'] = 'we';
  }
  for (const [d, n] of Object.entries(EXTRA_HOL)) if (d.startsWith(y + '-')) add(d, n);
  // 대체공휴일 계산
  const need = []; // [기준일, 이름]
  for (const [d, names] of [...H.entries()].sort()) {
    const w = wd(d), we = w === 0 || w === 6;
    const elig = names.filter(n => rule[n]);
    if (we) for (const n of elig) need.push([d, n]);
    else if (names.length > 1 && elig.length) {
      // 평일에 다른 공휴일과 겹쳐도 대체되는 것은 어린이날뿐 (설·추석은 아래에서 따로)
      for (const n of elig.filter(n => rule[n] === 'we+')) need.push([d, n]);
    }
  }
  for (const b of blocks) {
    const hit = b.days.some(d => wd(d) === 0) || b.days.some(d => H.get(d).length > 1);
    if (hit) need.push([b.days[2], b.name]);
  }
  const taken = new Set();
  for (const [d, n] of need.sort((a, b) => a[0] < b[0] ? -1 : 1)) {
    let x = shift(d, 1);
    while (wd(x) === 0 || wd(x) === 6 || H.has(x) || taken.has(x)) x = shift(x, 1);
    taken.add(x);
    add(x, `대체공휴일(${n.replace(' 연휴', '')})`);
  }
  holCache.set(y, H);
  return H;
}
const holOf = d => holidays(+d.slice(0, 4)).get(d) || [];
/* 한국 시간 기준 오늘 */
const kstYmd = (t = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(t);

/* ---------- 일정 종류 ---------- */
const KINDS = [['합주', '#e5383b'], ['공연', '#a970ff'], ['녹음', '#2aa8e0'], ['모임', '#2fbf71'], ['기타', '#9a9ca2']];
const kindOf = e => (KINDS.find(k => k[0] === e.kind) || KINDS[0]);
function evStart(e) {
  const [d, t = '00:00'] = String(e.start).split('T');
  const [y, mo, dd] = d.split('-').map(Number), [h, mi] = t.split(':').map(Number);
  return new Date(y, mo - 1, dd, h || 0, mi || 0);
}
function evEnd(e) {
  const s = evStart(e);
  if (!e.end) return new Date(s.getTime() + 3 * 3600e3);
  const [h, mi] = e.end.split(':').map(Number);
  const d = new Date(s); d.setHours(h || 0, mi || 0, 0, 0);
  if (d <= s) d.setDate(d.getDate() + 1);
  return d;
}
const rsvpsOf = id => S.rsvps.filter(r => r.eventId === id);
const myName = () => (S.cfg.name || '').trim();

function evCard(e, past) {
  const s = evStart(e), now = new Date();
  const days = Math.round((new Date(s.getFullYear(), s.getMonth(), s.getDate()) - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 864e5);
  const dday = past ? '' : days <= 0 ? '<span class="dday today">오늘</span>' : `<span class="dday">D-${days}</span>`;
  const set = e.setId && setById(e.setId);
  const rs = rsvpsOf(e.id);
  const mine = rs.find(r => r.name === myName());
  const names = st => rs.filter(r => r.status === st).map(r => r.name);
  const line = (label, arr) => (arr.length ? `<span><b>${label} ${arr.length}</b> · ${esc(arr.join(', '))}</span>` : '');
  const [kn, kc] = kindOf(e), hol = holOf(ymd(s));
  return `<li class="ev${past ? ' past' : ''}" data-id="${esc(e.id)}" style="--k:${kc}">
    <div class="evdate${s.getDay() === 0 || hol.length ? ' sun' : s.getDay() === 6 ? ' sat' : ''}"><span>${s.getMonth() + 1}월</span><b>${s.getDate()}</b><i>${DOW[s.getDay()]}요일</i></div>
    <div class="evmain">
      <div class="evtitle"><span class="evkind">${esc(kn)}</span>${esc(e.title)} ${dday}</div>
      ${hol.length ? `<div class="evholi">${esc(hol.join(' · '))}</div>` : ''}
      <div class="evmeta">${pad(s.getHours())}:${pad(s.getMinutes())}${e.end ? '–' + esc(e.end) : ''}${e.place ? ' · ' + esc(e.place) : ''}</div>
      ${e.memo ? `<div class="evmemo">${esc(e.memo)}</div>` : ''}
      ${set ? `<div class="evset">셋리스트: <b>${esc(set.name)}</b> <span class="mute">${set.songIds.length}곡</span><button class="btn" data-act="set">▶ 열기</button></div>` : ''}
      ${past ? '' : `<div class="rsvp" role="group" aria-label="내 참석 여부 (고른 버튼을 다시 누르면 해제)">${[['yes', '참석'], ['maybe', '미정'], ['no', '불참']].map(([k, l]) => `<button data-st="${k}" class="${mine && mine.status === k ? 'on' : ''}" aria-pressed="${!!(mine && mine.status === k)}">${l}</button>`).join('')}</div>`}
      <div class="who">${line('참석', names('yes'))}${line('미정', names('maybe'))}${line('불참', names('no'))}${rs.length ? '' : '<span>아직 아무도 답하지 않았습니다</span>'}</div>
      <div class="evact"><button class="btn" data-act="ics">캘린더에 추가</button><button class="btn" data-act="copy">복제</button><button class="btn" data-act="edit">편집</button></div>
    </div>
  </li>`;
}
const CAL = { y: 0, m: 0, sel: '' };
function evView() { return S.cfg.evView === 'list' ? 'list' : 'cal'; }
function renderCal() {
  const today = kstYmd();
  if (!CAL.y) { CAL.y = +today.slice(0, 4); CAL.m = +today.slice(5, 7); CAL.sel = today; }
  const { y, m } = CAL;
  $('#calTitle').textContent = `${y}년 ${m}월`;
  const first = new Date(y, m - 1, 1), start = new Date(y, m - 1, 1 - first.getDay());
  const weeks = Math.ceil((first.getDay() + new Date(y, m, 0).getDate()) / 7);
  const byDay = new Map();
  for (const e of [...S.events].sort((a, b) => evStart(a) - evStart(b))) { const d = e.start.slice(0, 10); if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(e); }
  let h = '';
  for (let i = 0; i < weeks * 7; i++) {
    const dt = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i), d = ymd(dt), w = dt.getDay();
    const hol = holOf(d), evs = byDay.get(d) || [];
    const cls = ['calcell', dt.getMonth() + 1 !== m && 'out', d === today && 'today', d === CAL.sel && 'sel', (w === 0 || hol.length) && 'red', w === 6 && !hol.length && 'blue', d < today && 'gone'].filter(Boolean).join(' ');
    const label = `${dt.getMonth() + 1}월 ${dt.getDate()}일 ${DOW[w]}요일${hol.length ? ', ' + hol.join(', ') : ''}${evs.length ? `, 일정 ${evs.length}개` : ''}`;
    h += `<button class="${cls}" data-d="${d}" role="gridcell" aria-label="${esc(label)}" aria-selected="${d === CAL.sel}">
      <span class="cd">${dt.getDate()}</span>${hol.length ? `<span class="ch">${esc(hol[0].replace('대체공휴일', '대체').replace(' 연휴', '').replace('전국동시지방선거', '지방선거'))}</span>` : ''}
      <span class="cev">${evs.slice(0, 3).map(e => { const [, kc] = kindOf(e); return `<i style="--k:${kc}"><b>${esc(e.start.slice(11, 16))}</b> ${esc(e.title)}</i>`; }).join('')}${evs.length > 3 ? `<i class="more">+${evs.length - 3}</i>` : ''}</span>
      ${evs.length ? `<span class="cdots">${evs.slice(0, 4).map(e => `<em style="--k:${kindOf(e)[1]}"></em>`).join('')}</span>` : ''}
    </button>`;
  }
  $('#calGrid').innerHTML = h;
  const used = new Set(S.events.map(e => kindOf(e)[0]));
  $('#calKinds').innerHTML = KINDS.filter(k => used.has(k[0])).map(([n, c]) => `<span style="--k:${c}"><em></em>${esc(n)}</span>`).join('');
  // 선택한 날
  const sd = CAL.sel, sdt = new Date(+sd.slice(0, 4), +sd.slice(5, 7) - 1, +sd.slice(8, 10)), sh = holOf(sd), se = byDay.get(sd) || [];
  const now = new Date();
  $('#calDay').innerHTML = `<div class="cdhead"><h3>${sdt.getMonth() + 1}월 ${sdt.getDate()}일 <span class="${sdt.getDay() === 0 || sh.length ? 'red' : sdt.getDay() === 6 ? 'blue' : ''}">${DOW[sdt.getDay()]}요일</span>${sd === today ? ' <span class="dday today">오늘</span>' : ''}</h3>
    ${sh.length ? `<span class="cdhol">${esc(sh.join(' · '))}</span>` : ''}<span class="grow"></span><button class="btn primary" data-act="addon" data-d="${sd}">+ 이 날 일정</button></div>
    ${se.length ? `<ul class="evlist">${se.map(e => evCard(e, evEnd(e) < now)).join('')}</ul>` : '<p class="mute cdnone">이 날은 일정이 없습니다.</p>'}`;
  $('#calEst').textContent = y > HOL_CONFIRMED_TO ? `${HOL_CONFIRMED_TO + 1}년부터의 공휴일은 현행 규정으로 계산한 값이라 정부 발표와 다를 수 있습니다.` : '정부가 임시공휴일을 새로 지정하면 앱을 업데이트해야 표시됩니다.';
}
function calGo(dy, dm) {
  if (dm) { const t = new Date(CAL.y, CAL.m - 1 + dm, 1); CAL.y = t.getFullYear(); CAL.m = t.getMonth() + 1; }
  renderCal();
}
function renderEvents() {
  const v = evView();
  for (const b of $$('#evView button')) { b.classList.toggle('on', b.dataset.v === v); b.setAttribute('aria-pressed', b.dataset.v === v); }
  $('#evCal').hidden = v !== 'cal'; $('#evListWrap').hidden = v !== 'list';
  if (v === 'cal') renderCal();
  const now = new Date();
  const sorted = [...S.events].sort((a, b) => evStart(a) - evStart(b));
  const up = sorted.filter(e => evEnd(e) >= now), past = sorted.filter(e => evEnd(e) < now).reverse();
  $('#evList').innerHTML = up.map(e => evCard(e, false)).join('');
  showCount('#evCount', up.length, '개 예정');
  $('#evEmpty').hidden = up.length > 0;
  $('#evEmpty').classList.toggle('hidecal', v === 'cal');
  $('#evPast').hidden = !past.length;
  $('#evPast summary').textContent = `지난 일정 ${past.length}개`;
  $('#evPast ul').innerHTML = past.slice(0, 30).map(e => evCard(e, true)).join('');
  const evMsg = S.evErr || (Sync.evOld ? '일정은 공유됐지만 종류·반복 정보는 서버에 저장되지 않았습니다. 새 supabase.sql을 Supabase SQL Editor에서 다시 실행하세요.' : '');
  $('#evErr').hidden = !evMsg;
  $('#evErr').textContent = evMsg;
  const n = up[0], nb = $('#nextEv');
  nb.hidden = !n;
  if (n) {
    const s = evStart(n), yes = rsvpsOf(n.id).filter(r => r.status === 'yes').length;
    const day = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const left = Math.max(0, Math.round((day(s) - day(now)) / 864e5)), t = esc(n.title);
    const when = `${s.getMonth() + 1}월 ${s.getDate()}일(${DOW[s.getDay()]}) ${pad(s.getHours())}:${pad(s.getMinutes())}`;
    nb.setAttribute('aria-label', `다음 ${n.title}: ${when}${n.place ? ', ' + n.place : ''}${yes ? `, 참석 ${yes}명` : ''}`);
    nb.innerHTML = `<span class="stub"><small>${t}</small>${left < 2 ? `<b class="kr">${left ? '내일' : '오늘'}</b>` : `<b>${left}</b><em>일 남음</em>`}</span>`
      + `<span class="tmain"><span class="tbody"><span class="when">${when.replace(/ (\d\d:\d\d)$/, ' <i>$1</i>')}</span>`
      + `<span class="tags">${n.place ? `<span class="tag">${esc(n.place)}</span>` : ''}${yes ? `<span class="tag ok">참석 ${yes}명</span>` : ''}</span></span></span>`;
  }
  if (SEL.kind === 'events') selDecorate();
}
async function saveEvent(e) {
  e.updated = Date.now();
  await DB.put('events', e);
  if (Sync.isOn()) {
    try { await Sync.pushEvent(e); e.synced = true; e.srv = e.updated; delete e.dirty; await DB.put('events', e); }
    catch (err) { e.dirty = true; await DB.put('events', e); toast('일정 공유 실패(연결되면 다시 올립니다): ' + err.message, 4000); }
  }
}
let evEditing = null;
function evHolHint() {
  const d = $('#evForm').elements.date.value, h = d ? holOf(d) : [];
  $('#evHol').textContent = h.length ? '공휴일: ' + h.join(' · ') : '';
}
function editEvent(id, date, copyOf) {
  const e = id ? S.events.find(x => x.id === id) : null;
  evEditing = e ? e.id : null;
  const f = $('#evForm').elements;
  $('#evDlgTitle').textContent = e ? '일정 고치기' : copyOf ? '일정 복제' : '새 일정';
  $('#evKind').innerHTML = KINDS.map(([n]) => `<option>${n}</option>`).join('');
  $('#evRepeat').hidden = !!e; f.repeat.value = ''; f.count.value = '4';
  $('#evSet').innerHTML = '<option value="">선택 안 함</option>' + [...S.sets].sort((a, b) => (b.updated || 0) - (a.updated || 0)).map(s => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('');
  if (e) {
    const [d, t] = e.start.split('T');
    f.title.value = e.title; f.date.value = d; f.start.value = t; f.end.value = e.end || '';
    f.place.value = e.place || ''; f.setId.value = e.setId || ''; f.memo.value = e.memo || ''; f.kind.value = kindOf(e)[0];
  } else if (copyOf) {
    const [d, t] = copyOf.start.split('T'), n = new Date(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10) + 7);
    f.title.value = copyOf.title; f.date.value = date || ymd(n); f.start.value = t; f.end.value = copyOf.end || '';
    f.place.value = copyOf.place || ''; f.setId.value = copyOf.setId || ''; f.memo.value = copyOf.memo || ''; f.kind.value = kindOf(copyOf)[0];
  } else {
    const last = [...S.events].sort((a, b) => evStart(b) - evStart(a))[0];
    f.title.value = '합주'; f.date.value = ymd(new Date());
    f.start.value = last ? last.start.split('T')[1] : '19:00'; f.end.value = last ? last.end || '' : '22:00';
    f.place.value = last ? last.place || '' : ''; f.setId.value = ''; f.memo.value = ''; f.kind.value = '합주';
    if (date) f.date.value = date;
  }
  evHolHint();
  $('#evDel').hidden = !e;
  openDlg($('#evDlg'));
}
$('#newEvent').addEventListener('click', () => editEvent(null, evView() === 'cal' && CAL.sel >= kstYmd() ? CAL.sel : null));
$('#evForm').elements.date.addEventListener('input', evHolHint);
$('#evView').addEventListener('click', e => { const b = e.target.closest('[data-v]'); if (!b) return; S.cfg.evView = b.dataset.v; DB.put('kv', S.cfg, 'cfg'); renderEvents(); });
$('#calPrev').addEventListener('click', () => calGo(0, -1));
$('#calNext').addEventListener('click', () => calGo(0, 1));
$('#calToday').addEventListener('click', () => { const t = kstYmd(); CAL.y = +t.slice(0, 4); CAL.m = +t.slice(5, 7); CAL.sel = t; renderCal(); });
$('#calGrid').addEventListener('click', e => {
  const c = e.target.closest('[data-d]'); if (!c) return;
  const d = c.dataset.d, again = d === CAL.sel;
  CAL.sel = d;
  if (+d.slice(5, 7) !== CAL.m) { CAL.y = +d.slice(0, 4); CAL.m = +d.slice(5, 7); }
  renderCal();
  // 빈 날을 한 번 더 누르면 그 날로 새 일정
  if (again && !S.events.some(x => x.start.startsWith(d))) editEvent(null, d);
  else if (innerWidth < 700) $('#calDay').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
});
{ // 달력을 옆으로 밀어 달 넘기기
  let sx = null, sy = 0;
  $('#calGrid').addEventListener('touchstart', e => { if (e.touches.length === 1) { sx = e.touches[0].clientX; sy = e.touches[0].clientY; } }, { passive: true });
  $('#calGrid').addEventListener('touchend', e => {
    if (sx == null) return; const t = e.changedTouches[0], dx = t.clientX - sx, dy = t.clientY - sy; sx = null;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) { e.preventDefault(); calGo(0, dx < 0 ? 1 : -1); }
  });
}
$('#evCancel').addEventListener('click', () => $('#evDlg').close());
$('#evForm').addEventListener('submit', async ev => {
  ev.preventDefault();
  const f = ev.target.elements;
  const old = evEditing && S.events.find(x => x.id === evEditing);
  const e = old || { id: uid(), synced: false };
  const data = { title: f.title.value.trim() || '합주', kind: f.kind.value || '합주', start: `${f.date.value}T${f.start.value}`, end: f.end.value, place: f.place.value.trim(), setId: f.setId.value, memo: f.memo.value.trim() };
  Object.assign(e, data);
  const list = [e];
  if (!old && f.repeat.value) {
    // 반복 일정은 각각 따로 고칠 수 있는 일정으로 만들고, 같은 묶음(series)으로 표시한다
    const n = Math.min(12, Math.max(2, +f.count.value || 4)), [y, mo, d] = f.date.value.split('-').map(Number);
    e.series = uid();
    for (let i = 1; i < n; i++) {
      const dt = f.repeat.value === 'm1' ? new Date(y, mo - 1 + i, d) : new Date(y, mo - 1, d + i * (f.repeat.value === 'w2' ? 14 : 7));
      if (f.repeat.value === 'm1' && dt.getDate() !== d) continue; // 31일처럼 없는 날은 건너뜀
      list.push({ ...data, id: uid(), synced: false, series: e.series, start: `${ymd(dt)}T${f.start.value}` });
    }
  }
  if (!old) S.events.push(...list);
  $('#evDlg').close();
  CAL.sel = f.date.value; CAL.y = +CAL.sel.slice(0, 4); CAL.m = +CAL.sel.slice(5, 7);
  renderEvents();
  for (const x of list) await saveEvent(x);
  if (Sync.evOld) renderEvents();
  toast(old ? '일정을 고쳤습니다' : list.length > 1 ? `반복 일정 ${list.length}개를 추가했습니다` : '일정을 추가했습니다');
});
$('#evDel').addEventListener('click', async () => {
  const e = S.events.find(x => x.id === evEditing); if (!e) return;
  $('#evDlg').close();
  if (!(await ask(`${evStart(e).getMonth() + 1}월 ${evStart(e).getDate()}일 '${e.title}' 일정을 삭제할까요?`, '삭제'))) return;
  const rest = e.series ? S.events.filter(x => x !== e && x.series === e.series && x.start > e.start) : [];
  const del = [e];
  if (rest.length && await ask(`같이 만든 반복 일정 중 이후 ${rest.length}개도 함께 삭제할까요?`, `${rest.length}개 더 삭제`)) del.push(...rest);
  for (const x of del) await removeEvent(x);
  renderEvents();
  if (del.length > 1) toast(`일정 ${del.length}개를 삭제했습니다`);
});
async function removeEvent(x) {
  if (x.synced && Sync.isOn()) { try { await Sync.deleteEvent(x.id); } catch (err) { toast(err.message); } }
  S.events = S.events.filter(y => y !== x);
  for (const r of rsvpsOf(x.id)) await DB.del('rsvps', r.eventId + '|' + r.name);
  S.rsvps = S.rsvps.filter(r => r.eventId !== x.id);
  await DB.del('events', x.id);
}
async function setRsvp(e, status) {
  const name = myName();
  if (!name) { toast('밴드 연결 탭에서 내 이름(파트)을 먼저 입력하세요', 3500); showTab('settings'); focusField($('#cfgForm [name=name]')); return; }
  const key = e.id + '|' + name;
  // 이미 고른 버튼을 한 번 더 누르면 해제 (서버에는 빈 값으로 저장 → 어느 쪽에도 세지 않음)
  const cur = S.rsvps.find(x => x.eventId === e.id && x.name === name);
  if (cur && cur.status === status) status = '';
  const r = { eventId: e.id, name, status, updated: Date.now(), pending: true };
  S.rsvps = S.rsvps.filter(x => !(x.eventId === e.id && x.name === name)).concat(r);
  await DB.put('rsvps', r, key);
  renderEvents();
  if (!status) toast('참석 여부 선택을 해제했습니다');
  if (Sync.isOn() && e.synced) {
    try { await Sync.setRsvp(e.id, name, status); r.pending = false; await DB.put('rsvps', r, key); }
    catch (err) { toast('참석 여부 공유 실패: ' + err.message, 4000); }
  }
}
function downloadIcs(e) {
  const s = evStart(e), en = evEnd(e);
  // 일정 시각은 한국 시간이므로 UTC로 바꿔 적는다 (어느 나라 시간대 휴대폰에서도 같은 시각)
  const f = d => new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours() - 9, d.getMinutes())).toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
  const x = v => String(v || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  const set = e.setId && setById(e.setId);
  const desc = [e.memo, set && `셋리스트 ${set.name}: ${set.songIds.map(id => entrySong(id)?.title || entryName(id)).filter(Boolean).join(', ')}`].filter(Boolean).join('\n');
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//band-score//KO', 'CALSCALE:GREGORIAN', 'BEGIN:VEVENT',
    `UID:${e.id}@band-score`, `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`,
    `DTSTART:${f(s)}`, `DTEND:${f(en)}`, `SUMMARY:${x(e.title)}`, e.place && `LOCATION:${x(e.place)}`, desc && `DESCRIPTION:${x(desc)}`,
    'BEGIN:VALARM', 'TRIGGER:-PT2H', 'ACTION:DISPLAY', `DESCRIPTION:${x(e.title)}`, 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].filter(Boolean).join('\r\n');
  const fname = `band-rehearsal-${ymd(s)}.ics`;
  if (IOS) {
    try {
      const file = new File([ics], fname, { type: 'text/calendar' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        navigator.share({ files: [file], title: e.title }).catch(() => {});
        return toast('공유 창에서 "캘린더" 또는 "파일에 저장"을 고르세요', 4000);
      }
    } catch (_) {}
    if (!STANDALONE) { location.href = 'data:text/calendar;charset=utf-8,' + encodeURIComponent(ics); return; }
  }
  const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = fname;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  toast('캘린더 파일을 받았습니다. 파일을 열면 캘린더에 추가됩니다 (2시간 전 알림 포함)', 4000);
}
$('#tab-events').addEventListener('click', e => {
  const add = e.target.closest('[data-act=addon]');
  if (add) return editEvent(null, add.dataset.d);
  const li = e.target.closest('.ev'); if (!li) return;
  const ev = S.events.find(x => x.id === li.dataset.id); if (!ev) return;
  const st = e.target.closest('[data-st]');
  if (st) return setRsvp(ev, st.dataset.st);
  const b = e.target.closest('[data-act]'); if (!b) return;
  if (b.dataset.act === 'edit') editEvent(ev.id);
  else if (b.dataset.act === 'copy') editEvent(null, null, ev);
  else if (b.dataset.act === 'set') playSet(ev.setId);
  else if (b.dataset.act === 'ics') downloadIcs(ev);
});
/* ---------- 선택 (여러 개 골라 한 번에 삭제·셋리스트에 추가) ---------- */
const SEL = { kind: null, ids: new Set(), evPrev: null };
const SEL_ROWS = {
  songs: () => $$('#songList .row[data-id]'),
  sets: () => $$('#setList .row[data-id]'),
  events: () => $$('#evListWrap .ev[data-id]'),
  setsongs: () => $$('#setSongs .row[data-id]'),
};
const SEL_NAME = { songs: '곡', sets: '셋리스트', events: '일정', setsongs: '곡' }, SEL_OBJ = { songs: '곡을', sets: '셋리스트를', events: '일정을', setsongs: '곡을' };
function selStart(kind) {
  if (SEL.kind) selEnd();
  SEL.kind = kind; SEL.ids.clear();
  if (kind === 'events') {
    // 일정은 목록 보기에서 고른다 (지난 일정도 펼쳐서)
    SEL.evPrev = S.cfg.evView; S.cfg.evView = 'list';
    renderEvents(); $('#evPast').open = true;
  }
  if (kind === 'sets' && S.openSetId) { S.openSetId = null; renderSets(); }
  document.body.classList.add('selecting');
  selDecorate();
}
function selEnd() {
  const k = SEL.kind; if (!k) return;
  SEL.kind = null; SEL.ids.clear();
  document.body.classList.remove('selecting');
  $('#selBar').hidden = true;
  for (const b of $$('.selbtn')) { b.classList.remove('on'); b.textContent = '선택'; }
  for (const r of $$('.selrow')) { r.classList.remove('selrow', 'picked'); r.removeAttribute('aria-selected'); }
  if (k === 'events' && SEL.evPrev !== null) { S.cfg.evView = SEL.evPrev; SEL.evPrev = null; renderEvents(); }
}
function selDecorate() {
  const k = SEL.kind;
  if (!k) return;
  const rows = SEL_ROWS[k]();
  const live = new Set(rows.map(r => r.dataset.id));
  for (const id of [...SEL.ids]) if (!live.has(id)) SEL.ids.delete(id); // 다른 멤버가 지운 항목은 빼기
  for (const r of rows) {
    r.classList.add('selrow');
    r.classList.toggle('picked', SEL.ids.has(r.dataset.id));
    r.setAttribute('aria-selected', SEL.ids.has(r.dataset.id));
    if (!r.querySelector(':scope > .selbox')) r.insertAdjacentHTML('afterbegin', '<span class="selbox" aria-hidden="true"></span>');
    if ((k === 'songs' || k === 'sets') && !r.querySelector(':scope > .grip')) r.insertAdjacentHTML('beforeend', '<span class="grip" aria-hidden="true" title="끌어서 폴더로 옮기기"></span>');
  }
  for (const b of $$('.selbtn')) { const on = b.dataset.sel === k; b.classList.toggle('on', on); b.textContent = on ? '완료' : '선택'; }
  const n = SEL.ids.size, all = rows.length > 0 && n === rows.length;
  $('#selBar').hidden = false;
  $('#selCount').textContent = n ? `${SEL_NAME[k]} ${n}개 선택` : `${SEL_OBJ[k]} 눌러 고르세요`;
  $('#selAll').textContent = all ? '선택 해제' : '전체 선택';
  $('#selAll').disabled = !rows.length;
  $('#selToSet').hidden = k !== 'songs';
  $('#selGroup').hidden = k !== 'songs' && k !== 'sets';
  $('#selDel').textContent = k === 'setsongs' ? '셋리스트에서 빼기' : '삭제';
  $('#selHint').hidden = !n || (k !== 'songs' && k !== 'setsongs' && k !== 'sets');
  $('#selHint').textContent = k === 'songs' || k === 'sets' ? '≡ 나 길게 눌러 끌면 폴더에 넣거나 뺄 수 있습니다' : '≡ 나 길게 눌러 끌면 순서가 바뀝니다';
  $('#selToSet').disabled = $('#selDel').disabled = !n;
  $('#selGroup').disabled = n < 1;
}
// 고르는 중에는 줄을 누르면 열리지 않고 골라진다
for (const k of Object.keys(SEL_ROWS)) {
  const box = k === 'songs' ? $('#songList') : k === 'sets' ? $('#setList') : k === 'setsongs' ? $('#setSongs') : $('#tab-events');
  box.addEventListener('click', e => {
    if (SEL.kind !== k) return;
    if (e.target.closest('.grip')) { e.preventDefault(); e.stopImmediatePropagation(); return; } // 손잡이는 끌기 전용
    const r = e.target.closest(k === 'events' ? '#evListWrap .ev[data-id]' : '.row[data-id]'); if (!r) return;
    e.preventDefault(); e.stopImmediatePropagation();
    const id = r.dataset.id;
    if (SEL.ids.has(id)) SEL.ids.delete(id); else SEL.ids.add(id);
    selDecorate();
  }, true);
}
for (const b of $$('.selbtn')) b.addEventListener('click', () => (SEL.kind === b.dataset.sel ? selEnd() : selStart(b.dataset.sel)));
$('#selDone').addEventListener('click', selEnd);
$('#selAll').addEventListener('click', () => {
  const ids = SEL_ROWS[SEL.kind]().map(r => r.dataset.id);
  if (ids.length && ids.every(id => SEL.ids.has(id))) SEL.ids.clear(); else ids.forEach(id => SEL.ids.add(id));
  selDecorate();
});
$('#selDel').addEventListener('click', async () => {
  const k = SEL.kind, ids = [...SEL.ids]; if (!k || !ids.length) return;
  if (k === 'songs') {
    const list = ids.map(songById).filter(Boolean), shared = list.some(s => s.synced) && Sync.isOn();
    if (!(await ask(`선택한 곡 ${list.length}개를 삭제할까요?${shared ? ' 공유된 곡은 밴드 멤버 모두에게서 지워집니다.' : ''}`, `${list.length}곡 삭제`))) return;
    await deleteSongs(list);
    toast(`곡 ${list.length}개를 삭제했습니다`);
  } else if (k === 'sets') {
    const list = ids.map(setById).filter(Boolean);
    if (!(await ask(`선택한 셋리스트 ${list.length}개를 삭제할까요? 곡 파일은 지워지지 않습니다.`, `${list.length}개 삭제`))) return;
    for (const s of list) {
      if (s.synced && Sync.isOn()) { try { await Sync.deleteSet(s.id); } catch (e) { toast(e.message); } }
      S.sets = S.sets.filter(x => x.id !== s.id);
      await DB.del('sets', s.id);
      for (const e of S.events.filter(e => e.setId === s.id)) { e.setId = ''; await saveEvent(e); }
    }
    toast(`셋리스트 ${list.length}개를 삭제했습니다`);
  } else if (k === 'setsongs') {
    const set = setById(S.openSetId); if (!set) return;
    const drop = new Set(ids.map(Number));
    set.songIds = set.songIds.filter((_, i) => !drop.has(i));
    SEL.ids.clear(); renderSets(); await saveSet(set);
    toast(`곡 ${drop.size}개를 셋리스트에서 뺐습니다 (곡 파일은 그대로)`);
    return;
  } else {
    const list = ids.map(id => S.events.find(e => e.id === id)).filter(Boolean);
    if (!(await ask(`선택한 일정 ${list.length}개를 삭제할까요? 멤버들의 참석 여부도 함께 지워집니다.`, `${list.length}개 삭제`))) return;
    for (const e of list) await removeEvent(e);
    toast(`일정 ${list.length}개를 삭제했습니다`);
  }
  SEL.ids.clear();
  renderSongs(); renderSets(); renderEvents();
});
/* 끌어서 옮기기(공통): 손잡이(≡)를 누른 채 끌면 따라오는 표시를 보여 주고, 화면 끝에 가까이 가면 저절로 스크롤한다 */
let dragOn = false, dragEndT = 0;
// 끄는 동안 손가락 움직임으로 화면이 스크롤되지 않게, 끝난 직후의 '누름'으로 곡이 열리지 않게
document.addEventListener('touchmove', e => { if (dragOn && e.cancelable) e.preventDefault(); }, { passive: false });
addEventListener('click', e => { if (e.isTrusted && Date.now() - dragEndT < 400) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
// 길게 누르면(0.45초) 끌기 시작. 그 전에 손가락이 움직이면 그냥 스크롤
function longPress(box, rowSel, start) {
  let t = 0, p0 = null;
  const cancel = () => { clearTimeout(t); t = 0; p0 = null; };
  box.addEventListener('pointerdown', e => {
    if (e.button > 0 || dragOn || e.target.closest('.grip, [data-act=edit], [data-act=up], [data-act=down], [data-act=rm], input')) return;
    const row = e.target.closest(rowSel); if (!row) return;
    p0 = { x: e.clientX, y: e.clientY, id: e.pointerId };
    clearTimeout(t);
    t = setTimeout(() => {
      if (!p0) return;
      const at = p0; cancel();
      if (navigator.vibrate) try { navigator.vibrate(15); } catch (_) {}
      start({ clientX: at.x, clientY: at.y, preventDefault() {}, stopPropagation() {} }, row);
    }, 450);
  });
  box.addEventListener('pointermove', e => { if (p0 && e.pointerId === p0.id && Math.hypot(e.clientX - p0.x, e.clientY - p0.y) > 8) cancel(); });
  for (const ev of ['pointerup', 'pointercancel']) box.addEventListener(ev, cancel);
  box.addEventListener('scroll', cancel, true);
  // 길게 누를 때 뜨는 브라우저 메뉴(뒤로·새로고침·공유 …)를 막는다
  box.addEventListener('contextmenu', e => { if (e.target.closest(rowSel)) e.preventDefault(); });
}
function gripDrag(e, { label, over, drop, end }) {
  e.preventDefault(); e.stopPropagation();
  const g = document.createElement('div'); g.className = 'dragghost'; g.textContent = label; document.body.append(g);
  let x = e.clientX, y = e.clientY, tgt = null, raf = 0;
  dragOn = true; document.body.classList.add('dragging-list');
  const gw = g.offsetWidth; // 이름표 폭은 끄는 동안 그대로
  // translate 속성은 효과 애니메이션(transform)과 겹치지 않고 합쳐진다
  const place = () => { g.style.translate = `${Math.min(x + 14, innerWidth - gw - 6)}px ${y - 46}px`; };
  const tick = () => {
    if (!dragOn) return;
    const tb = $('.tabs').getBoundingClientRect(), lo = tb.top > innerHeight / 2 ? tb.top : innerHeight;
    let v = 0;
    if (y < 120) v = -Math.min(16, (120 - y) / 4); else if (y > lo - 80) v = Math.min(16, (y - (lo - 80)) / 4);
    if (v) { const before = scrollY; scrollBy(0, v); if (scrollY !== before) tgt = over(x, y); }
    raf = requestAnimationFrame(tick);
  };
  const mv = ev => { x = ev.clientX; y = ev.clientY; place(); tgt = over(x, y); };
  const stop = async ok => {
    dragOn = false; dragEndT = Date.now(); cancelAnimationFrame(raf);
    removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', cancel);
    g.remove(); document.body.classList.remove('dragging-list'); end();
    if (ok && tgt) await drop(tgt);
  };
  const up = () => stop(true), cancel = () => stop(false);
  addEventListener('pointermove', mv); addEventListener('pointerup', up); addEventListener('pointercancel', cancel);
  place(); tgt = over(x, y); raf = requestAnimationFrame(tick);
}
const dropMarks = box => { for (const r of box.querySelectorAll('.drop-in, .drop-before, .drop-after, .lifting')) r.classList.remove('drop-in', 'drop-before', 'drop-after', 'lifting'); };

// 곡 목록: 고른 곡을 폴더(곡) 줄에 놓으면 그 폴더로, 폴더 안 파트 사이에 놓으면 그 자리로, 위쪽 칸에 놓으면 폴더에서 뺀다
async function moveToFolder(list, f, at, after) {
  const cur = folderParts(f).filter(s => !list.includes(s));
  let i = cur.length;
  if (at) { const j = cur.findIndex(s => s.id === at); if (j >= 0) i = j + (after ? 1 : 0); }
  const order = [...cur.slice(0, i), ...list, ...cur.slice(i)];
  await refile(list, f, async () => {
    for (const [k, s] of order.entries()) {
      const was = folderOf(s) === f;
      if (!was) { s.folder = f; if (!(s.part || '').trim()) s.part = guessPart(s.title); }
      if (!was || s.ord !== k) { s.ord = k; await saveSong(s); }
    }
  });
  openFolders.add(f);
}
$('#songList').addEventListener('pointerdown', e => {
  const gp = e.target.closest('.grip'); if (!gp || SEL.kind !== 'songs' || e.button > 0) return;
  const row = gp.closest('.row[data-id]'); if (row && SEL.ids.has(row.dataset.id)) songDrag(e, row);
});
longPress($('#songList'), '.row[data-id]', (e, row) => songDrag(e, row));
function songDrag(e, row) {
  // 고른 곡을 끌면 고른 곡 모두, 아니면 누른 곡 하나 (화면에 보이는 순서대로)
  const grp = SEL.kind === 'songs' && SEL.ids.has(row.dataset.id);
  const list = grp ? $$('#songList .row[data-id]').map(r => r.dataset.id).filter(id => SEL.ids.has(id)).map(songById).filter(Boolean) : [songById(row.dataset.id)].filter(Boolean);
  if (grp) for (const id of SEL.ids) { const s = songById(id); if (s && !list.includes(s)) list.push(s); }
  if (!list.length) return;
  const sel = SEL.kind === 'songs';
  const ids = new Set(list.map(s => s.id)), out = $('#dragOut');
  out.hidden = !list.some(folderOf); out.classList.remove('on');
  for (const r of $$('#songList .row[data-id]')) if (ids.has(r.dataset.id)) r.classList.add('lifting');
  gripDrag(e, {
    label: list.length > 1 ? `악보 ${list.length}개 옮기는 중` : `'${songLabel(list[0])}' 옮기는 중`,
    over(x, y) {
      for (const r of $$('#songList .drop-in, #songList .drop-before, #songList .drop-after')) r.classList.remove('drop-in', 'drop-before', 'drop-after');
      out.classList.remove('on');
      const el = document.elementFromPoint(x, y); if (!el) return null;
      if (!out.hidden && el.closest('#dragOut')) { out.classList.add('on'); return { out: true }; }
      const r = el.closest('#songList .row'); if (!r) return null;
      if (r.classList.contains('folder') || r.classList.contains('addpart')) { r.classList.add('drop-in'); return { folder: r.dataset.folder }; }
      const s = songById(r.dataset.id); if (!s || ids.has(s.id)) return null;
      const f = folderOf(s);
      if (f) { const rc = r.getBoundingClientRect(), after = y > rc.top + rc.height / 2; r.classList.add(after ? 'drop-after' : 'drop-before'); return { folder: f, at: s.id, after }; }
      r.classList.add('drop-in'); return { song: s.id };
    },
    end() { dropMarks($('#songList')); out.hidden = true; out.classList.remove('on'); },
    async drop(t) {
      if (t.song) { // 폴더 없는 곡 위: 그 곡과 함께 새 폴더로 묶기
        if (!sel) selStart('songs');
        for (const s of list) SEL.ids.add(s.id);
        SEL.ids.add(t.song); selDecorate(); $('#selGroup').click(); return;
      }
      if (t.out) {
        const gone = list.filter(folderOf);
        await refile(gone, '', async () => { for (const s of gone) { s.folder = ''; delete s.ord; await saveSong(s); } });
        if (sel) selEnd(); renderSongs(); renderSets();
        return toast(`악보 ${gone.length}개를 폴더에서 뺐습니다`);
      }
      const moved = list.filter(s => folderOf(s) !== t.folder).length;
      await moveToFolder(list, t.folder, t.at, t.after);
      if (sel) selEnd(); renderSongs(); renderSets();
      toast(moved ? `'${t.folder}'에 악보 ${moved}개를 옮겼습니다` : `'${t.folder}' 파트 순서를 바꿨습니다`);
    },
  });
}

// 셋리스트 목록: 셋리스트를 폴더에 넣기·빼기
$('#setList').addEventListener('pointerdown', e => {
  const gp = e.target.closest('.grip'); if (!gp || SEL.kind !== 'sets' || e.button > 0) return;
  const row = gp.closest('.row[data-id]'); if (row && SEL.ids.has(row.dataset.id)) setListDrag(e, row);
});
longPress($('#setList'), '.row[data-id]', (e, row) => setListDrag(e, row));
function setListDrag(e, row) {
  const sel = SEL.kind === 'sets', grp = sel && SEL.ids.has(row.dataset.id);
  const list = (grp ? [...SEL.ids] : [row.dataset.id]).map(setById).filter(Boolean); if (!list.length) return;
  const ids = new Set(list.map(x => x.id)), out = $('#dragOut');
  out.hidden = !list.some(setFolderOf); out.classList.remove('on');
  for (const r of $$('#setList .row[data-id]')) if (ids.has(r.dataset.id)) r.classList.add('lifting');
  gripDrag(e, {
    label: list.length > 1 ? `셋리스트 ${list.length}개 옮기는 중` : `'${list[0].name}' 옮기는 중`,
    over(x, y) {
      for (const r of $$('#setList .drop-in')) r.classList.remove('drop-in');
      out.classList.remove('on');
      const el = document.elementFromPoint(x, y); if (!el) return null;
      if (!out.hidden && el.closest('#dragOut')) { out.classList.add('on'); return { out: true }; }
      const r = el.closest('#setList .row'); if (!r) return null;
      if (r.dataset.sfolder) { r.classList.add('drop-in'); return { folder: r.dataset.sfolder }; }
      const t = setById(r.dataset.id); if (!t || ids.has(t.id)) return null;
      r.classList.add('drop-in');
      return setFolderOf(t) ? { folder: setFolderOf(t) } : { set: t.id };
    },
    end() { dropMarks($('#setList')); out.hidden = true; out.classList.remove('on'); },
    async drop(t) {
      if (t.set) { // 폴더 없는 셋리스트 위: 함께 새 폴더로 묶기
        if (!sel) selStart('sets');
        for (const x of list) SEL.ids.add(x.id);
        SEL.ids.add(t.set); selDecorate(); $('#selGroup').click(); return;
      }
      const name = t.out ? '' : t.folder, moving = list.filter(x => setFolderOf(x) !== name);
      for (const x of moving) { x.folder = name; await saveSet(x); }
      if (name) openSetFolders.add(name);
      if (sel) selEnd(); renderSets();
      toast(name ? `'${name}' 폴더에 셋리스트 ${moving.length}개를 넣었습니다` : `셋리스트 ${moving.length}개를 폴더에서 뺐습니다`);
    },
  });
}

// 셋리스트: 손잡이를 끌어 순서 바꾸기(고른 곡이 있으면 고른 곡을 한꺼번에)
$('#setSongs').addEventListener('pointerdown', e => {
  const gp = e.target.closest('.grip'); if (!gp || e.button > 0) return;
  setDrag(e, gp.closest('.row'));
});
longPress($('#setSongs'), '.row[data-i]', (e, row) => setDrag(e, row));
function setDrag(e, row) {
  const set = setById(S.openSetId); if (!set) return;
  const i0 = +row.dataset.i;
  const group = SEL.kind === 'setsongs' && SEL.ids.has(String(i0)) ? [...SEL.ids].map(Number).sort((a, b) => a - b) : [i0];
  const gs = new Set(group);
  for (const r of $$('#setSongs .row[data-i]')) if (gs.has(+r.dataset.i)) r.classList.add('lifting');
  gripDrag(e, {
    label: group.length > 1 ? `${group.length}곡 옮기는 중` : `'${entryName(set.songIds[i0]) || '곡'}' 옮기는 중`,
    over(x, y) {
      for (const r of $$('#setSongs .drop-before, #setSongs .drop-after')) r.classList.remove('drop-before', 'drop-after');
      const rows = $$('#setSongs .row[data-i]').filter(r => !gs.has(+r.dataset.i));
      if (!rows.length) return null;
      let k = rows.length;
      for (let j = 0; j < rows.length; j++) { const rc = rows[j].getBoundingClientRect(); if (y < rc.top + rc.height / 2) { k = j; break; } }
      if (k < rows.length) rows[k].classList.add('drop-before'); else rows[rows.length - 1].classList.add('drop-after');
      return { k };
    },
    end() { dropMarks($('#setSongs')); },
    async drop({ k }) {
      const moving = group.map(i => set.songIds[i]), rest = set.songIds.filter((_, i) => !gs.has(i));
      const next = [...rest.slice(0, k), ...moving, ...rest.slice(k)];
      if (next.join('|') === set.songIds.join('|')) return;
      set.songIds = next;
      if (SEL.kind === 'setsongs') { SEL.ids.clear(); moving.forEach((_, j) => SEL.ids.add(String(k + j))); }
      renderSets(); await saveSet(set);
    },
  });
}

$('#selGroup').addEventListener('click', () => {
  if (SEL.kind === 'sets') {
    const list = [...SEL.ids].map(setById).filter(Boolean); if (!list.length) return;
    $('#grpTitle').textContent = '셋리스트 폴더로 묶기'; $('#grpLbl').textContent = '폴더 이름';
    $('#grpName').value = list.map(setFolderOf).find(Boolean) || '';
    $('#grpName').placeholder = '예: 12월 공연';
    $('#grpList').innerHTML = allSetFolderNames().map(x => `<option value="${esc(x)}">`).join('');
    $('#grpNote').textContent = `셋리스트 ${list.length}개를 한 폴더로 묶습니다. 이미 있는 폴더 이름을 고르면 그 폴더에 들어갑니다.`;
    return openDlg($('#grpDlg'));
  }
  $('#grpTitle').textContent = '한 곡(폴더)으로 묶기'; $('#grpLbl').textContent = '곡(폴더) 이름'; $('#grpName').placeholder = '';
  const list = [...SEL.ids].map(songById).filter(Boolean); if (!list.length) return;
  const have = [...new Set(list.map(folderOf).filter(Boolean))];
  // 기본 이름: 이미 폴더가 있으면 그 이름, 없으면 제목들의 공통 앞부분(없으면 첫 곡 제목)
  let guess = have[0] || '';
  if (!guess) {
    const ts = list.map(s => s.title); let p = ts[0];
    for (const t of ts) while (p && !t.startsWith(p)) p = p.slice(0, -1);
    guess = p.replace(/[\s\-_·(\[]+$/, '').trim();
    if (guess.length < 2) guess = ts[0];
  }
  $('#grpName').value = guess;
  $('#grpList').innerHTML = folderOpts();
  $('#grpNote').textContent = `악보 ${list.length}개를 한 곡(폴더)으로 묶습니다. 파트 이름은 파일 이름에서 짐작해 넣고, 곡 목록의 ⋯ 에서 바꿀 수 있습니다.`;
  openDlg($('#grpDlg'));
});
$('#grpDlg').addEventListener('close', async () => {
  if ($('#grpDlg').returnValue === 'ok' && SEL.kind === 'sets') {
    const name = $('#grpName').value.trim(); if (!name) return toast('폴더 이름을 입력하세요');
    const list = [...SEL.ids].map(setById).filter(Boolean);
    for (const x of list) { x.folder = name; await saveSet(x); }
    openSetFolders.add(name);
    selEnd(); renderSets();
    return toast(`'${name}' 폴더에 셋리스트 ${list.length}개를 묶었습니다`);
  }
  if ($('#grpDlg').returnValue !== 'ok' || SEL.kind !== 'songs') return;
  const name = $('#grpName').value.trim(); if (!name) return toast('곡(폴더) 이름을 입력하세요');
  const list = [...SEL.ids].map(songById).filter(Boolean);
  await refile(list, name, async () => { for (const s of list) { s.folder = name; delete s.ord; if (!(s.part || '').trim()) s.part = guessPart(s.title); await saveSong(s); } });
  openFolders.add(name);
  selEnd(); renderSongs(); renderSets();
  toast(`'${name}'에 악보 ${list.length}개를 묶었습니다`);
});
let toSetIds = null; // 폴더 줄에서 열었을 때 넣을 곡
$('#selToSet').addEventListener('click', () => {
  const n = new Set([...SEL.ids].map(songKey)).size; if (!n) return;
  openToSet(null, `곡 ${n}개를 셋리스트에 추가`);
});
function openToSet(ids, title) {
  if (ids && !ids[0]) return;
  toSetIds = ids;
  const sets = [...S.sets].sort((a, b) => (b.updated || 0) - (a.updated || 0));
  $('#toSetTitle').textContent = title;
  $('#toSetSel').innerHTML = '<option value="">＋ 새 셋리스트 만들기</option>' + sets.map(s => `<option value="${esc(s.id)}">${esc(s.name)} (${s.songIds.length}곡)</option>`).join('');
  $('#toSetSel').value = sets[0] ? sets[0].id : '';
  $('#toSetNote').textContent = ids ? '셋리스트 맨 뒤에 한 곡(폴더)으로 붙습니다. 셋리스트로 열면 멤버마다 자기 파트 악보가 열립니다.' : '곡 목록 순서대로 폴더 단위로 맨 뒤에 붙고, 이미 들어 있는 곡은 건너뜁니다. 폴더 없는 곡은 같은 이름의 폴더로 정리해서 넣습니다.';
  openDlg($('#toSetDlg'));
}
$('#toSetDlg').addEventListener('close', async () => {
  const fromFolder = toSetIds; toSetIds = null;
  if ($('#toSetDlg').returnValue !== 'ok' || (!fromFolder && SEL.kind !== 'songs')) return;
  // 화면에 보이는 순서(제목순)대로. 같은 폴더의 파트는 한 곡으로
  const order = fromFolder || SEL_ROWS.songs().map(r => r.dataset.id).filter(id => SEL.ids.has(id));
  let set = setById($('#toSetSel').value);
  if (!set) {
    const d = new Date();
    set = { id: uid(), name: `${d.getMonth() + 1}월 ${d.getDate()}일 합주`, songIds: [], updated: Date.now(), synced: false };
    S.sets.push(set);
  }
  await folderize(order);
  const keys = new Set(order.map(songKey)).size;
  const add = addToSet(set, order);
  await saveSet(set);
  renderSongs();
  if (!fromFolder) selEnd();
  renderSets();
  toast(add.length ? `'${set.name}'에 ${add.length}곡을 추가했습니다${add.length < keys ? ` (${keys - add.length}곡은 이미 있음)` : ''}` : (fromFolder ? `'${set.name}'에 이미 들어 있는 곡입니다` : '모두 이미 들어 있는 곡입니다'));
});

/* 구간 바로가기 안에서 고르기 */
const MKS = { on: false, ids: new Set() };
function mkSelDecorate() {
  const p = $('#marksPanel');
  p.classList.toggle('mksel-on', MKS.on);
  $('#mkSelBar').hidden = !MKS.on; $('#mkAdd').hidden = MKS.on;
  $('#mkSelBtn').textContent = MKS.on ? '완료' : '선택';
  $('#mkSelBtn').hidden = MKS.on || LOCK || !marksOf(V.song).length;
  if (!MKS.on) return;
  const lis = $$('#mkList li[data-mk]'), live = new Set(lis.map(l => l.dataset.mk));
  for (const id of [...MKS.ids]) if (!live.has(id)) MKS.ids.delete(id);
  for (const l of lis) l.classList.toggle('picked', MKS.ids.has(l.dataset.mk));
  const n = MKS.ids.size;
  $('#mkSelDel').disabled = !n; $('#mkSelDel').textContent = n ? `${n}개 삭제` : '삭제';
  $('#mkSelAll').textContent = lis.length && n === lis.length ? '선택 해제' : '전체 선택';
}
function mkSel(on) { MKS.on = on && !LOCK; MKS.ids.clear(); mkSelDecorate(); }
$('#mkSelBtn').addEventListener('click', () => mkSel(!MKS.on));
$('#mkSelDone').addEventListener('click', () => mkSel(false));
$('#mkList').addEventListener('click', e => {
  if (!MKS.on) return;
  const l = e.target.closest('li[data-mk]'); if (!l) return;
  e.preventDefault(); e.stopImmediatePropagation();
  if (MKS.ids.has(l.dataset.mk)) MKS.ids.delete(l.dataset.mk); else MKS.ids.add(l.dataset.mk);
  mkSelDecorate();
}, true);
$('#mkSelAll').addEventListener('click', () => {
  const ids = $$('#mkList li[data-mk]').map(l => l.dataset.mk);
  if (ids.length && ids.every(id => MKS.ids.has(id))) MKS.ids.clear(); else ids.forEach(id => MKS.ids.add(id));
  mkSelDecorate();
});
$('#mkSelDel').addEventListener('click', async () => {
  const s = V.song, n = MKS.ids.size; if (!s || !n || LOCK) return;
  if (!(await ask(`선택한 구간 ${n}개를 삭제할까요?`, `${n}개 삭제`))) return;
  s.marks = marksOf(s).filter(m => !MKS.ids.has(m.id));
  MKS.ids.clear(); MKS.on = s.marks.length > 0 && MKS.on;
  renderMarks(); toast(`구간 ${n}개를 삭제했습니다`);
  await saveSong(s);
});

async function pullEvents() {
  try {
    for (const r of S.rsvps.filter(r => r.pending)) {
      const e = S.events.find(x => x.id === r.eventId);
      if (!e || !e.synced) continue;
      try { await Sync.setRsvp(r.eventId, r.name, r.status); r.pending = false; } catch (_) {}
    }
    const { events, rsvps } = await Sync.pullEvents();
    const ids = new Set(events.map(r => r.id));
    // 연결이 끊겨 못 올린 일정을 다시 올린다 (그 사이 밴드에서 지운 일정은 되살리지 않는다)
    const pushed = new Set();
    for (const e of S.events.filter(e => e.dirty && !(e.synced && !ids.has(e.id)))) {
      try { await Sync.pushEvent(e); e.synced = true; e.srv = e.updated; delete e.dirty; await DB.put('events', e); pushed.add(e.id); } catch (_) {}
    }
    for (const e of S.events.filter(e => e.synced && !ids.has(e.id) && !pushed.has(e.id))) { S.events = S.events.filter(x => x !== e); await DB.del('events', e.id); }
    for (const r of events) {
      const ru = Date.parse(r.updated_at) || 0;
      const loc = S.events.find(x => x.id === r.id);
      if (loc && (loc.dirty || pushed.has(loc.id))) continue; // 내 변경이 우선
      // 기기마다 시계가 달라도 놓치지 않게 서버 시각이 바뀌었는지로 판단
      if (!loc || (loc.srv != null ? ru !== loc.srv : ru > (loc.updated || 0))) {
        const meta = { id: r.id, srv: ru, title: r.title, kind: r.kind || (loc && loc.kind) || '합주', series: r.series || (loc && loc.series) || '', start: r.starts, end: r.ends || '', place: r.place || '', setId: r.set_id || '', memo: r.memo || '', updated: ru, synced: true };
        if (loc) Object.assign(loc, meta); else S.events.push(meta);
        await DB.put('events', loc || meta);
      } else if (loc.srv == null) { loc.srv = ru; await DB.put('events', loc); }
    }
    const pend = S.rsvps.filter(r => r.pending);
    const fresh = rsvps.map(r => ({ eventId: r.event_id, name: r.name, status: r.status, updated: Date.parse(r.updated_at) || 0 }))
      .filter(f => !pend.some(p => p.eventId === f.eventId && p.name === f.name));
    S.rsvps = fresh.concat(pend);
    await DB.clear('rsvps');
    for (const r of S.rsvps) await DB.put('rsvps', r, r.eventId + '|' + r.name);
    S.evErr = '';
  } catch (e) {
    S.evErr = '일정을 받지 못했습니다: ' + e.message;
  }
}

/* ---------- 가사 ---------- */
const LY_MIN = 12, LY_MAX = 72, LY_DEF = 24;
const lyFs = () => Math.min(LY_MAX, Math.max(LY_MIN, +S.cfg.lyFs || LY_DEF));
function setLyFs(v) {
  S.cfg.lyFs = Math.min(LY_MAX, Math.max(LY_MIN, Math.round(v)));
  DB.put('kv', S.cfg, 'cfg');
  renderLyrics();
}
function renderLyrics() {
  const s = V.song;
  $('#lyPanel').style.setProperty('--ly-fs', lyFs() + 'px');
  $('#lyVal').textContent = lyFs();
  $('#lyDown').disabled = lyFs() <= LY_MIN; $('#lyUp').disabled = lyFs() >= LY_MAX;
  const text = (s && s.lyrics) || '';
  const v = $('#lyView');
  v.classList.toggle('empty', !text.trim());
  // [Verse] 처럼 대괄호로 적은 줄은 구간 제목으로 보여준다
  v.innerHTML = text.trim()
    ? text.split('\n').map(l => /^\s*\[[^\]]{1,40}\]\s*$/.test(l) ? `<span class="lysec">${esc(l.trim().slice(1, -1))}</span>` : esc(l) + '\n').join('')
    : (LOCK ? '아직 가사가 없습니다.' : '아직 가사가 없습니다. [입력]을 눌러 가사를 붙여넣으세요. 밴드에 연결되어 있으면 멤버 모두에게 보입니다.');
  $('#lyEdit').textContent = text.trim() ? '수정' : '입력';
  $('#lyTitle').textContent = s ? s.title + (s.artist ? ' · ' + s.artist : '') : '가사';
}
let lyS = null; // 가사를 고치고 있는 곡 (편집 중에 곡이 바뀌어도 이 곡에 저장)
function lyEditing(on) {
  if (on && (LOCK || !V.song)) return;
  $('#lyForm').hidden = !on; $('#lyView').hidden = on; $('#lyEdit').hidden = on;
  lyS = on ? V.song : null;
  if (on) { $('#lyText').value = V.song.lyrics || ''; focusField($('#lyText')); }
}
/* 고치던 가사를 잃지 않게 저장하고 편집을 닫는다 (곡이 바뀌거나 리더를 따라가게 될 때) */
async function lyFlush() {
  const s = lyS; if (!s || $('#lyForm').hidden) return lyEditing(false);
  const t = $('#lyText').value.replace(/\r\n?/g, '\n').replace(/\s+$/, '').slice(0, 20000);
  lyEditing(false);
  if (t === (s.lyrics || '')) return;
  s.lyrics = t;
  if (V.song === s) renderLyrics();
  toast(`'${s.title}' 가사를 저장했습니다`);
  await saveSong(s);
}
$('#vLyrics').addEventListener('click', () => {
  const p = $('#lyPanel'); p.hidden = !p.hidden;
  if (!p.hidden) { if (V.inking) setInking(false); stopPlacing(); $('#metro').hidden = $('#marksPanel').hidden = $('#audioPanel').hidden = true; renderAudio(); lyEditing(false); renderLyrics(); placeLy(); }
  else lyEditing(false);
  showChrome(p.hidden); updateChrome();
});
$('#lyDown').addEventListener('click', () => setLyFs(lyFs() - 2));
$('#lyUp').addEventListener('click', () => setLyFs(lyFs() + 2));
$('#lyClose').addEventListener('click', () => { lyFlush(); $('#lyPanel').hidden = true; showChrome(true); updateChrome(); });
/* 가사 창 크기: 전체 화면 ↔ 작은 창 (기기마다 기억) */
function placeLy() {
  const p = $('#lyPanel'), small = !!S.cfg.lySmall;
  p.classList.toggle('small', small);
  $('#lySize').textContent = small ? '크게' : '작게';
  $('#lySize').setAttribute('aria-label', small ? '가사 전체 화면' : '가사 창 작게');
  const pos = small && S.cfg.lyPos;
  p.classList.toggle('moved', !!pos);
  if (!pos || p.hidden) { if (!pos) p.style.left = p.style.top = ''; return; }
  const mx = Math.max(0, innerWidth - p.offsetWidth - 12), my = Math.max(0, innerHeight - p.offsetHeight - 12);
  p.style.left = Math.round(6 + pos.x * (mx - 6)) + 'px'; p.style.top = Math.round(6 + pos.y * (my - 6)) + 'px';
}
$('#lySize').addEventListener('click', () => { S.cfg.lySmall = !S.cfg.lySmall; DB.put('kv', S.cfg, 'cfg'); placeLy(); });
addEventListener('resize', debounce(placeLy, 120));
{
  const p = $('#lyPanel'), g = $('#lyTitle');
  let d = null, lastTap = 0;
  g.addEventListener('pointerdown', e => {
    if (!S.cfg.lySmall) return;
    e.preventDefault();
    const r = p.getBoundingClientRect();
    d = { id: e.pointerId, dx: e.clientX - r.left, dy: e.clientY - r.top, sx: e.clientX, sy: e.clientY, moved: false };
    try { g.setPointerCapture(e.pointerId); } catch (_) {}
  });
  g.addEventListener('pointermove', e => {
    if (!d || e.pointerId !== d.id) return;
    if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 4) return;
    d.moved = true; p.classList.add('dragging', 'moved');
    const mx = Math.max(6, innerWidth - p.offsetWidth - 12), my = Math.max(6, innerHeight - p.offsetHeight - 12);
    const x = Math.min(mx, Math.max(6, e.clientX - d.dx)), y = Math.min(my, Math.max(6, e.clientY - d.dy));
    p.style.left = x + 'px'; p.style.top = y + 'px';
    d.pos = { x: mx > 6 ? (x - 6) / (mx - 6) : 0, y: my > 6 ? (y - 6) / (my - 6) : 0 };
  });
  const end = e => {
    if (!d || e.pointerId !== d.id) return;
    p.classList.remove('dragging');
    if (d.moved && d.pos) { S.cfg.lyPos = d.pos; DB.put('kv', S.cfg, 'cfg'); }
    else if (Date.now() - lastTap < 350) { delete S.cfg.lyPos; DB.put('kv', S.cfg, 'cfg'); placeLy(); toast('가사 창을 원래 자리로 돌렸습니다'); }
    else lastTap = Date.now();
    d = null;
  };
  g.addEventListener('pointerup', end); g.addEventListener('pointercancel', end);
}
/* 두 손가락으로 벌리거나 오므려도 글씨 크기가 바뀐다 */
{
  let pz = null;
  const dist = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  for (const el of [$('#lyView'), $('#lyText')]) {
    el.addEventListener('touchstart', e => { if (e.touches.length === 2) { pz = { d: dist(e.touches), fs: lyFs() }; e.preventDefault(); } }, { passive: false });
    el.addEventListener('touchmove', e => {
      if (!pz || e.touches.length !== 2) return;
      e.preventDefault();
      const v = Math.round(pz.fs * dist(e.touches) / pz.d);
      if (v !== lyFs()) { S.cfg.lyFs = Math.min(LY_MAX, Math.max(LY_MIN, v)); renderLyrics(); }
    }, { passive: false });
    el.addEventListener('touchend', e => { if (pz && e.touches.length < 2) { pz = null; DB.put('kv', S.cfg, 'cfg'); } });
  }
}
$('#lyVal').addEventListener('click', () => setLyFs(LY_DEF));
$('#lyEdit').addEventListener('click', () => lyEditing(true));
$('#lyCancel').addEventListener('click', () => lyEditing(false));
$('#lyForm').addEventListener('submit', async e => {
  e.preventDefault();
  const s = lyS || V.song; if (!s || LOCK) return;
  const t = $('#lyText').value.replace(/\r\n?/g, '\n').replace(/\s+$/, '').slice(0, 20000);
  lyEditing(false);
  if (t === (s.lyrics || '')) return;
  s.lyrics = t;
  if (V.song === s) renderLyrics();
  await saveSong(s);
  toast(Sync.isOn() ? '가사를 저장하고 멤버와 공유했습니다' : '가사를 저장했습니다');
});

/* ---------- 메트로놈 ---------- */
const M = { gen: 0, ctx: null, on: false, bpm: 120, beats: 4, beat: 0, next: 0, timer: 0, countIn: false, taps: [] };
function mSetBpm(b) {
  M.bpm = Math.min(240, Math.max(40, Math.round(b) || 120));
  $('#mBpm').textContent = M.bpm; $('#mRange').value = M.bpm;
}
function click(t, down) {
  const o = M.ctx.createOscillator(), g = M.ctx.createGain();
  o.frequency.value = down ? 1760 : 1100;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(down ? 0.9 : 0.5, t + 0.002);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
  o.connect(g).connect(M.ctx.destination);
  o.start(t); o.stop(t + 0.06);
}
function sched() {
  while (M.on && M.next < M.ctx.currentTime + 0.12) {
    const down = M.beat % M.beats === 0;
    click(M.next, down);
    const delay = Math.max(0, (M.next - M.ctx.currentTime) * 1000);
    setTimeout(() => { const d = $('#beatDot'); d.className = down ? 'down' : 'tick'; setTimeout(() => { d.className = ''; }, 110); }, delay);
    M.next += 60 / M.bpm;
    M.beat++;
    if (M.countIn && M.beat >= M.beats) { const g = M.gen; setTimeout(() => { if (g === M.gen) mStop(); }, delay + 60000 / M.bpm); M.on = false; }
  }
}
function mStart(countIn = false) {
  mStop();
  // 소리 장치는 카운트인과 같이 쓰는 하나(audio.js)
  M.ctx = window.Snd && Snd.audio('metro');
  if (!M.ctx) return toast('이 기기에서는 소리를 낼 수 없습니다');
  M.on = true; M.countIn = countIn; M.beat = 0; M.next = M.ctx.currentTime + 0.08;
  M.timer = setInterval(sched, 25); sched();
  $('#beatDot').hidden = false;
  $('#mStart').textContent = '정지';
}
function mStop() {
  if (M.timer && window.Snd) Snd.release('metro');
  M.gen++; M.on = false; clearInterval(M.timer); M.timer = 0;
  $('#beatDot').hidden = true;
  $('#mStart').textContent = '시작';
}
$('#vMetro').addEventListener('click', () => {
  const m = $('#metro'); m.hidden = !m.hidden;
  if (!m.hidden) { if (V.inking) setInking(false); $('#marksPanel').hidden = $('#audioPanel').hidden = $('#lyPanel').hidden = true; renderAudio(); }
  showChrome(m.hidden); updateChrome();
});
$('#mStart').addEventListener('click', () => (M.timer ? mStop() : mStart(false)));
$('#mCount').addEventListener('click', () => mStart(true));
$('#mRange').addEventListener('input', e => { mSetBpm(+e.target.value); saveBpm(); });
for (const b of $$('[data-bpm]')) b.addEventListener('click', () => { mSetBpm(M.bpm + +b.dataset.bpm); saveBpm(); });
$('#mBeats').addEventListener('change', e => { M.beats = +e.target.value; });
$('#mTap').addEventListener('click', () => {
  const now = performance.now();
  M.taps = M.taps.filter(t => now - t < 2500); M.taps.push(now);
  if (M.taps.length >= 2) {
    const iv = M.taps.slice(-5); let sum = 0;
    for (let i = 1; i < iv.length; i++) sum += iv[i] - iv[i - 1];
    mSetBpm(60000 / (sum / (iv.length - 1))); saveBpm();
  }
});
const saveBpm = debounce(async () => {
  if (!$('#mSave').checked || !V.song) return;
  V.song.bpm = String(M.bpm);
  await saveSong(V.song); updateChrome(); renderSongs();
}, 800);

/* ---------- 밴드 연결 ---------- */
function renderSync() {
  const st = Sync.state;
  const pill = $('#syncPill');
  pill.className = 'pill' + (st.status === 'on' ? (st.role === 'lead' ? ' on lead' : ' on') : st.status === 'error' ? ' err' : '');
  pill.querySelector('span').textContent =
    st.status === 'on' ? `${S.cfg.band} · ${st.members.length || 1}명` :
    st.status === 'connecting' ? '연결 중…' : st.status === 'error' ? '연결 오류' : '혼자 쓰는 중';
  const on = st.status === 'on';
  $('#cfgDisconnect').hidden = !on;
  $('#cfgConnect').textContent = on ? '다시 연결' : '연결';
  $('#pullAll').disabled = $('#pushAll').disabled = !on;
  const msg = $('#cfgMsg');
  msg.className = 'msg' + (st.status === 'error' ? ' err' : '');
  msg.textContent = st.status === 'error' ? '연결 실패: ' + st.error : on ? '연결되었습니다.' : st.status === 'connecting' ? '연결 중…' : '';
  $('#members').innerHTML = on && st.members.length
    ? st.members.map(m => `<li class="${m.role === 'lead' ? 'lead' : ''}">${esc(m.name)}${m.role === 'lead' ? ' · 리더' : ''}</li>`).join('')
    : `<li class="mute">${on ? '나 혼자 접속 중' : '연결되지 않음'}</li>`;
  $('#vRole').hidden = !(on || (dropped && S.cfg.auto !== false)); // 다시 연결하는 동안에도 버튼은 그대로
  const lb = $('#vRole [data-role=lead]'), fol = followOn();
  lb.disabled = !on;
  lb.classList.toggle('on', st.role === 'lead'); lb.setAttribute('aria-pressed', st.role === 'lead');
  const fb = $('#vFollow');
  fb.classList.toggle('on', fol); fb.setAttribute('aria-pressed', fol);
  fb.title = fol ? '따라가기 켬 (누르면 끔)' : '따라가기 끔 (누르면 켬)';
  const leader = st.members.find(m => m.role === 'lead');
  $('#vLeader').textContent = on ? (st.role === 'lead' ? '내가 리더 · 따라가기 켠 멤버가 따라옴' : leader ? `리더: ${leader.name}${fol ? '' : ' · 따라가기 끔'}` : '리더 없음') : '';
  setLock(on && st.role === 'follow' && leader ? leader.name : null);
}

/* 리더 잠금: 다른 멤버가 리더면 리더가 풀 때까지 이 기기는 아무 조작도 못 하고 리더 화면만 따라간다.
   리더 기기의 연결이 끊기면(앱 종료, 오프라인) 접속자 목록에서 빠지면서 자동으로 풀린다. */
let LOCK = null, quietUnlock = false;
function setLock(who) {
  const was = LOCK; LOCK = who;
  $('#lockOv').hidden = !who;
  document.body.classList.toggle('locked', !!who);
  stage.classList.toggle('locked', !!who);
  if (!who) {
    if (was && !quietUnlock) {
      toast('리더가 풀려서 다시 자유롭게 쓸 수 있습니다');
    }
    quietUnlock = false;
    return;
  }
  updateZoomUi();
  $('#lockWho').textContent = who;
  if (was) return;
  for (const d of $$('dialog[open]')) d.close();
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  if (V.placing) stopPlacing();
  if (V.inking) setInking(false);
  if (!AU.paused) AU.pause();
  if (M.on || M.timer) mStop();
  if (V.open) { $('#metro').hidden = $('#marksPanel').hidden = $('#audioPanel').hidden = true; lyFlush(); updateChrome(); renderAudio(); }
}
for (const t of ['keydown', 'keyup', 'keypress']) addEventListener(t, e => { if (LOCK) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
for (const t of ['pointerdown', 'pointerup', 'pointermove', 'mousedown', 'mouseup', 'click', 'dblclick', 'touchstart', 'touchmove', 'touchend', 'wheel', 'contextmenu', 'dragstart', 'drop'])
  addEventListener(t, e => {
    if (!LOCK) return;
    const el = e.target && e.target.closest ? e.target : null;
    if (el && V.open && (el.closest('#stage') || el.closest('#lockZoom'))) return; // 확대·이동만 허용
    if (el && (el.closest('#lockOff') || el.closest('#vFollow') || el.closest('#vPart'))) return; // 잠금 중에도 따라가기 끄기·내 파트 고르기는 되게
    if (el && V.open && (el.closest('#vLyrics') || el.closest('#lyPanel'))) return; // 가사 보기·글씨 크기는 잠금 중에도 (입력은 막음)
    if (e.cancelable) e.preventDefault(); e.stopImmediatePropagation();
  }, { capture: true, passive: false });
/* 연결이 저절로 끊기면(서버가 끊음, 네트워크 순간 끊김) 잠시 뒤 다시 연결 */
var dropped = false, reTry = 0, reT = null; // var: renderSync가 먼저 불려도 안전
function reconnectSoon(ms) {
  clearTimeout(reT);
  reT = setTimeout(() => { reT = null; if (S.cfg.auto !== false && navigator.onLine && !Sync.isOn() && Sync.state.status !== 'connecting') connect(); }, ms);
}
Sync.hooks.onStatus = st => {
  if (st.status === 'on') { dropped = true; reTry = 0; clearTimeout(reT); }
  else if ((st.status === 'off' || st.status === 'error') && dropped && S.cfg.auto !== false && reTry < 8) {
    reconnectSoon(Math.min(30000, 1500 * 2 ** reTry++));
  }
  renderSync();
};
addEventListener('online', () => { if (dropped && S.cfg.auto !== false) reconnectSoon(500); });

function fillCfg() { const f = $('#cfgForm'); for (const k of ['name', 'band', 'url', 'key']) f.elements[k].value = S.cfg[k] || ''; }
async function connect() {
  if (CDN) { // Claude 미리보기 페이지: 외부 연결이 막혀 있다
    const m = $('#cfgMsg'); m.className = 'msg err';
    m.textContent = '여기는 Claude 미리보기 페이지라 연결할 수 없습니다. GitHub Pages 주소(https://아이디.github.io/band-score/)에서 앱을 열고 연결하세요.';
    return;
  }
  try {
    const url = Sync.normUrl(S.cfg.url), key = Sync.normKey(S.cfg.key);
    if (url !== S.cfg.url || key !== S.cfg.key) {
      S.cfg.url = url; S.cfg.key = key; fillCfg(); await DB.put('kv', S.cfg, 'cfg');
      toast('입력한 주소/키 형식을 자동으로 바로잡았습니다', 3500);
    }
    await Sync.connect(S.cfg);
    await Sync.setRole(baseRole());
    await pullLibrary(true);
  } catch (e) { console.warn(e); }
}
$('#cfgForm').addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target.elements;
  S.cfg = { ...S.cfg, name: f.name.value.trim(), band: f.band.value.trim(), url: f.url.value.trim(), key: f.key.value.trim(), auto: true };
  await DB.put('kv', S.cfg, 'cfg');
  await connect();
  if (Sync.isOn()) toast('밴드에 연결되었습니다');
});
$('#cfgDisconnect').addEventListener('click', async () => { dropped = false; clearTimeout(reT); S.cfg.auto = false; await Sync.disconnect(); await DB.put('kv', S.cfg, 'cfg'); });
$('#pullAll').addEventListener('click', () => pullLibrary(false));
$('#cfgForm [name=name]').addEventListener('change', e => { S.cfg.name = e.target.value.trim(); DB.put('kv', S.cfg, 'cfg'); renderEvents(); });
$('#pushAll').addEventListener('click', async () => {
  const songs = S.songs.filter(s => !s.synced), sets = S.sets.filter(s => !s.synced), evs = S.events.filter(e => !e.synced);
  const auds = S.songs.filter(s => s.audio && s.audio.local);
  if (!songs.length && !sets.length && !evs.length && !auds.length) return toast('이미 모두 공유되어 있습니다');
  for (const [i, s] of songs.entries()) {
    toast(`올리는 중 ${i + 1}/${songs.length}: ${s.title}`, 60000);
    try { await Sync.pushSong(s, await DB.get('files', s.id)); s.synced = true; await DB.put('songs', s); }
    catch (e) { toast(`${s.title} 올리기 실패: ${e.message}`, 4000); return; }
  }
  for (const s of sets) { try { await Sync.pushSet(s); s.synced = true; s.srv = s.updated; delete s.dirty; await DB.put('sets', s); } catch (_) {} }
  for (const e of evs) { try { await Sync.pushEvent(e); e.synced = true; e.srv = e.updated; delete e.dirty; await DB.put('events', e); } catch (_) {} }
  for (const s of auds) {
    const rec = await DB.get('audio', s.id);
    if (!rec || rec.blob.size > 50 * 1024 * 1024) continue;
    try { await Sync.uploadAudio(s.id, rec.blob); delete s.audio.local; await saveSong(s); } catch (_) {}
  }
  toast(`곡 ${songs.length}개, 셋리스트 ${sets.length}개, 일정 ${evs.length}개, 음원 ${auds.filter(s => !s.audio.local).length}개를 올렸습니다`);
  renderSongs(); renderSets();
});

let pulling = false, pullAgain = false;
async function pullLibrary(quiet) {
  if (!Sync.isOn()) return;
  if (pulling) { pullAgain = true; return; } // 받는 중에 들어온 변경도 놓치지 않게
  pulling = true;
  try {
    const { songs, sets } = await Sync.pullAll();
    const ids = new Set(songs.map(r => r.id));
    // 연결이 끊겨 못 올렸던 내 변경을 다시 올린다 (그 사이 밴드에서 지운 곡은 되살리지 않는다)
    const retry = S.songs.filter(s => s.dirty && s.synced && ids.has(s.id));
    // 서버에 폴더·파트 칸이 없을 때 묶었던 곡: 칸이 생긴 뒤 서버 값이 비어 있고 그 뒤로 서버에서 바뀐 적이 없으면 내 값을 다시 올린다
    const byId = new Map(songs.map(r => [r.id, r]));
    for (const s of S.songs) {
      const r = byId.get(s.id);
      if (!r || s.dirty || retry.includes(s)) continue;
      const lost = ['folder', 'part'].some(k => typeof r[k] === 'string' && !r[k] && s[k]) || ('ord' in r && r.ord == null && typeof s.ord === 'number' && !!folderOf(s));
      if (lost && (Date.parse(r.updated_at) || 0) === s.srv) retry.push(s);
    }
    for (const s of retry) {
      try { await Sync.pushSong(s, null); s.synced = true; s.srv = s.updated; delete s.dirty; await DB.put('songs', s); }
      catch (e) { if (e.partial) { s.srv = s.updated; delete s.dirty; await DB.put('songs', s); } }
    }
    const pushed = new Set(retry.filter(s => !s.dirty).map(s => s.id));
    for (const s of S.songs.filter(s => s.synced && !ids.has(s.id))) {
      if (V.open && V.song && V.song.id === s.id) { if (location.hash === '#play') history.back(); closeViewer(); toast(`'${s.title}'이(가) 밴드에서 삭제되어 닫았습니다`, 4000); }
      await removeLocalSong(s.id);
    }
    const need = [];
    for (const r of songs) {
      const ru = Date.parse(r.updated_at) || 0;
      const loc = songById(r.id);
      // 기기마다 시계가 달라 '내 기기 수정 시각'과 비교하면 멤버 변경을 놓칠 수 있다 → 서버 시각이 바뀌었으면 받는다
      if (loc && (loc.dirty || pushed.has(loc.id))) { /* 아직 못 올렸거나 방금 올린 내 변경은 덮어쓰지 않는다 */ }
      else if (!loc || (loc.srv != null ? ru !== loc.srv : ru > (loc.updated || 0))) {
        const meta = { id: r.id, srv: ru, title: r.title, artist: r.artist || '', key: r.key || '', bpm: r.bpm ? String(r.bpm) : '', memo: r.memo || '', pages: r.pages || 0, marks: Array.isArray(r.marks) ? r.marks : [], audio: r.audio || (loc && loc.audio && loc.audio.local ? loc.audio : null), lyrics: typeof r.lyrics === 'string' ? r.lyrics : (loc && loc.lyrics) || '', folder: typeof r.folder === 'string' ? r.folder : (loc && loc.folder) || '', part: typeof r.part === 'string' ? r.part : (loc && loc.part) || '', ord: typeof r.ord === 'number' ? r.ord : 'ord' in r ? undefined : loc ? loc.ord : undefined, updated: ru, synced: true };
        if (loc) Object.assign(loc, meta); else S.songs.push(meta);
        await DB.put('songs', loc || meta);
      } else if (!loc.synced || loc.srv == null) { loc.synced = true; loc.srv = ru; await DB.put('songs', loc); }
      if (!(await DB.get('files', r.id))) need.push(r);
    }
    for (const [i, r] of need.entries()) {
      toast(`밴드 악보 받는 중 ${i + 1}/${need.length}: ${r.title}`, 60000);
      if (await DB.get('files', r.id)) continue; // 그사이 곡을 열어 이미 받은 파일
      try { await fetchFile(r.id); } catch (e) { console.warn(r.title, e); }
    }
    const setIds = new Set(sets.map(r => r.id)), setPushed = new Set();
    for (const s of S.sets.filter(s => s.dirty && !(s.synced && !setIds.has(s.id)))) {
      try { await Sync.pushSet(s); s.synced = true; s.srv = s.updated; delete s.dirty; await DB.put('sets', s); setPushed.add(s.id); } catch (_) {}
    }
    for (const s of S.sets.filter(s => s.synced && !setIds.has(s.id) && !setPushed.has(s.id))) { S.sets = S.sets.filter(x => x !== s); await DB.del('sets', s.id); }
    for (const r of sets) {
      const ru = Date.parse(r.updated_at) || 0;
      const loc = setById(r.id);
      if (loc && (loc.dirty || setPushed.has(loc.id))) continue;
      if (!loc || (loc.srv != null ? ru !== loc.srv : ru > (loc.updated || 0))) {
        const meta = { id: r.id, srv: ru, name: r.name, songIds: r.song_ids || [], folder: typeof r.folder === 'string' ? r.folder : (loc && loc.folder) || '', updated: ru, synced: true };
        if (loc) Object.assign(loc, meta); else S.sets.push(meta);
        await DB.put('sets', loc || meta);
      } else if (loc.srv == null) { loc.srv = ru; await DB.put('sets', loc); }
    }
    // 빈 폴더(곡·셋리스트): 내가 만든 것은 올리고, 다른 멤버가 만든 것은 받고, 다른 멤버가 지운 것은 지운다
    for (const [key, table, save] of [['folders', 'folders', saveFolders], ['setFolders', 'set_folders', saveSetFolders]]) {
      const fr = await Sync.pullFolders(table);
      if (!fr) continue;
      const fids = new Set(fr.map(r => r.id)), up = new Set();
      for (const f of S[key].filter(f => !f.synced || f.dirty)) {
        try { await Sync.pushFolder(f, table); f.synced = true; delete f.dirty; up.add(f.id); } catch (_) {}
      }
      S[key] = S[key].filter(f => !f.synced || fids.has(f.id) || up.has(f.id));
      for (const r of fr) {
        const loc = S[key].find(f => f.id === r.id);
        if (loc) loc.name = r.name;
        else S[key].push({ id: r.id, name: r.name, updated: Date.parse(r.updated_at) || 0, synced: true });
      }
      await save();
    }
    await normSets(false);
    await folderizeSets();
    await pullEvents();
    if (need.length || !quiet) toast(need.length ? `악보 ${need.length}곡을 받았습니다` : '밴드 악보가 최신 상태입니다');
  } catch (e) {
    toast('받기 실패: ' + e.message, 4000);
  } finally {
    pulling = false;
    renderSongs(); renderSets(); renderEvents();
    if (V.open && V.song) { renderMarks(); renderAudio(); renderLyrics(); }
    if (pullAgain) { pullAgain = false; setTimeout(() => pullLibrary(true), 50); }
    else setTimeout(autoFast, 1500);
  }
}

/* 리더 따라가기 */
const navOut = debounce(() => {
  if (!V.open || !V.song || Sync.state.role !== 'lead' || !Sync.isOn()) return;
  Sync.send('nav', { songId: V.song.id, page: V.page, setId: V.set ? V.set.id : null, idx: V.idx, mark: V.navMark });
  V.navMark = null;
}, 120);
/* 따라가기 켬/끔 (기기마다 기억). 끄면 리더가 있어도 잠기지 않고 리더 화면을 따라가지 않는다 */
let followTapAt = 0;
const helloSoon = debounce(() => { if (followOn() && Sync.state.role === 'follow') Sync.send('hello', {}); }, 500);
function followOn() { return S.cfg.follow !== undefined ? S.cfg.follow !== false : S.cfg.role !== 'free'; }
function baseRole() { return followOn() ? 'follow' : 'free'; }
async function setFollow(on) {
  followTapAt = Date.now();
  S.cfg.follow = !!on; S.cfg.role = undefined; DB.put('kv', S.cfg, 'cfg');
  if (Sync.state.role !== 'lead') {
    if (!on && LOCK) quietUnlock = true;
    await Sync.setRole(baseRole()).catch(() => {});
    if (on) helloSoon(); // 리더가 지금 화면을 다시 보내 준다
  }
  renderSync(); showChrome(false);
  toast(on ? '따라가기를 켰습니다. 리더가 넘기는 대로 화면이 따라갑니다' : '따라가기를 껐습니다. 리더와 상관없이 혼자 봅니다');
}
$('#vRole').addEventListener('click', async e => {
  if (e.target.closest('#vFollow')) return setFollow(!followOn());
  const b = e.target.closest('[data-role=lead]'); if (!b) return;
  if (Sync.state.role === 'lead') { // 다시 누르면 리더 그만두기
    await Sync.setRole(baseRole()).catch(() => {}); renderSync();
    return toast('리더를 그만두었습니다');
  }
  await Sync.setRole('lead'); renderSync();
  Sync.send('lead', {}); navOut(); toast('리더가 되었습니다. 따라가기를 켠 멤버는 내가 넘기는 페이지를 따라옵니다');
});
$('#lockOff').addEventListener('click', () => setFollow(false));
Sync.hooks.onLead = p => {
  if (Sync.state.role === 'lead') { Sync.setRole(baseRole()).then(renderSync, () => {}); toast(`${p.from}님이 리더가 되었습니다`); }
};
Sync.hooks.onHello = () => { if (Sync.state.role === 'lead') navOut(); };
Sync.hooks.onNav = async p => {
  if (Sync.state.role !== 'follow' || !p.songId) return;
  if (!songById(p.songId)) await pullLibrary(true);
  const hasMark = () => p.mark && marksOf(V.song).some(m => m.id === p.mark);
  const mine = myPartOf(p.songId);
  if (V.open && V.song && V.song.id === mine) return hasMark() ? jumpToMark(p.mark, true) : goPage(p.page);
  await openSong(p.songId, { page: p.page, set: p.setId ? setById(p.setId) || null : null, idx: p.idx || 0, remote: true });
  if (V.song && V.song.id === mine && hasMark()) jumpToMark(p.mark, true);
};
Sync.hooks.onLib = debounce(() => pullLibrary(true), 800);
Sync.hooks.onMarks = p => {
  const s = p && songById(p.songId); if (!s || !Array.isArray(p.marks)) return;
  if (mkDrag && mkDrag.on && V.song === s) return; // 내가 끄는 중이면 끝난 뒤 서버에서 맞춘다
  s.marks = p.marks;
  if (typeof p.lyrics === 'string' && lyS !== s) s.lyrics = p.lyrics;
  DB.put('songs', s);
  if (V.open && V.song === s) { renderMarks(); renderAudio(); renderLyrics(); }
};
const pageBox = n => stage.querySelector(`.pg[data-p="${n}"]`);
Sync.hooks.onInkLive = p => {
  if (!V.song || V.song.id !== p.songId || !Array.isArray(p.p)) return;
  live.set(p.sid, { page: p.page, s: { k: p.k, c: p.c, w: p.w, p: p.p }, t: Date.now() });
  const b = pageBox(p.page); if (b) drawInk(b);
};
/* 멤버 필기를 받아 쪽을 바꿀 때 내가 지금 긋는 중인 선은 살린다 */
function setBandPage(page, strokes) {
  strokes = strokes.slice();
  if (inkNow && inkNow.layer === 'band' && inkNow.page === page && !strokes.includes(inkNow.s)) strokes.push(inkNow.s);
  V.ink.band[page] = strokes;
}
Sync.hooks.onInkPage = p => {
  if (!V.song || V.song.id !== p.songId) return;
  if (p.ops && typeof p.ops === 'object') setBandPage(p.page, applyOps(V.ink.band[p.page] || [], p.ops));
  else if (Array.isArray(p.strokes)) setBandPage(p.page, p.strokes);
  else return;
  if (p.sid) live.delete(p.sid);
  DB.put('ink', V.ink.band, V.song.id + '|band');
  const b = pageBox(p.page); if (b) drawInk(b);
};
Sync.hooks.onInk = async p => {
  if (!V.song || V.song.id !== p.songId) return;
  try {
    const rows = await Sync.pullInk(p.songId);
    if (!V.song || V.song.id !== p.songId) return;
    for (const r of rows) setBandPage(r.page, r.strokes || []);
    DB.put('ink', V.ink.band, V.song.id + '|band');
    redrawInk();
  } catch (_) {}
};

/* ---------- 파일 끌어다 놓기 ---------- */
let dragN = 0;
addEventListener('dragenter', e => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { dragN++; $('#dropZone').hidden = false; } });
addEventListener('dragleave', () => { if (--dragN <= 0) { dragN = 0; $('#dropZone').hidden = true; } });
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => {
  e.preventDefault(); dragN = 0; $('#dropZone').hidden = true;
  if (e.dataTransfer.files.length) { showTab('songs'); addFiles(e.dataTransfer.files); }
});

/* ---------- 시작 ---------- */
(async () => {
  if (location.hash === '#play') history.replaceState(null, '', location.pathname + location.search);
  await loadAll();
  // 밴드를 쓰면 받기를 마친 뒤(pullLibrary)에 바꾸고 멤버와 공유한다. 혼자 쓰면 지금
  if (!(S.cfg.url && S.cfg.band)) { await normSets(true); await folderizeSets(); }
  renderSongs(); renderSets(); renderEvents(); fillCfg(); renderSync();
  if (window.Fx) Fx.ready(); // 첫 목록은 효과 없이. 이 뒤로 새로 들어오는 곡부터 효과
  setInkSize(S.cfg.inkSize ?? 1, false);
  // 전체화면을 지원하지 않거나(아이폰) 이미 홈 화면 앱이면 전체화면 버튼은 필요 없다
  { const el = document.documentElement; $('#vFull').hidden = STANDALONE || !(el.requestFullscreen || el.webkitRequestFullscreen); }
  // 악보 화면에서 두 손가락 확대가 앱 화면 전체를 확대하지 않게 (iOS Safari)
  // 앱 화면 자체는 확대되지 않게 (악보 확대는 앱이 따로 처리). iOS Safari는 viewport 설정을 무시하므로 제스처를 막는다
  for (const t of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(t, e => e.preventDefault(), { passive: false });
  // 브라우저가 저장 공간이 부족할 때 악보를 지우지 않도록 요청
  try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (_) {}
  if (DB.isMemory()) toast('이 브라우저는 저장을 허용하지 않아, 닫으면 악보가 사라집니다', 5000);
  if (S.cfg.url && S.cfg.key && S.cfg.band && S.cfg.name && S.cfg.auto !== false && navigator.onLine) connect();
  setTimeout(autoFast, 2500); // 이 기기에 있는 느린 형식 악보를 빠르게 보기용으로 바꾼다(받기가 끝나면 한 번 더)
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    const sw = navigator.serviceWorker, had = !!sw.controller;
    sw.register('sw.js', { updateViaCache: 'none' }).then(reg => {
      // 앱을 다시 화면에 띄울 때마다 새 버전이 있는지 확인 (태블릿은 앱을 끄지 않고 계속 쓰므로)
      let last = Date.now();
      document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - last > 60e3) { last = Date.now(); reg.update().catch(() => {}); } });
    }).catch(() => {});
    // 새 버전이 설치되면: 악보를 보거나 입력 중이 아니면 바로 새로고침, 아니면 알림 막대
    sw.addEventListener('controllerchange', () => {
      if (!had) return;
      const busy = V.open || $('dialog[open]') || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName);
      if (!busy && !document.hidden) location.reload();
      else $('#updBar').hidden = false;
    });
  }
  $('#updBar').addEventListener('click', () => location.reload());
  $('#appVer').textContent = '앱 버전 ' + APP_VERSION;
  // 시작 모션 켜기/끄기 (앱보다 먼저 읽어야 해서 localStorage에 둔다)
  try { $('#introOn').checked = localStorage.getItem('bs-intro') !== 'off'; } catch (_) {}
  $('#introOn').addEventListener('change', e => { try { localStorage.setItem('bs-intro', e.target.checked ? 'on' : 'off'); } catch (_) {} toast(e.target.checked ? '다음에 앱을 열 때 시작 모션이 나옵니다' : '시작 모션을 껐습니다'); });
  $('#fxOn').checked = !window.Fx || Fx.pref();
  $('#fxOn').addEventListener('change', e => { if (window.Fx) Fx.set(e.target.checked); toast(e.target.checked ? (Fx.on() ? '재미 효과를 켰습니다' : '이 기기의 \'동작 줄이기\' 설정 때문에 효과가 나오지 않습니다') : '재미 효과를 껐습니다'); });
  $('#fxSnd').checked = !window.Fx || Fx.sound();
  $('#fxSnd').addEventListener('change', e => { if (window.Fx) Fx.setSound(e.target.checked); toast(e.target.checked ? '카운트인 때 스틱 소리를 냅니다' : '카운트인을 소리 없이 합니다'); });
  // 들어 보기: 카운트인을 한 번 보여 준다(재미 효과가 꺼져 있으면 안내만)
  $('#fxSndTry').addEventListener('click', () => { if (!window.Fx) return; if (!Fx.on()) return toast('재미 효과가 꺼져 있어 카운트인이 나오지 않습니다'); Fx.countIn(120, () => toast('이렇게 셋리스트가 시작됩니다')); });
  $('#introPlay').addEventListener('click', () => { try { sessionStorage.removeItem('bs-intro-seen'); localStorage.setItem('bs-intro', 'on'); } catch (_) {} location.reload(); });
})();
}
