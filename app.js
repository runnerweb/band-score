{
'use strict';
/* ---------- 공통 ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2, 10));
const clone = v => JSON.parse(JSON.stringify(v ?? null));
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

const CDN = window.BS_CDN; // 미리보기(demo-index.html)에서만 CDN 사용
const PDF_OK = typeof window.pdfjsLib !== 'undefined';
if (PDF_OK) pdfjsLib.GlobalWorkerOptions.workerSrc = CDN ? CDN + 'pdf.worker.min.js' : 'vendor/pdf.worker.min.js';
else if (window.bsShowError) window.bsShowError('PDF 엔진(vendor/pdf.min.js)을 불러오지 못했습니다. GitHub 저장소에 vendor 폴더가 올라갔는지 확인하세요.\n기기 정보: ' + navigator.userAgent);
const needPdf = () => { if (!PDF_OK) throw new Error('PDF 엔진이 없어 악보를 열 수 없습니다'); };
const PDF_OPTS = CDN ? {} : { cMapUrl: 'vendor/cmaps/', cMapPacked: true, standardFontDataUrl: 'vendor/standard_fonts/' };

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
  d.showModal();
  return new Promise(res => d.addEventListener('close', () => res(d.returnValue === 'yes'), { once: true }));
}

/* ---------- 상태 ---------- */
const S = { songs: [], sets: [], cfg: {}, openSetId: null };
const songById = id => S.songs.find(s => s.id === id);
const setById = id => S.sets.find(s => s.id === id);

async function loadAll() {
  S.songs = await DB.all('songs');
  S.sets = await DB.all('sets');
  S.cfg = (await DB.get('kv', 'cfg')) || {};
  V.mode = (await DB.get('kv', 'mode')) || (Math.min(screen.width, screen.height) < 600 ? 'width' : 'page');
}

/* ---------- 탭 ---------- */
function showTab(name) {
  for (const b of $$('.tabs button')) b.classList.toggle('on', b.dataset.tab === name);
  for (const v of $$('.view')) v.hidden = v.id !== 'tab-' + name;
  if (name === 'sets') renderSets();
}
for (const b of $$('[data-tab]')) b.addEventListener('click', () => showTab(b.dataset.tab));

/* ---------- 곡 목록 ---------- */
function renderSongs() {
  const q = $('#q').value.trim().toLowerCase();
  const list = S.songs
    .filter(s => !q || `${s.title} ${s.artist || ''}`.toLowerCase().includes(q))
    .sort((a, b) => a.title.localeCompare(b.title, 'ko'));
  $('#songList').innerHTML = list.map(s => `
    <li class="row" data-id="${esc(s.id)}">
      <button class="open" data-act="open"><span class="t">${esc(s.title)}</span>${s.artist ? `<span class="sub">${esc(s.artist)}</span>` : ''}</button>
      <span class="meta">${s.key ? `<b class="key">${esc(s.key)}</b>` : ''}${s.bpm ? `<span>${esc(s.bpm)} BPM</span>` : ''}<span>${esc(s.pages || '?')}쪽</span>${s.synced ? '<span class="cloud">공유</span>' : ''}</span>
      <button class="icon" data-act="edit" aria-label="${esc(s.title)} 정보 편집">⋯</button>
    </li>`).join('');
  $('#songsEmpty').hidden = S.songs.length > 0;
  if (S.songs.length && !list.length) $('#songList').innerHTML = '<li class="row"><span class="open mute">검색 결과가 없습니다</span></li>';
}
$('#q').addEventListener('input', renderSongs);
$('#songList').addEventListener('click', e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const id = b.closest('.row').dataset.id;
  if (b.dataset.act === 'open') openSong(id);
  else editSong(id);
});

async function addFiles(files) {
  const pdfs = [...files].filter(f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
  if (!pdfs.length) return toast('PDF 파일만 추가할 수 있습니다');
  if (!PDF_OK) return toast('PDF 엔진을 불러오지 못해 추가할 수 없습니다', 4000);
  let last = null;
  for (const [i, f] of pdfs.entries()) {
    if (pdfs.length > 1) toast(`추가하는 중 ${i + 1}/${pdfs.length}`);
    try {
      const buf = await f.arrayBuffer();
      const doc = await pdfjsLib.getDocument({ data: new Uint8Array(buf.slice(0)), ...PDF_OPTS }).promise;
      const song = { id: uid(), title: f.name.replace(/\.pdf$/i, '').replace(/[_]+/g, ' ').trim() || '제목 없음', artist: '', key: '', bpm: '', memo: '', pages: doc.numPages, updated: Date.now(), synced: false };
      doc.destroy();
      const blob = new Blob([buf], { type: 'application/pdf' });
      await DB.put('files', blob, song.id);
      S.songs.push(song);
      await saveSong(song, blob);
      last = song;
    } catch (err) {
      console.error(err);
      toast(`${f.name}: PDF를 열 수 없습니다`);
    }
  }
  renderSongs();
  if (pdfs.length === 1 && last) editSong(last.id, true);
  else if (last) toast(`${pdfs.length}곡을 추가했습니다`);
}
$('#fileIn').addEventListener('change', e => { addFiles(e.target.files); e.target.value = ''; });

async function saveSong(song, blob) {
  song.updated = Date.now();
  await DB.put('songs', song);
  if (Sync.isOn()) {
    try { await Sync.pushSong(song, blob || (song.synced ? null : await DB.get('files', song.id))); song.synced = true; await DB.put('songs', song); }
    catch (e) { toast('밴드에 올리지 못했습니다: ' + e.message, 4000); }
  }
}

let editingId = null;
function editSong(id, isNew = false) {
  const s = songById(id); if (!s) return;
  editingId = id;
  const f = $('#songForm');
  for (const k of ['title', 'artist', 'key', 'bpm', 'memo']) f.elements[k].value = s[k] || '';
  $('#songDel').hidden = isNew;
  $('#songDlg').showModal();
}
$('#songCancel').addEventListener('click', () => $('#songDlg').close());
$('#songForm').addEventListener('submit', async e => {
  e.preventDefault();
  const s = songById(editingId); if (!s) return;
  const f = e.target.elements;
  s.title = f.title.value.trim() || s.title;
  s.artist = f.artist.value.trim(); s.key = f.key.value.trim();
  s.bpm = f.bpm.value ? String(Math.round(+f.bpm.value)) : ''; s.memo = f.memo.value.trim();
  $('#songDlg').close();
  await saveSong(s);
  renderSongs();
  if (V.song && V.song.id === s.id) updateChrome();
});
$('#songDel').addEventListener('click', async () => {
  const s = songById(editingId); if (!s) return;
  $('#songDlg').close();
  if (!(await ask(`'${s.title}'을(를) 삭제할까요?${s.synced && Sync.isOn() ? ' 밴드 멤버 모두에게서 지워집니다.' : ''}`, '삭제'))) return;
  if (s.synced && Sync.isOn()) { try { await Sync.deleteSong(s.id); } catch (e) { toast('밴드에서 지우지 못했습니다: ' + e.message); } }
  await removeLocalSong(s.id);
  for (const set of S.sets) if (set.songIds.includes(s.id)) { set.songIds = set.songIds.filter(x => x !== s.id); await saveSet(set); }
  renderSongs(); renderSets();
});
async function removeLocalSong(id) {
  S.songs = S.songs.filter(s => s.id !== id);
  dropDoc(id);
  await Promise.all([DB.del('songs', id), DB.del('files', id), DB.del('ink', id + '|band'), DB.del('ink', id + '|me')]);
}

/* ---------- 셋리스트 ---------- */
async function saveSet(set) {
  set.updated = Date.now();
  await DB.put('sets', set);
  if (Sync.isOn()) {
    try { await Sync.pushSet(set); set.synced = true; await DB.put('sets', set); }
    catch (e) { toast('셋리스트 공유 실패: ' + e.message); }
  }
}
function renderSets() {
  const open = S.openSetId && setById(S.openSetId);
  $('#setIndex').hidden = !!open;
  $('#setDetail').hidden = !open;
  if (!open) {
    const sorted = [...S.sets].sort((a, b) => (b.updated || 0) - (a.updated || 0));
    $('#setList').innerHTML = sorted.map(s => `
      <li class="row" data-id="${esc(s.id)}">
        <button class="open" data-act="open"><span class="t">${esc(s.name)}</span><span class="sub">${s.songIds.length}곡 · ${esc(s.songIds.map(id => songById(id)?.title).filter(Boolean).slice(0, 3).join(', '))}${s.songIds.length > 3 ? ' …' : ''}</span></button>
        <button class="icon" data-act="play" aria-label="${esc(s.name)} 시작">▶</button>
      </li>`).join('');
    $('#setsEmpty').hidden = S.sets.length > 0;
    return;
  }
  if (document.activeElement !== $('#setName')) $('#setName').value = open.name;
  $('#setSongs').innerHTML = open.songIds.map((id, i) => {
    const s = songById(id);
    return `<li class="row" data-i="${i}">
      <button class="open" data-act="play"><span class="t">${esc(s ? s.title : '(이 기기에 없는 곡)')}</span><span class="sub">${esc([s?.key && '키 ' + s.key, s?.bpm && s.bpm + ' BPM'].filter(Boolean).join(' · '))}</span></button>
      <button class="icon" data-act="up" aria-label="위로" ${i === 0 ? 'disabled' : ''}>↑</button>
      <button class="icon" data-act="down" aria-label="아래로" ${i === open.songIds.length - 1 ? 'disabled' : ''}>↓</button>
      <button class="icon" data-act="rm" aria-label="빼기">✕</button>
    </li>`;
  }).join('');
  $('#setSongsEmpty').hidden = open.songIds.length > 0;
}
$('#newSet').addEventListener('click', async () => {
  const d = new Date();
  const set = { id: uid(), name: `${d.getMonth() + 1}월 ${d.getDate()}일 합주`, songIds: [], updated: Date.now(), synced: false };
  S.sets.push(set);
  S.openSetId = set.id;
  await saveSet(set);
  renderSets();
  pickSongs();
});
$('#setList').addEventListener('click', e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const id = b.closest('.row').dataset.id;
  if (b.dataset.act === 'play') playSet(id, 0);
  else { S.openSetId = id; renderSets(); }
});
$('#setBack').addEventListener('click', () => { S.openSetId = null; renderSets(); });
$('#setName').addEventListener('change', async e => { const s = setById(S.openSetId); if (!s) return; s.name = e.target.value.trim() || s.name; await saveSet(s); });
$('#setPlay').addEventListener('click', () => playSet(S.openSetId, 0));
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

function renderPick() {
  const q = $('#pickQ').value.trim().toLowerCase();
  const checked = new Set($$('#pickList input:checked').map(i => i.value));
  $('#pickList').innerHTML = S.songs
    .filter(s => !q || `${s.title} ${s.artist}`.toLowerCase().includes(q))
    .sort((a, b) => a.title.localeCompare(b.title, 'ko'))
    .map(s => `<li><label><input type="checkbox" value="${esc(s.id)}" ${checked.has(s.id) ? 'checked' : ''}><span>${esc(s.title)}${s.artist ? ` <span class="mute">· ${esc(s.artist)}</span>` : ''}</span></label></li>`).join('')
    || '<li class="mute" style="padding:12px 4px">먼저 곡 탭에서 PDF를 추가하세요.</li>';
}
function pickSongs() {
  $('#pickQ').value = '';
  $('#pickList').innerHTML = '';
  renderPick();
  $('#pickDlg').showModal();
}
$('#pickQ').addEventListener('input', renderPick);
$('#pickDlg').addEventListener('close', async () => {
  if ($('#pickDlg').returnValue !== 'ok') return;
  const s = setById(S.openSetId); if (!s) return;
  const ids = $$('#pickList input:checked').map(i => i.value);
  s.songIds.push(...ids);
  renderSets(); await saveSet(s);
  if (ids.length) toast(`${ids.length}곡을 추가했습니다`);
});
function playSet(id, idx) {
  const set = setById(id);
  if (!set || !set.songIds.length) return toast('셋리스트에 곡이 없습니다');
  openSong(set.songIds[idx], { set, idx });
}

/* ---------- 뷰어 ---------- */
const V = {
  open: false, song: null, doc: null, page: 1, set: null, idx: 0, mode: 'page', spread: 1, token: 0,
  inking: false, tool: 'pen', color: '#e0313f', layer: 'band', ink: { band: {}, me: {} }, undo: [], penSeen: false, placing: false, navMark: null,
};
const stage = $('#stage');
const docs = new Map();

function dropDoc(id) { const d = docs.get(id); if (d) { docs.delete(id); d.then(x => x.destroy()).catch(() => {}); } }
function loadDoc(id) {
  if (docs.has(id)) return docs.get(id);
  const p = (async () => {
    needPdf();
    let blob = await DB.get('files', id);
    if (!blob && Sync.isOn()) { toast('악보를 받는 중…'); blob = await Sync.download(id); await DB.put('files', blob, id); }
    if (!blob) throw new Error('이 기기에 악보 파일이 없습니다. 밴드에 연결한 뒤 다시 열어보세요.');
    const buf = await blob.arrayBuffer();
    return pdfjsLib.getDocument({ data: new Uint8Array(buf), ...PDF_OPTS }).promise;
  })();
  p.catch(() => docs.delete(id));
  docs.set(id, p);
  while (docs.size > 4) dropDoc(docs.keys().next().value);
  return p;
}

async function openSong(id, { page = 1, set = null, idx = 0, remote = false } = {}) {
  const song = songById(id);
  if (!song) return toast('이 기기에 없는 곡입니다');
  const tok = ++V.token;
  let doc;
  try { doc = await loadDoc(id); } catch (e) { return toast(e.message, 4000); }
  if (tok !== V.token) return;
  if (V.inking) setInking(false);
  stopPlacing();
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
  showChrome(true);
  if (!remote) navOut();
  if (set && set.songIds[idx + 1]) loadDoc(set.songIds[idx + 1]).catch(() => {});
  if (Sync.isOn()) Sync.pullInk(id).then(rows => {
    if (!V.song || V.song.id !== id) return;
    for (const r of rows) V.ink.band[r.page] = r.strokes || [];
    DB.put('ink', V.ink.band, id + '|band');
    redrawInk();
  }).catch(() => {});
}

function closeViewer() {
  if (!V.open) return;
  V.open = false; V.token++;
  if (V.inking) setInking(false);
  mStop();
  stopPlacing();
  $('#metro').hidden = $('#marksPanel').hidden = true;
  $('#viewer').hidden = true;
  document.body.style.overflow = '';
  stage.innerHTML = '';
  V.song = null; V.doc = null;
  wake(false);
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}
$('#vBack').addEventListener('click', () => { if (location.hash === '#play') history.back(); else closeViewer(); });
addEventListener('hashchange', () => { if (location.hash !== '#play') closeViewer(); });

function makeBox(p, w, h) {
  const box = document.createElement('div');
  box.className = 'pg'; box.dataset.p = p;
  box.style.width = w + 'px'; box.style.height = h + 'px';
  box.innerHTML = `<canvas class="pdf"></canvas><canvas class="ink"></canvas><span class="num">${p}</span>`;
  bindInk(box);
  drawTags(box);
  return box;
}
async function drawPage(box, tok) {
  if (box.dataset.done) return;
  box.dataset.done = '1';
  const page = await V.doc.getPage(+box.dataset.p);
  if (tok !== V.token) return;
  const cssW = parseFloat(box.style.width), cssH = parseFloat(box.style.height);
  const base = page.getViewport({ scale: 1 });
  let s = (cssW / base.width) * Math.min(devicePixelRatio || 1, V.mode === 'width' ? 2 : 3);
  const maxPx = 12e6;
  if (base.width * base.height * s * s > maxPx) s = Math.sqrt(maxPx / (base.width * base.height));
  const vp = page.getViewport({ scale: s });
  const cv = box.querySelector('.pdf');
  cv.width = Math.floor(vp.width); cv.height = Math.floor(vp.height);
  try { await page.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise; } catch (_) { delete box.dataset.done; }
  drawInk(box);
}

let io = null;
async function render() {
  const tok = ++V.token;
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
    io = new IntersectionObserver(ents => { for (const en of ents) if (en.isIntersecting) drawPage(en.target, tok); }, { root: stage, rootMargin: '150% 0px' });
    boxes.forEach(b => io.observe(b));
  }
  updateChrome();
  renderMarks();
}

function updateChrome() {
  const s = V.song; if (!s || !V.doc) return;
  const n = V.doc.numPages;
  $('#vTitle').textContent = s.title;
  $('#vSub').textContent = [s.artist, s.key && '키 ' + s.key, s.bpm && s.bpm + ' BPM', s.memo].filter(Boolean).join(' · ');
  const last = V.mode === 'page' && V.spread === 2 ? Math.min(n, V.page + 1) : V.page;
  $('#vPage').textContent = (last > V.page ? `${V.page}–${last}` : V.page) + ' / ' + n;
  const set = V.set;
  $('#vSet').hidden = !set;
  if (set) {
    const prev = songById(set.songIds[V.idx - 1]), next = songById(set.songIds[V.idx + 1]);
    $('#vSetPos').textContent = `${V.idx + 1} / ${set.songIds.length}곡`;
    $('#vPrevSong').textContent = prev ? '◀ ' + prev.title : '처음 곡';
    $('#vNextSong').textContent = next ? next.title + ' ▶' : '마지막 곡';
    $('#vPrevSong').disabled = !prev; $('#vNextSong').disabled = !next;
  }
  $('#vInk').classList.toggle('on', V.inking);
  $('#vMetro').classList.toggle('on', !$('#metro').hidden);
  $('#vMarks').classList.toggle('on', !$('#marksPanel').hidden || V.placing);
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
  const set = V.set;
  if (set && set.songIds[V.idx + 1]) openSong(set.songIds[V.idx + 1], { set, idx: V.idx + 1 });
  else toast(set ? '셋리스트의 마지막 곡입니다' : '마지막 페이지입니다');
}
function prevSong() {
  const set = V.set;
  if (set && V.idx > 0) { const s = songById(set.songIds[V.idx - 1]); openSong(set.songIds[V.idx - 1], { set, idx: V.idx - 1, page: s ? s.pages || 1 : 1 }); }
  else toast('첫 페이지입니다');
}
$('#vNextSong').addEventListener('click', nextSong);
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
  if (V.inking || (e.pointerType === 'mouse' && e.button !== 0)) return;
  tp = { x: e.clientX, y: e.clientY, t: Date.now(), id: e.pointerId };
});
stage.addEventListener('pointercancel', () => { tp = null; });
stage.addEventListener('pointerup', e => {
  if (!tp || e.pointerId !== tp.id || V.inking) return;
  const dx = e.clientX - tp.x, dy = e.clientY - tp.y, dt = Date.now() - tp.t;
  tp = null;
  if (V.placing && Math.abs(dx) < 14 && Math.abs(dy) < 14) {
    const box = e.target.closest('.pg');
    if (!box) return toast('악보 위를 탭하세요');
    const r = box.getBoundingClientRect();
    stopPlacing();
    return openMarkDlg(null, { page: +box.dataset.p, y: Math.round(Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) * 1e4) / 1e4 });
  }
  if (V.mode === 'page' && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) return dx < 0 ? next() : prev();
  if (Math.abs(dx) < 14 && Math.abs(dy) < 14 && dt < 500) {
    const r = stage.getBoundingClientRect();
    const fx = (e.clientX - r.left) / r.width;
    if (fx < 0.3) prev(); else if (fx > 0.7) next(); else toggleChrome();
  }
});
addEventListener('keydown', e => {
  if (!V.open || $('dialog[open]') || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) return;
  if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(e.key)) { e.preventDefault(); next(); }
  else if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(e.key)) { e.preventDefault(); prev(); }
  else if (/^[1-9]$/.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey) { const m = sortedMarks()[+e.key - 1]; if (m) { e.preventDefault(); jumpToMark(m.id); } }
  else if (e.key === 'Escape') {
    if (V.placing) stopPlacing();
    else if (V.inking) setInking(false);
    else if (!$('#metro').hidden || !$('#marksPanel').hidden) { $('#metro').hidden = $('#marksPanel').hidden = true; updateChrome(); }
    else $('#vBack').click();
  }
});
addEventListener('resize', debounce(() => { if (V.open && V.doc) render(); }, 200));

let chromeT;
function showChrome(autoHide) {
  $('#viewer').classList.remove('hide-chrome');
  clearTimeout(chromeT);
  if (autoHide) chromeT = setTimeout(() => { if (!V.inking && !V.placing && $('#metro').hidden && $('#marksPanel').hidden) $('#viewer').classList.add('hide-chrome'); }, 3500);
}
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
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && V.open) wake(true); });

/* ---------- 필기 ---------- */
const inkKey = layer => V.song.id + '|' + layer;
const strokesOf = (layer, p) => (V.ink[layer][p] ||= []);

function setInking(on) {
  V.inking = on;
  stage.classList.toggle('inking', on);
  $('#inkBar').hidden = !on;
  if (on) { stopPlacing(); $('#metro').hidden = $('#marksPanel').hidden = true; showChrome(false); } else showChrome(true);
  updateChrome();
}
$('#vInk').addEventListener('click', () => setInking(!V.inking));
$('#inkDone').addEventListener('click', () => setInking(false));
$('#inkBar').addEventListener('click', e => {
  const b = e.target.closest('[data-tool]'); if (!b) return;
  V.tool = b.dataset.tool;
  if (b.dataset.color) V.color = b.dataset.color;
  for (const x of $$('#inkBar [data-tool]')) x.classList.toggle('on', x === b);
});
$('#inkLayer').addEventListener('click', e => {
  const b = e.target.closest('[data-layer]'); if (!b) return;
  V.layer = b.dataset.layer;
  for (const x of $$('#inkLayer button')) x.classList.toggle('on', x === b);
  toast(V.layer === 'band' ? '밴드 공용 필기: 연결된 멤버 모두에게 보입니다' : '나만 보기 필기: 이 기기에만 저장됩니다');
});
$('#inkUndo').addEventListener('click', () => {
  const u = V.undo.pop(); if (!u) return toast('되돌릴 필기가 없습니다');
  V.ink[u.layer][u.page] = u.prev;
  redrawInk(); saveInk(u.page, u.layer);
});

function drawInk(box) {
  const cv = box.querySelector('.ink');
  const w = parseFloat(box.style.width), h = parseFloat(box.style.height);
  const dpr = Math.min(devicePixelRatio || 1, 2);
  if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
  const ctx = cv.getContext('2d');
  ctx.clearRect(0, 0, cv.width, cv.height);
  const p = +box.dataset.p;
  for (const layer of ['band', 'me']) for (const s of V.ink[layer][p] || []) {
    const pts = s.p; if (!pts || pts.length < 2) continue;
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
function redrawInk() { for (const b of stage.children) if (b.classList.contains('pg')) drawInk(b); }

const pendingInk = new Set();
const flushInk = debounce(() => {
  if (!V.song || !Sync.isOn()) return pendingInk.clear();
  const id = V.song.id;
  for (const p of pendingInk) Sync.pushInk(id, +p, V.ink.band[p] || []).catch(e => toast('필기 공유 실패: ' + e.message));
  pendingInk.clear();
}, 700);
function saveInk(page, layer = V.layer) {
  if (!V.song) return;
  DB.put('ink', V.ink[layer], inkKey(layer));
  if (layer === 'band') { pendingInk.add(page); flushInk(); }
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
    const prevStrokes = clone(strokesOf(V.layer, page));
    cur = { id: e.pointerId, prev: prevStrokes };
    if (V.tool === 'eraser') { cur.erase = true; erase(pos(e)); drawInk(box); return; }
    cur.s = { k: V.tool, c: V.color, w: V.tool === 'hl' ? 0.022 : 0.0035, p: pos(e) };
    strokesOf(V.layer, page).push(cur.s);
    cur.changed = true;
    drawInk(box);
  });
  cv.addEventListener('pointermove', e => {
    if (!cur || e.pointerId !== cur.id) return;
    e.preventDefault();
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    for (const ev of (evs.length ? evs : [e])) { const pt = pos(ev); if (cur.erase) erase(pt); else cur.s.p.push(...pt); }
    drawInk(box);
  });
  const end = e => {
    if (!cur || e.pointerId !== cur.id) return;
    if (cur.changed) { V.undo.push({ layer: V.layer, page, prev: cur.prev }); if (V.undo.length > 60) V.undo.shift(); saveInk(page); }
    cur = null;
  };
  cv.addEventListener('pointerup', end);
  cv.addEventListener('pointercancel', end);
}

/* ---------- 구간 바로가기 ---------- */
const marksOf = s => (s && Array.isArray(s.marks) ? s.marks : []);
const sortedMarks = () => [...marksOf(V.song)].sort((a, b) => a.page - b.page || a.y - b.y);

function drawTags(box) {
  for (const t of box.querySelectorAll('.mk')) t.remove();
  const p = +box.dataset.p;
  for (const m of marksOf(V.song).filter(m => m.page === p)) {
    const t = document.createElement('div');
    t.className = 'mk'; t.dataset.mk = m.id; t.style.top = (m.y * 100) + '%';
    const s = document.createElement('span'); s.textContent = m.label; t.append(s);
    box.append(t);
  }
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
  updateChrome();
}
/* 지금 보고 있는 위치의 구간을 빨간 칩으로 표시 */
function curChip() {
  const ms = sortedMarks(); if (!ms.length) return;
  let cur = null;
  if (V.mode === 'width') {
    const line = stage.scrollTop + ($('#viewer').classList.contains('hide-chrome') ? 24 : $('.vtop').offsetHeight + 16) + 4;
    for (const m of ms) { const b = stage.children[m.page - 1]; if (b && b.offsetTop + m.y * b.offsetHeight <= line) cur = m; }
  } else {
    const last = V.page + V.spread - 1;
    for (const m of ms) if (m.page <= last) cur = m;
  }
  for (const c of $$('#vChips .chip')) c.classList.toggle('cur', !!cur && c.dataset.mk === cur.id);
}
stage.addEventListener('scroll', debounce(curChip, 80), { passive: true });

async function jumpToMark(id, remote = false) {
  const m = marksOf(V.song).find(x => x.id === id);
  if (!m || !V.doc) return;
  $('#marksPanel').hidden = true;
  if (V.mode === 'page') {
    const shown = [...stage.querySelectorAll('.pg')].some(b => +b.dataset.p === m.page);
    if (!shown) { V.page = m.page; await render(); }
  } else {
    const b = stage.children[m.page - 1];
    if (b) {
      const off = $('#viewer').classList.contains('hide-chrome') ? 24 : $('.vtop').offsetHeight + 16;
      V.page = m.page;
      stage.scrollTo({ top: Math.max(0, b.offsetTop + m.y * b.offsetHeight - off), behavior: 'smooth' });
    }
  }
  updateChrome();
  const t = stage.querySelector(`.mk[data-mk="${CSS.escape(id)}"]`);
  if (t) { t.classList.remove('hit'); void t.offsetWidth; t.classList.add('hit'); }
  for (const c of $$('#vChips .chip')) c.classList.toggle('cur', c.dataset.mk === id);
  if (!remote) { V.navMark = id; navOut(); }
}

function startPlacing() {
  if (V.inking) setInking(false);
  V.placing = true;
  $('#marksPanel').hidden = true;
  stage.classList.add('placing');
  showChrome(false); updateChrome();
  toast('악보에서 구간이 시작하는 줄을 탭하세요 (취소: Esc)', 4000);
}
function stopPlacing() {
  if (!V.placing) return;
  V.placing = false;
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
  $('#mkDel').hidden = !m;
  $('#markDlg').showModal();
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
  else { id = uid(); s.marks.push({ id, label, page: mkEdit.page, y: mkEdit.y }); }
  $('#markDlg').close();
  mkEdit = null;
  renderMarks();
  const t = stage.querySelector(`.mk[data-mk="${CSS.escape(id)}"]`);
  if (t) t.classList.add('hit');
  await saveSong(s);
}
$('#vMarks').addEventListener('click', () => {
  if (V.placing) return stopPlacing();
  const p = $('#marksPanel'); p.hidden = !p.hidden;
  if (!p.hidden) { if (V.inking) setInking(false); $('#metro').hidden = true; }
  showChrome(p.hidden); updateChrome();
});
$('#mkAdd').addEventListener('click', startPlacing);
$('#vChips').addEventListener('click', e => { const c = e.target.closest('[data-mk]'); if (c) jumpToMark(c.dataset.mk); });
$('#mkList').addEventListener('click', e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const id = b.closest('[data-mk]').dataset.mk;
  if (b.dataset.act === 'go') jumpToMark(id); else openMarkDlg(id);
});
$('#mkPresets').addEventListener('click', e => { const b = e.target.closest('[data-label]'); if (b) saveMark(numbered(b.dataset.label)); });
$('#markForm').addEventListener('submit', e => { e.preventDefault(); saveMark($('#mkLabel').value); });
$('#mkCancel').addEventListener('click', () => { $('#markDlg').close(); mkEdit = null; });
$('#mkDel').addEventListener('click', async () => {
  const s = V.song; if (!s || !mkEdit || !mkEdit.id) return;
  s.marks = marksOf(s).filter(m => m.id !== mkEdit.id);
  $('#markDlg').close(); mkEdit = null;
  renderMarks();
  await saveSong(s);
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
  try {
    M.ctx ||= new (window.AudioContext || window.webkitAudioContext)();
    M.ctx.resume();
  } catch (_) { return toast('이 기기에서는 소리를 낼 수 없습니다'); }
  mStop();
  M.on = true; M.countIn = countIn; M.beat = 0; M.next = M.ctx.currentTime + 0.08;
  M.timer = setInterval(sched, 25); sched();
  $('#beatDot').hidden = false;
  $('#mStart').textContent = '정지';
}
function mStop() {
  M.gen++; M.on = false; clearInterval(M.timer); M.timer = 0;
  $('#beatDot').hidden = true;
  $('#mStart').textContent = '시작';
}
$('#vMetro').addEventListener('click', () => {
  const m = $('#metro'); m.hidden = !m.hidden;
  if (!m.hidden) { if (V.inking) setInking(false); $('#marksPanel').hidden = true; }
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
  $('#vRole').hidden = !on;
  for (const b of $$('#vRole button')) b.classList.toggle('on', b.dataset.role === st.role);
  const leader = st.members.find(m => m.role === 'lead');
  $('#vLeader').textContent = on ? (st.role === 'lead' ? '내가 넘기면 모두 따라옵니다' : leader ? `리더: ${leader.name}` : '리더 없음') : '';
}
Sync.hooks.onStatus = renderSync;

function fillCfg() { const f = $('#cfgForm'); for (const k of ['name', 'band', 'url', 'key']) f.elements[k].value = S.cfg[k] || ''; }
async function connect() {
  try {
    const url = Sync.normUrl(S.cfg.url), key = Sync.normKey(S.cfg.key);
    if (url !== S.cfg.url || key !== S.cfg.key) {
      S.cfg.url = url; S.cfg.key = key; fillCfg(); await DB.put('kv', S.cfg, 'cfg');
      toast('입력한 주소/키 형식을 자동으로 바로잡았습니다', 3500);
    }
    await Sync.connect(S.cfg);
    await Sync.setRole(S.cfg.role || 'follow');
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
$('#cfgDisconnect').addEventListener('click', async () => { await Sync.disconnect(); S.cfg.auto = false; await DB.put('kv', S.cfg, 'cfg'); });
$('#pullAll').addEventListener('click', () => pullLibrary(false));
$('#pushAll').addEventListener('click', async () => {
  const songs = S.songs.filter(s => !s.synced), sets = S.sets.filter(s => !s.synced);
  if (!songs.length && !sets.length) return toast('이미 모두 공유되어 있습니다');
  for (const [i, s] of songs.entries()) {
    toast(`올리는 중 ${i + 1}/${songs.length}: ${s.title}`, 60000);
    try { await Sync.pushSong(s, await DB.get('files', s.id)); s.synced = true; await DB.put('songs', s); }
    catch (e) { toast(`${s.title} 올리기 실패: ${e.message}`, 4000); return; }
  }
  for (const s of sets) { try { await Sync.pushSet(s); s.synced = true; await DB.put('sets', s); } catch (_) {} }
  toast(`${songs.length}곡, 셋리스트 ${sets.length}개를 올렸습니다`);
  renderSongs(); renderSets();
});

let pulling = false;
async function pullLibrary(quiet) {
  if (!Sync.isOn() || pulling) return;
  pulling = true;
  try {
    const { songs, sets } = await Sync.pullAll();
    const ids = new Set(songs.map(r => r.id));
    for (const s of S.songs.filter(s => s.synced && !ids.has(s.id))) await removeLocalSong(s.id);
    const need = [];
    for (const r of songs) {
      const ru = Date.parse(r.updated_at) || 0;
      const loc = songById(r.id);
      if (!loc || ru > (loc.updated || 0)) {
        const meta = { id: r.id, title: r.title, artist: r.artist || '', key: r.key || '', bpm: r.bpm ? String(r.bpm) : '', memo: r.memo || '', pages: r.pages || 0, marks: Array.isArray(r.marks) ? r.marks : [], updated: ru, synced: true };
        if (loc) Object.assign(loc, meta); else S.songs.push(meta);
        await DB.put('songs', loc || meta);
      } else if (!loc.synced) { loc.synced = true; await DB.put('songs', loc); }
      if (!(await DB.get('files', r.id))) need.push(r);
    }
    for (const [i, r] of need.entries()) {
      toast(`밴드 악보 받는 중 ${i + 1}/${need.length}: ${r.title}`, 60000);
      try { await DB.put('files', await Sync.download(r.id), r.id); } catch (e) { console.warn(r.title, e); }
    }
    const setIds = new Set(sets.map(r => r.id));
    for (const s of S.sets.filter(s => s.synced && !setIds.has(s.id))) { S.sets = S.sets.filter(x => x !== s); await DB.del('sets', s.id); }
    for (const r of sets) {
      const ru = Date.parse(r.updated_at) || 0;
      const loc = setById(r.id);
      if (!loc || ru > (loc.updated || 0)) {
        const meta = { id: r.id, name: r.name, songIds: r.song_ids || [], updated: ru, synced: true };
        if (loc) Object.assign(loc, meta); else S.sets.push(meta);
        await DB.put('sets', loc || meta);
      }
    }
    if (need.length || !quiet) toast(need.length ? `악보 ${need.length}곡을 받았습니다` : '밴드 악보가 최신 상태입니다');
  } catch (e) {
    toast('받기 실패: ' + e.message, 4000);
  } finally {
    pulling = false;
    renderSongs(); renderSets();
    if (V.open && V.song) renderMarks();
  }
}

/* 리더 따라가기 */
const navOut = debounce(() => {
  if (!V.open || !V.song || Sync.state.role !== 'lead' || !Sync.isOn()) return;
  Sync.send('nav', { songId: V.song.id, page: V.page, setId: V.set ? V.set.id : null, idx: V.idx, mark: V.navMark });
  V.navMark = null;
}, 120);
$('#vRole').addEventListener('click', async e => {
  const b = e.target.closest('[data-role]'); if (!b) return;
  const role = b.dataset.role;
  await Sync.setRole(role);
  S.cfg.role = role === 'lead' ? 'follow' : role; DB.put('kv', S.cfg, 'cfg');
  if (role === 'lead') { Sync.send('lead', {}); navOut(); toast('리더가 되었습니다. 내가 넘기는 페이지를 모두가 따라옵니다'); }
  if (role === 'follow') Sync.send('hello', {});
});
Sync.hooks.onLead = p => {
  if (Sync.state.role === 'lead') { Sync.setRole('follow'); toast(`${p.from}님이 리더가 되었습니다`); }
};
Sync.hooks.onHello = () => { if (Sync.state.role === 'lead') navOut(); };
Sync.hooks.onNav = async p => {
  if (Sync.state.role !== 'follow' || !p.songId) return;
  if (!songById(p.songId)) await pullLibrary(true);
  const hasMark = () => p.mark && marksOf(V.song).some(m => m.id === p.mark);
  if (V.open && V.song && V.song.id === p.songId) return hasMark() ? jumpToMark(p.mark, true) : goPage(p.page);
  await openSong(p.songId, { page: p.page, set: p.setId ? setById(p.setId) || null : null, idx: p.idx || 0, remote: true });
  if (V.song && V.song.id === p.songId && hasMark()) jumpToMark(p.mark, true);
};
Sync.hooks.onLib = debounce(() => pullLibrary(true), 800);
Sync.hooks.onInk = async p => {
  if (!V.song || V.song.id !== p.songId) return;
  try {
    for (const r of await Sync.pullInk(p.songId)) V.ink.band[r.page] = r.strokes || [];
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
  renderSongs(); renderSets(); fillCfg(); renderSync();
  if (DB.isMemory()) toast('이 브라우저는 저장을 허용하지 않아, 닫으면 악보가 사라집니다', 5000);
  if (S.cfg.url && S.cfg.key && S.cfg.band && S.cfg.name && S.cfg.auto !== false && navigator.onLine) connect();
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
}
