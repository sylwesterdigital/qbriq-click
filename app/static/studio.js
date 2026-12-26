'use strict';
const $ = (s) => document.querySelector(s),
  $$ = (s) => [...document.querySelectorAll(s)];
const icon = (name, cl = '') => `<svg aria-hidden="true" class="${cl}"><use href="#${name}"/></svg>`;
const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const fmt = (s) =>
  String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(Math.floor(s % 60)).padStart(2, '0');
const timecode = (s) => fmt(s) + '.' + (Math.floor((s + 0.00001) * 10) % 10);
const money = (c) => c == null ? 'variable cost' : '$' + (c / 100).toFixed(2);
const when = (t) =>
  new Date(1000 * t).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
const file = (id, thumb = false) => '/api/media/' + id + (thumb ? '?thumb' : A[id]?.origin==='burst'?'?v='+A[id].burstFrames:'');
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const action = (name, text, ic = '', cl = 'outline') =>
  `<button class="${cl}" data-act="${name}">${ic ? icon(ic) : ''}${text}</button>`;
const download = (id) =>
  `<a class="primary" href="/api/media/${id}?download" download>${icon('Download')}Download</a>`;
const modal = $('#modal'),
  body = $('#body'),
  audio = $('#music'),
  movie = $('#movie'),
  still = $('#still');
let me,
  project,
  S,
  A = {},
  selected = 0,
  lane = 'video',
  pos = 0,
  playing = false,
  muted = false,
  loop = false,
  zoom = 1,
  fit = true,
  filter = 'all';
let dirty = '',
  timer,
  chain = Promise.resolve(),
  saveError = false,
  undo = [],
  redo = [],
  lastEdit = '',
  editTime = 0;
let tick,
  base,
  origin,
  showId = null,
  toastTimer,
  pollTimer,
  pollFailures = 0,
  picking = null,
  cleanup = () => {},
  pending = new Set();
let handlers = {};
const endpoint = (extra = '') => '/api/projects/' + project.id + extra;
const stageKey = (id) => 'qbriq.stage.scene.v1.' + id;
const total = () => S.shots.reduce((v, s) => v + s.duration, 0);
const timelineFrames = () => Math.round(total() * 24);
const validTimelineRef = () => !S.timelineRef || S.timelineRef.start + S.timelineRef.frames <= timelineFrames();
const frameSeconds = (n) => String(Number((n / 24).toFixed(3)));
const timelineRefLabel = () => 'Timeline · ' + frameSeconds(S.timelineRef.start) + '–' +
  frameSeconds(S.timelineRef.start + S.timelineRef.frames) + ' s';
const track = () => S.music.reduce((v, s) => v + s.duration, 0);
const span = () => Math.max(1, total(), track(), S.shots.length || S.song ? 0 : 30);
const startOf = (i, clips = S.shots) => clips.slice(0, i).reduce((v, s) => v + s.duration, 0);
const playingLength = () => Math.max(total(), track());
const activeJob = () => project.jobs.find((j) => !['completed', 'failed'].includes(j.status));
const uid = () => crypto.randomUUID().replaceAll('-', '');
for (const el of $$('[data-i]')) el.outerHTML = icon(el.dataset.i);
$('#duration').innerHTML = Array.from(
  { length: 27 },
  (_, i) => `<option value="${i + 4}">${i + 4} s</option>`,
).join('');
async function api(path, method = 'GET', data) {
  const form = data instanceof FormData;
  const response = await fetch(path, {
    method,
    headers: { 'X-Qbriq': 'studio', ...(!form && data ? { 'Content-Type': 'application/json' } : {}) },
    body: form ? data : JSON.stringify(data),
  });
  const raw = await response.json().catch(() => null);
  if (!response.ok || raw === null) {
    const status=response.status, route=path.split('?')[0].split('/').pop();
    const unavailable=[502,503,504].includes(status);
    const detail=raw?.error || (unavailable?'Studio service temporarily unavailable. Check server health or deployment logs.':'Unexpected server response.');
    const error=Error(detail+' (HTTP '+status+' · '+method+' '+route+')');
    error.status=status;error.retryAfter=Number(response.headers.get('Retry-After'))||0;
    throw error;
  }
  return raw;
}
function tell(message) {
  const box = $('#toast');
  (modal.open ? modal : document.body).append(box);
  box.textContent = message;
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (box.hidden = true), 4800);
}
const report = (e) => tell(e.message || String(e));
function hide() {
  cleanup();
  cleanup = () => {};
  modal.close();
  body.replaceChildren();
  picking = null;
}
function renderAbout(source) {
  return String(source).split(/\n\s*\n/).map(block => block.split("\n").map(line => {
    const heading = line.match(/^(#{1,3}) (.*)$/);
    if (heading) { const level = heading[1].length + 1; return `<h${level}>${esc(heading[2])}</h${level}>`; }
    if (line.startsWith("- ")) return `<div class="aboutBullet">${esc(line.slice(2))}</div>`;
    return line.trim() ? `<p>${esc(line)}</p>` : "";
  }).join("")).join("");
}
function show(title, html, wide = false) {
  cleanup();
  cleanup = () => {};
  picking = null;
  $('#modal h2').textContent = title;
  modal.className = wide ? 'wide' : '';
  body.innerHTML = html;
  if (!modal.open) modal.showModal();
  modal.scrollTop = 0;
}
modal.addEventListener('cancel', (e) => {
  e.preventDefault();
  hide();
});
modal.addEventListener('click', (e) => {
  if (
    e.target === modal &&
    (e.clientX < modal.getBoundingClientRect().left ||
      e.clientX > modal.getBoundingClientRect().right ||
      e.clientY < modal.getBoundingClientRect().top ||
      e.clientY > modal.getBoundingClientRect().bottom)
  )
    hide();
});
function gate(register = false) {
  $('#studio').hidden = true;
  $('#gate').hidden = false;
  $('#gate').innerHTML =
    `<section id="welcome"><div class="loginArt"><div class="row"><span>RED SIGNAL</span><div class="spacer"></div><span>01 / 04</span></div></div><form id="login"><div class="logo"><img src="/static/mark.svg" alt="">qbriq<span>.click</span></div>
 <h2>${register ? 'Create your workspace' : 'Sign in to your studio'}</h2>
 <label>Username<input name="login" required minlength="3" maxlength="32" autocomplete="username" placeholder="Your username"></label>
 <label>Password<input type="password" required minlength="10" autocomplete="${register ? 'new-password' : 'current-password'}" name="password" placeholder="At least 10 characters"></label>
 ${register ? '<p>Bring your own Meta API key for video generation. Local editing and MP4 export work without one.</p>' : ''}
 <div class="err"></div><button class="primary">${register ? 'Create account' : 'Sign in'}${icon('ArrowRight')}</button>
 <button type="button" class="subtle" data-act="${register ? 'signin' : 'signup'}">${register ? 'Already registered? Sign in' : 'Create a new account'}</button>
 ${me.local ? action('local', 'Open local studio', '', 'subtle') : ''}</form></section>`;
  $('#login').onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api(
        '/api/auth/' + (register ? 'register' : 'login'),
        'POST',
        Object.fromEntries(new FormData(e.target)),
      );
      location.reload();
    } catch (ex) {
      $('#login .err').textContent = ex.message;
    }
  };
}
async function init() {
  me = await api('/api/me');
  if (me.version) $$('.appVersion').forEach(el => { el.textContent = 'v' + me.version; });
  if (!me.user) return gate();
  $('.avatar').textContent = me.user === 'local' ? 'L' : me.user.slice(0, 2);
  const all = (await api('/api/projects')).items;
  if (!all.length) {
    $('#gate').hidden = false;
    $('#gate').innerHTML =
      '<div class="stack"><div class="logo"><img src="/static/mark.svg" alt="">qbriq<span>.click</span></div>' +
      action('new', 'New project', 'Plus', 'primary') +
      action('settings', 'Workspace', 'Settings', 'subtle') +
      '</div>';
    return projectForm(true);
  }
  const last = localStorage.getItem('qbriq:last:' + me.user);
  await openProject(all.find((p) => p.id === last)?.id || all[0].id);
}
async function openProject(id, resume = false) {
  if (project) await flush();
  const next = await api('/api/projects/' + id);
  if(typeof closeProcedural==='function')closeProcedural();
  const view = resume && {
    lane, selected, pos, zoom, scroll: $('#scroll').scrollLeft, mediaScroll: $('#assets').scrollTop,
    multiClips: new Set(multiClips), selectionAnchor,
  };
  stop();
  hide();
  clearTimeout(pollTimer);
  $('#gate').hidden = true;
  $('#studio').hidden = false;
  if(typeof liveStoryboard!=='undefined'&&liveStoryboard)finishLiveStoryboard(liveStoryboard);
  if(typeof burstClear==='function')burstClear();
  project = next;
  imageDirectorKey = '';
  imageDirectorMode = 'selection';
  S = project.state;
  A = Object.fromEntries(next.assets.map((a) => [a.id, a]));
  localStorage.setItem('qbriq:last:' + me.user, id);
  resetTimeline();
  pending.clear();
  showId = null;
  filter = 'all';
  undo = [];
  redo = [];
  lastEdit = '';
  zoom = 1;
  if (view) ({ lane, selected, pos, zoom, multiClips, selectionAnchor } = view);
  $('#zoom').value = zoom;
  document.title = next.name + ' · qbriq.click';
  saved('Saved');
  paint();
  $('#scroll').scrollLeft = view ? view.scroll : 0;
  $('#assets').scrollTop = view ? view.mediaScroll : 0;
  if (activeJob()) planPoll();
}
function saved(msg) {
  if ($('#saveStatus').textContent === msg) return;
  $('#saveStatus').innerHTML =
    icon(msg === 'Saved' ? 'CloudCheck' : msg === 'Saving…' ? 'CloudUpload' : 'TriangleAlert') + esc(msg);
}
function schedule(label) {
  dirty = label;
  clearTimeout(timer);
  saved('Saving…');
  timer = setTimeout(() => flush().catch(report), label === 'Edited prompt' ? 2200 : 550);
}
function flush() {
  clearTimeout(timer);
  if (!dirty) return chain;
  const current = project,
    action = dirty,
    snapshot = structuredClone(S),
    name = current.name;
  dirty = '';
  chain = chain
    .catch(() => {})
    .then(async () => {
      try {
        const res = await api('/api/projects/' + current.id, 'PUT', {
          action,
          state: snapshot,
          name,
          revision: current.revision,
        });
        current.revision = res.revision;
        saveError = false;
        if (!dirty) saved('Saved');
      } catch (e) {
        saveError = true;
        saved('Save failed');
        if (!dirty) dirty = action;
        throw e;
      }
    });
  return chain;
}
addEventListener('beforeunload', (e) => {
  if (dirty || saveError || $('#saveStatus').textContent === 'Saving…') {
    e.preventDefault();
    e.returnValue = '';
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && dirty) flush().catch(report);
});
function edit(label, mutate, repaint = true) {
  if (dirty && (dirty !== label || label !== 'Edited prompt')) flush().catch(report);
  if (label !== 'Edited prompt' || lastEdit !== label || Date.now() - editTime > 2200) {
    undo.push(editSnapshot());
    if (undo.length > 80) undo.shift();
  }
  lastEdit = label;
  editTime = Date.now();
  redo = [];
  const oldGuide = repaint && S.guide && S.prompt.includes('@Audio') ? tags() : null;
  const oldPrompt = S.prompt;
  const beforeLane = lane, beforeSelected = selected, beforeSelection = multiClips;
  const beforeClips = clipsFor(lane).slice();
  mutate();
  // A structural edit must not leave old index-based selections on other clips.
  // Batch operations that explicitly set a new selection keep it.
  if (beforeSelection === multiClips &&
      (beforeLane !== lane || beforeSelected !== selected ||
       beforeClips.length !== clipsFor(lane).length ||
       beforeClips.some((c,i) => c !== clipsFor(lane)[i]))) {
    multiClips = new Set(currentClip() ? [selected] : []);
    selectionAnchor = currentClip() ? selected : -1;
  }
  if (repaint) syncMusicFields();
  if (oldGuide && !S.guide && S.prompt === oldPrompt && label !== 'Restored edit') updateTags(oldGuide);
  schedule(label);
  if (repaint) paint();
  else buttons();
}
function travel(src, dst, label) {
  if (!src.length) return;
  stop();
  dst.push(editSnapshot());
  const snapshot = src.pop();
  ({ S, selected, lane, pos } = snapshot);
  multiClips = new Set(snapshot.multiClips || []);
  selectionAnchor = snapshot.selectionAnchor ?? -1;
  imageDirectorKey = '';
  lastEdit = '';
  schedule(label);
  paint();
}
function buttons() {
  $('[data-act=undo]').disabled = !undo.length;
  $('[data-act=redo]').disabled = !redo.length;
  for (let act of ['split', 'duplicate', 'remove', 'trim'])
    $('#timeline [data-act=' + act + ']').disabled = !currentClip();
  $('#timeline [data-act=clipMenu]').disabled = !currentClip() && !clipCopy;
  syncPasteMode();
  imageDirector();
}
function paint() {
  closeClipMenu();
  pos = clamp(pos, 0, span());
  $('#title span').textContent = project.name;
  $('#prompt').value = S.prompt;
  $('#duration').value = S.duration;
  $('#ratio').value = S.ratio;
  for (const b of $$('[data-mode]')) b.classList.toggle('on', b.dataset.mode === S.mode);
  $('#previousRow').hidden = S.mode !== 'continue';
  $('[data-act=clearPrevious]').hidden = !S.previous;
  $('#previous').textContent = S.previous
    ? 'Previous · ' + A[S.previous].name
    : '＋ Choose previous video';
  $('#cueRow').hidden = !S.song;
  $('#guide').checked = S.guide;
  $('#cue').textContent = fmt(S.cue) + ' ↗';
  $('#letters').textContent = S.prompt.length + ' / 6000';
  buttons();
  mediaBin();
  refs();
  jobsUI();
  timeline();
  layout();
  sync(true);
}
function waveform(peaks, width = 420) {
  if (!peaks?.length) return '';
  let d = '';
  for (let j = 0; j < width; j++) {
    let h = Math.max(1, peaks[Math.floor((j * peaks.length) / width)] * 0.48);
    d += `M${j * 3} ${50 - h}h1.95v${2 * h}h-1.95Z`;
  }
  return `<svg viewBox="0 0 ${width * 3} 100" class="waveform" preserveAspectRatio="none"> <path d="${d}"/></svg>`;
}
function tile(a) {
  return `<div class="tile">${a.kind === 'audio' ? waveform(a.peaks, 85) : `<img loading="lazy" draggable="false" src="${file(a.id, true)}" alt="">`}
 ${icon(a.kind === 'audio' ? 'Music2' : a.kind === 'video' ? 'Video' : 'Image')}${a.duration ? `<span class="badge">${fmt(a.duration)}</span>` : ''}<div class="hint" data-plus="${a.id}" title="${a.kind === 'audio' ? 'Set soundtrack' : 'Add as reference'}">${icon('Plus')}</div></div><span>${esc(a.name)}</span>`;
}
const storageFormat = n => (n / 1024**3).toFixed(n >= 10 * 1024**3 ? 1 : 2) + ' GiB';
let storageSignature = '', storageRequest = 0;
function storageDisplay() {
  if (!me || !Number.isFinite(me.used) || !me.limit) return;
  const el = $('#storageInfo'), used = me.used / me.limit;
  $('#storageAmount').textContent = storageFormat(me.used) + ' / ' + storageFormat(me.limit);
  el.querySelector('.storageMeter b').style.width = Math.min(100, used * 100) + '%';
  el.classList.toggle('storageWarning', used >= .85 || !!me.diskLow);
  el.classList.toggle('storageFull', used >= 1 || !!me.diskLow);
  el.title = 'Workspace media quota: ' + storageFormat(me.used) + ' used of ' + storageFormat(me.limit)
    + (Number.isFinite(me.diskFree) ? ' · Data volume: ' + storageFormat(me.diskFree) + ' free' : '')
    + (me.diskLow ? ' · Physical disk space is low' : '') + ' · Open Workspace settings';
}
async function refreshStorage() {
  const user=me?.user, request=++storageRequest;
  try {
    const fresh=await api('/api/me');
    if(request!==storageRequest||me?.user!==user||fresh.user!==user)return;
    Object.assign(me,{used:fresh.used,limit:fresh.limit,diskFree:fresh.diskFree,diskLow:fresh.diskLow,diskReserve:fresh.diskReserve,retained:fresh.retained});
    storageDisplay();
  } catch(e) { /* keep the last successful reading; settings always reload */ }
}
function mediaBin() {
  storageDisplay();
  const signature=me.user+':'+project.id+':'+project.assets.map(a=>a.id+':'+a.size).join(',');
  if(signature!==storageSignature) {
    storageSignature=signature;
    refreshStorage();
  }
  $('#mediaCount').textContent = project.assets.length;
  for (const b of $$('[data-filter]')) b.classList.toggle('on', b.dataset.filter === filter);
  const list = $('#assets'), offset = list.scrollTop;
  list.innerHTML =
    project.assets
      .filter((a) => filter === 'all' || a.kind === filter)
      .map(
        (a) =>
          `<button draggable="true" data-item="${a.id}" class="asset ${a.kind}" title="${esc(a.name)}">${tile(a)}</button>`,
      )
      .join('') +
    `<button class="drop" data-act="import">${icon('CloudUpload')}Drop files or import</button>`;
  list.scrollTop = offset;
}
function tags() {
  const count = { image: 0, audio: 0, video: 0 };
  let entries = S.refs.map((id) => {
    const a = A[id];
    return { a, tag: '@' + a.kind[0].toUpperCase() + a.kind.slice(1) + ++count[a.kind] };
  });
  if (S.timelineRef) {
    for (const item of entries) {
      if (item.a.kind === 'video') item.tag = '@Video' + (+item.tag.slice(6) + 1);
    }
    entries.unshift({ a: { id: 'timeline', kind: 'video', name: timelineRefLabel(),
      duration: S.timelineRef.frames / 24 }, tag: '@Video1', timeline: true });
  }
  if (S.guide)
    entries.push({
      a: A[S.music[findAt(S.cue, S.music)]?.id || S.song],
      tag: '@Audio' + ++count.audio,
      guide: true,
    });
  return entries;
}
function refs() {
  const items = tags();
  $('#refCount').textContent = items.length || '';
  $('[data-act=clearRefs]').hidden = !items.length;
  $('#refs').innerHTML =
    items
      .map(
        ({ a, tag, guide, timeline }) =>
          timeline ? `<div class="ref timelineRef ${validTimelineRef() ? '' : 'invalid'}">
            <button class="refSwap" data-act="timelineReference" title="${esc(a.name)} · adjust range">
              ${icon('Film')}<small>${frameSeconds(S.timelineRef.frames)} s</small><span>${tag} · Timeline</span>
            </button><button class="refRemove" data-ref="timeline" aria-label="Remove timeline reference">${icon('X')}</button></div>` :
          `<div class="ref"><button class="refSwap" ${guide ? 'data-act="cue"' : `data-replace="${a.id}"`} title="${guide ? 'Change song cue' : 'Replace ' + tag} · ${esc(a.name)}">${a.kind === 'audio' ? icon('AudioLines') : `<img src="${file(a.id, true)}" alt="">`}<span>${tag}</span></button>
    <button class="refRemove" data-ref="${guide ? 'cue' : a.id}" aria-label="Remove ${tag}" title="Remove ${tag}">${icon('X')}</button></div>`,
      )
      .join('') +
    `<button class="ref add" data-act="reference" title="Add or import references" aria-label="Add or import references">${icon('Plus')}</button>`;
  $('#timelineRefButton').classList.toggle('on', !!S.timelineRef);
  $('#timelineRefNote').hidden = validTimelineRef();
  $('#price').textContent = money(cents());
}
function cents() {
  const input = S.refs.filter((id) => A[id].kind === 'video').reduce((v, id) => v + A[id].duration, 0);
  return Math.ceil(
    (input + (S.timelineRef?.frames || 0) / 24 + S.duration + (S.mode === 'continue' && S.previous ? A[S.previous].duration : 0)) * 8 - 1e-7,
  );
}
function timeline() {
  const len = span(),
    w = $('#scroll').clientWidth * zoom,
    step = [1, 2, 4, 5, 8, 10, 15, 20, 30, 60, 120, 300, 600].find((j) => (w * j) / len >= 74) || 600;
  $('#sequence').style.width = zoom * 100 + '%';
  let ticks = '';
  for (let i = 0; i < len - step * 0.6 && i < len - (54 * len) / Math.max(1, w); i += step)
    ticks += `<span style="left:${(100 * i) / len}%">${fmt(i)}</span>`;
  $('#ruler').style.backgroundSize = (25 * step) / len + '% 6px';
  $('#ruler').innerHTML = ticks + `<span style="left:100%">${fmt(len)}</span>`;
  $('#clips').innerHTML =
    renderClips('video', len, w) +
    (total() < len - 0.5
      ? `<button class="plusTrack" data-act="addShot">${icon('Plus')}${((len - total()) / len) * w > 130 ? 'Add shot' : ''}</button>`
      : '');
  if (S.timelineRef && validTimelineRef()) {
    const range = document.createElement('div');
    range.className = 'timelineRefRange';
    range.style.left = (100 * S.timelineRef.start / 24) / len + '%';
    range.style.width = (100 * S.timelineRef.frames / 24) / len + '%';
    $('#clips').append(range);
  }
  $('#wave').innerHTML = S.song
    ? renderClips('audio', len, w)
    : `<button class="plusTrack" data-act="song">${icon('Plus')}Add a soundtrack</button>`;
  if (S.guide && track() > S.cue) {
    const range = document.createElement('div');
    range.className = 'guideRange';
    range.style.left = (100 * S.cue) / len + '%';
    range.style.width = (100 * Math.min(S.duration, track() - S.cue)) / len + '%';
    $('#wave').append(range);
  }
  captionTrack(len);
  syncExportRangeTimeline();
  $('#runtime').textContent = timecode(playingLength());
  moveNeedle();
}
function moveNeedle() {
  $('#sequence').style.setProperty('--play', (100 * pos) / span() + '%');
  $('#position').textContent = timecode(pos);
  if (playing && zoom > 1) {
    const region = $('#scroll'),
      x = (pos / span()) * region.scrollWidth;
    if (x > region.scrollLeft + region.clientWidth - 5 || x < region.scrollLeft)
      region.scrollLeft = x - 30;
  }
}
function layout() {
  const box = $('#screen'),
    [x, y] = S.ratio.split(':').map(Number),
    r = x / y;
  let w = (fit ? Math.min : Math.max)(box.clientWidth, box.clientHeight * r);
  $('#frame').style.width = w + 'px';
  $('#frame').style.height = w / r + 'px';
  const visibleHeight = Math.min(w / r, box.clientHeight);
  // Keep captions in the visible portion of the image in Fill mode.
  $('#frame').style.setProperty('--cc-visible-bottom', ((w / r - visibleHeight) / 2 + visibleHeight * .06) + 'px');
  $('#frame').style.setProperty('--cc-visible-width', Math.min(w, box.clientWidth) * .89 + 'px');
  $('#frame').style.setProperty('--cc-view-left', (w-Math.min(w,box.clientWidth))/2+'px');
  $('#frame').style.setProperty('--cc-view-top', (w/r-visibleHeight)/2+'px');
  $('#frame').style.setProperty('--cc-view-width', Math.min(w,box.clientWidth)+'px');
  $('#frame').style.setProperty('--cc-view-height', visibleHeight+'px');
}
new ResizeObserver(() => {
  if (S) {
    layout();
    timeline();
  }
}).observe($('#screen'));
function indexAt(t) {
  return findAt(t, S.shots);
}
function sync(force = false) {
  const i = pos >= total()-0.000001 ? -1 : indexAt(pos),
    s = S.shots[i],
    a = s && A[s.id],
    changed = showId !== i + '-' + a?.id + (a?.origin==='burst'?'-'+a.burstFrames:'');
  if (changed || force) {
    showId = i + '-' + a?.id + (a?.origin==='burst'?'-'+a.burstFrames:'');
    still.hidden = a?.kind !== 'image';
    movie.hidden = a?.kind !== 'video';
    $('#frameReference').hidden = !a || a.origin==='timeline-gap';
    const framing = s?.fit === 'cover' ? 'cover' : 'contain';
    $('#frame').dataset.clipFit = framing;
    $('#clipFramingControl').hidden = !a || a.origin === 'timeline-gap';
    $('#clipFraming').value = framing;
    if (!a || movie.hidden) {
      movie.pause();
      if (movie.getAttribute('src')) {
        movie.removeAttribute('src');
        movie.load();
      }
    }
    if (!still.hidden && still.getAttribute('src') !== file(a.id)) still.src = file(a.id);
    $('#modeTag').textContent = a ? 'Shot ' + String(i + 1).padStart(2, '0') : '';
    if (!movie.hidden && movie.getAttribute('src') !== file(a.id)) movie.src = file(a.id);
  }
  if (!movie.hidden) {
    const rate = s.speed || 1;
    const v = playheadSource(s, i);
    if (movie.playbackRate !== rate) movie.playbackRate = rate;
    movie.muted = muted || !!S.song;
    if (force || changed || Math.abs(movie.currentTime - v) > 0.24)
      movie.currentTime = Math.max(0,Math.min(a.duration - (a.burstFps?0.5/a.burstFps:0.025), v));
    if (playing && movie.paused && !movie.ended) movie.play().catch(() => {});
  }
  $('#blank').hidden = playing || (!!a && a.origin!=='timeline-gap');
  syncMusic(force);
  syncCaptions(force || changed);
  moveNeedle();
  if(typeof syncProcedural==='function')syncProcedural();
  if(!playing)imageDirector();
}
function stop() {
  playing = false;
  cancelAnimationFrame(tick);
  movie.pause();
  audio.pause();
  $('.play').innerHTML = icon('Play');
  if(project&&S)imageDirector();
}
function play() {
  if (playing) { stop(); seek(pos); return; }
  if (!playingLength()) return handlers.addShot();
  if (pos >= playingLength() - 0.02) pos = 0;
  base = pos;
  origin = performance.now();
  playing = true;
  $('.play').innerHTML = icon('Pause');
  sync(true);
  function frame(t) {
    if (!playing) return;
    pos = base + Math.max(0, t - origin) / 1000;
    if (pos >= playingLength()) {
      if (loop) {
        base = pos = 0;
        origin = t;
        sync(true);
      } else {
        pos = playingLength();
        stop();
        seek(pos);
        return;
      }
    }
    sync();
    tick = requestAnimationFrame(frame);
  }
  tick = requestAnimationFrame(frame);
}
function seek(value, select = true) {
  pos = clamp(value, 0, span());
  base = pos;
  origin = performance.now();
  if (select) {
    if(imageDirectorMode==='video')imageDirectorMode='selection';
    // A ruler click is a new temporal selection, not an extension of old clip selection.
    multiClips.clear();selectionAnchor=-1;
    selected=lane==='video'?pictureIndexAtHead():findAt(pos,clipsFor(lane));
    if(selected<0&&pictureIndexAtHead()>=0){lane='video';selected=pictureIndexAtHead();}
    highlightClips();
  }
  sync(true);
}
function jump(i) {
  if (!S.shots.length) return;
  lane = 'video';
  selected = clamp(i, 0, S.shots.length - 1);
  seek(startOf(selected));
}
// Set framing without changing the source, time range, audio, or selection.
function setClipFraming(indices, framing) {
  if (!['cover','contain'].includes(framing)) return;
  const clips = indices.map(i=>S.shots[i]).filter(c=>c && A[c.id]?.origin !== 'timeline-gap');
  const changed = clips.filter(c=>(c.fit || 'contain')!==framing);
  if (!changed.length) return;
  stop();
  edit(framing==='cover'?'Fill frame':'Fit entire image',()=>{
    for (const clip of changed) {
      if (framing==='cover') clip.fit='cover';
      else delete clip.fit;
    }
  });
}
$('#clipFraming').onchange = e => {
  const i=pos>=total()-0.000001?-1:indexAt(pos);
  setClipFraming([i],e.target.value);
};
function appendShot(id, framing = A[id]?.origin === 'artwork' ? 'cover' : 'contain') {
  return placeVisualAsset(id, framing);
}
async function soundtrackFromVideo(id, append = false) {
  const video = A[id];
  if (!video || video.kind !== 'video') return;
  if (!video.sound) return tell('This video has no audio track to extract.');
  const pid = project.id;
  await flush();
  tell('Extracting soundtrack from ' + video.name + '…');
  const item = await api('/api/projects/' + pid + '/extract-audio', 'POST', { id });
  if (!project || project.id !== pid) return;
  A[item.id] = item;
  project.assets.unshift(item);
  filter = 'all';
  mediaBin();
  if (append) appendMusic(item.id);
  else setSong(item.id);
  tell('Soundtrack extracted from ' + video.name);
}
function setSong(id) {
  stop();
  if (id && A[id].duration < 0.1) return tell('Choose audio at least 0.1 seconds long.');
  edit(id ? 'Set soundtrack' : 'Removed soundtrack', () => {
    S.music = id ? [{ id, start: 0, duration: Math.min(1200, A[id].duration) }] : [];
    S.cue = 0;
    S.guide = false;
    pos = 0;
    lane = 'audio';
    selected = id ? 0 : -1;
  });
}
function addRef(id, label = 'Added reference') {
  if (S.mode === 'continue' && S.previous === id) return tell('This is already the previous video.');
  if (S.refs.includes(id)) return tell('Already in references.');
  const kind = A[id].kind;
  if (tags().filter((item) => item.a.kind === kind).length >= (kind === 'image' ? 20 : 5))
    return tell('Reference limit reached.');
  edit(label, () => {
    const old = tags();
    S.refs.push(id);
    if (S.guide && kind === 'audio') updateTags(old);
  });
  return true;
}

async function projects() {
  stop();
  await flush();
  let { items } = await api('/api/projects');
  show(
    'Projects',
    `<div class="row"><span class="small">${items.length} projects · ${esc(me.user)}</span><div class="spacer"></div>${action('new', 'New project', 'Plus', 'primary')}</div>
 <div class="gallery">${items.map((p) => `<article>
   <button data-project="${p.id}" title="${esc(p.name)}"><div class="cover">${p.cover ? `<img src="${file(p.cover, true)}" alt="">` : icon('Film')}</div><h3>${esc(p.name)}</h3><small>${p.count} ${p.count === 1 ? 'shot' : 'shots'} · ${when(p.updated)}</small></button>
   <button class="subtle compact" data-act="cloneProject" data-source="${p.id}" aria-label="Duplicate ${esc(p.name)}">${icon('Copy')}Duplicate</button>
 </article>`).join('')}</div>`,
    true,
  );
}
function projectForm(isNew) {
  show(
    isNew ? 'New project' : 'Project settings',
    `<form class="stack" id="naming"><label>Project name<input id="name" maxlength="90" autocomplete="off" placeholder="Name your music video" required value="${isNew ? '' : esc(project.name)}"></label>
 <div class="actions">${isNew ? '' : `<button type="button" class="outline compact" data-act="cloneProject">${icon('Copy')}Duplicate project</button>`}<div class="spacer"></div><button class="primary">${isNew ? 'Create project' : 'Save name'}</button></div></form>
 ${isNew ? '' : '<div class="projectDelete"><button class="subtle danger compact" data-act="deleteProject">Delete project</button></div>'}`,
  );
  $('#name').select();
  $('#naming').onsubmit = async (e) => {
    e.preventDefault();
    const name = $('#name').value.trim();
    if (!name) return;
    try {
      if (isNew) {
        let p = await api('/api/projects', 'POST', { name });
        await openProject(p.id);
      } else {
        project.name = name;
        document.title = name + ' · qbriq.click';
        schedule('Renamed project');
        await flush();
        paint();
        hide();
      }
    } catch (ex) {
      report(ex);
    }
  };
}
async function cloneProject(button) {
  stop();
  const id = button.dataset.source || project.id;
  const typed = !button.dataset.source && $('#name')?.value.trim();
  const path = '/api/projects/' + id + '/clone';
  button.disabled = true;
  let info;
  try {
    await flush();
    info = await api(path);
  } finally {
    button.disabled = false;
  }
  if (!button.isConnected) return;
  const current = id === project.id;
  if (current && info.revision !== project.revision)
    return tell('This project changed in another tab. Reopen it before duplicating.');
  const suggested = typed && typed !== info.name ? typed : info.suggested;
  const fits = info.size <= info.available;
  const mb = (size) => (size / 1048576).toFixed(1) + ' MB';
  show(
    'Duplicate project',
    `<form class="stack" id="cloneForm">
      <div class="cloneSource">${icon('Copy')}<strong>${esc(info.name)}</strong></div>
      <label>New project name<input id="cloneName" maxlength="90" autocomplete="off" required value="${esc(suggested)}"></label>
      <p>The copy includes the timeline, media, references, prompts, saved edits and past render results. Editing or deleting either project leaves the other intact.</p>
      ${info.running ? '<div class="note">The current render will finish in the original project only.</div>' : ''}
      <div class="cloneSize">${info.count} media ${info.count === 1 ? 'file' : 'files'} · ${mb(info.size)} to copy · ${mb(info.available)} available</div>
      <div class="err" role="alert" id="cloneError" ${fits ? 'hidden' : ''}>Insufficient workspace storage for this copy.</div>
      <div class="actions"><button type="button" class="subtle" data-act="close">Cancel</button>
        <button class="primary" type="submit" ${fits ? '' : 'disabled'}>${icon('Copy')}Duplicate &amp; open</button>
      </div>
    </form>`,
  );
  const form = $('#cloneForm'), input = $('#cloneName'), error = $('#cloneError');
  const submit = form.querySelector('[type=submit]');
  input.focus();
  input.select();
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (submit.disabled) return;
    const name = input.value.trim();
    if (!name) return input.focus();
    error.hidden = true;
    input.readOnly = true;
    submit.disabled = true;
    submit.innerHTML = icon('LoaderCircle', 'spin') + 'Copying…';
    form.querySelector('[data-act=close]').textContent = 'Close';
    let copy;
    try {
      await flush();
      copy = await api(path, 'POST', { name, revision: info.revision });
      let warning = '';
      try {
        const scene = localStorage.getItem(stageKey(id));
        if (scene) localStorage.setItem(stageKey(copy.id), scene);
      } catch {
        warning = ' Browser storage could not copy the saved 3D scene.';
      }
      if (!form.isConnected) return tell('Copy ready in Projects.' + warning);
      await openProject(copy.id, current);
      tell('Editing “' + name + '”.' + warning);
    } catch (ex) {
      const message = copy ? 'Copy saved. Open it from Projects.' : ex.message;
      if (!form.isConnected) return tell(message);
      error.textContent = message;
      error.hidden = false;
      if (copy) {
        submit.hidden = true;
      } else {
        submit.innerHTML = icon('Copy') + 'Duplicate &amp; open';
        submit.disabled = false;
        input.readOnly = false;
        form.querySelector('[data-act=close]').textContent = 'Cancel';
      }
    }
  };
}
function providerResult(el, result, elapsed, billing = false) {
  const status = result.state === 'ok' ? 'accent' : result.state === 'limited' ? 'providerWarning' : 'danger';
  const fmt = n => Number(n).toLocaleString();
  const rate = result.rateLimits || {};
  const rateRows = ['tokens', 'requests'].map(unit => {
    const remaining = rate['x-ratelimit-remaining-' + unit], limit = rate['x-ratelimit-limit-' + unit];
    return remaining != null || limit != null
      ? '<div>' + esc(unit[0].toUpperCase()+unit.slice(1)) + ': ' + (remaining != null ? fmt(remaining) + ' remaining' : 'Remaining unavailable') + (limit != null ? ' / ' + fmt(limit) + ' limit' : '') + '</div>' : '';
  }).join('');
  const account = result.account;
  el.hidden = false;
  el.innerHTML = `<strong class="${status}">${esc(result.message || 'Connection check failed.')}</strong>
    <p class="small">${result.source === 'entered' ? 'Entered key (not saved)' : 'Saved key'} · ${elapsed.toFixed(1)} s</p>
    ${(result.checks || []).map(c => `<div class="providerCheck"><span class="${c.ok ? 'accent' : 'danger'}">${c.ok ? '✓' : '✕'}</span><span>${esc(c.label)}${c.http != null ? ' · HTTP ' + esc(c.http) : ''}${!c.ok ? '<small>' + esc(c.message) + '</small>' : ''}</span></div>`).join('')}
    ${billing && result.creditCents != null ? `<div class="providerBalance"><strong>${esc(new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(result.creditCents/100))}</strong><span>Prepaid credits</span></div>${result.ledgerCents > 0 ? '<p>Signed ledger has a positive balance (not available credit).</p>' : ''}` : ''}
    ${result.usage ? `<div>${Object.entries(result.usage).map(([k,v])=>`<p>${esc(({input_tokens:"Text input tokens",output_tokens:"Text output tokens",images:"Images",costUSD:"Organization cost (USD)"})[k]||k)}: ${esc(String(v))}</p>`).join('')}</div>` : ''}
    ${account ? `<p>Key: ${account.keyBlocked ? 'Blocked' : account.keyDisabled ? 'Disabled' : 'Enabled'} · Team: ${account.teamBlocked ? 'Blocked' : 'Enabled'}</p>` : ''}
    ${!billing && result.modelCount ? `<details class="providerModels"><summary>${fmt(result.modelCount)} models returned</summary><ul>${[...result.models].sort((a,b)=>Number(/image|video|muse|grok/i.test(b))-Number(/image|video|muse|grok/i.test(a)) || a.localeCompare(b)).map(m=>'<li>'+esc(m)+'</li>').join('')}</ul></details>` : ''}
    ${!billing && rateRows ? '<div class="providerRates"><strong>Current rate-limit window</strong>' + rateRows + '<small>Rate limits are not account credits.</small></div>' : !billing ? '<p class="small">Rate-limit headers not returned.</p>' : ''}`;
}
function wireProviderTest(provider, inputId, saved) {
  const input = $(inputId), button = $('#' + provider + 'Test'), result = $('#' + provider + 'TestResult');
  const management = provider === 'meta' ? null : $('#' + provider + 'ManagementKey');
  const balanceButton = management ? $('#' + provider + 'BalanceTest') : null;
  const balanceResult = management ? $('#' + provider + 'BalanceResult') : null;
  let revision = 0, busy = false, billingBusy = false;
  const refresh = () => {
    button.disabled = busy || (!providerSaved(provider) && !input.value.trim());
    if(balanceButton) balanceButton.disabled = billingBusy || (provider === 'xai' && !providerSaved(provider) && !input.value.trim()) || !management.value.trim();
  };
  input.addEventListener('input', () => {
    revision++;
    result.hidden = true; result.replaceChildren();
    if(balanceResult){balanceResult.hidden = true; balanceResult.replaceChildren();}
    refresh();
  });
  async function run(billing) {
    const token = input.value.trim(), rev = revision, start = performance.now();
    const target = billing ? balanceResult : result, control = billing ? balanceButton : button;
    const original = control.textContent;
    const payload = {token};
    if(billing) {
      payload.managementKey = management.value.trim();
      management.value = '';
      billingBusy = true;
    } else busy = true;
    refresh();
    control.textContent = billing ? 'Checking…' : 'Testing…';
    target.hidden = false;
    target.textContent = billing ? 'Checking provider usage / billing…' : 'Contacting provider…';
    try {
      const response = await api('/api/keys/' + provider + (billing ? (provider === 'openai' ? '/usage' : '/balance') : '/test'), 'POST', payload);
      if(target.isConnected && modal.open && revision === rev && input.value.trim() === token)
        providerResult(target,response,(performance.now()-start)/1000,billing);
    } catch(e) {
      if(target.isConnected && modal.open && revision === rev && input.value.trim() === token) {
        target.innerHTML = '<strong class="danger">'+esc(e.message || 'Connection check failed.')+'</strong>';
      }
    } finally {
      delete payload.managementKey;
      if(billing) billingBusy = false; else busy = false;
      control.textContent = original;
      refresh();
    }
  }
  button.onclick = () => run(false);
  if(management) {
    management.addEventListener('input', refresh);
    balanceButton.onclick = () => run(true);
    management.addEventListener('keydown', e => { if(e.key === 'Enter') {e.preventDefault(); if(!balanceButton.disabled) balanceButton.click();} });
  }
  refresh();
}
async function settings(activeProvider = null) {
  me = await api('/api/me');
  storageDisplay();
  show(
    'Workspace',
    `<div class="workspaceCompact"><div class="row"><div class="avatar">${esc(me.user.slice(0, 1).toUpperCase())}</div><strong>${esc(me.user)}</strong><div class="spacer"></div>${action('logout', me.user === 'local' ? 'Switch account' : 'Sign out', 'LogOut', 'subtle')}</div>
 <div class="workspaceStorage stack">
 <div class="row"><strong>Media storage</strong><div class="spacer"></div><span class="small">v${esc(me.version)}</span></div>
 <div class="row"><span>${storageFormat(me.used)} used of ${storageFormat(me.limit)}</span><div class="spacer"></div><span>${Math.round(me.used/me.limit*100)}%</span></div>
 <div class="storageMeter ${me.used>=me.limit?'storageFull':''}"><b style="width:${Math.min(100,100*me.used/me.limit)}%"></b></div>
 ${me.retained?`<p>Retained MP4 awaiting import or download: <strong>${storageFormat(me.retained)}</strong>. Open Render Jobs.</p>`:''}
 
 ${Number.isFinite(me.diskFree)?`<p>Physical disk: <strong>${storageFormat(me.diskFree)} free</strong> on the data volume.</p>`:''}
 ${me.diskLow?'<p class="danger">Physical disk space is low. Free disk space before importing or rendering.</p>':''}
 ${me.used>=me.limit?'<p class="danger">Workspace quota reached. Increase the local quota if disk space permits, or contact the server operator.</p>':''}
 
 </div>
 ${me.videoAcceleration?`<div class="row"><strong>Video processing</strong><div class="spacer"></div><span class="small">${esc(me.videoAcceleration.label)}</span></div>`:''}
 <div class="row"><strong>API providers</strong><div class="spacer"></div><span class="small">Encrypted keys</span></div>
 ${[
 {id:'meta',name:'Meta',form:'keyForm',input:'key',saved:me.hasKey,remove:'id="forgetMetaKey"',usage:'https://dev.meta.ai/',billing:'https://dev.meta.ai/'},
 {id:'xai',name:'xAI / Grok',form:'xaiKeyForm',input:'xaiKey',saved:me.hasXaiKey,remove:'id="forgetXaiKey"',usage:'https://console.x.ai/',billing:'https://console.x.ai/'},
 {id:'openai',name:'OpenAI',form:'openaiKeyForm',input:'openaiKey',saved:me.hasOpenaiKey,remove:'id="forgetOpenaiKey"',usage:'https://platform.openai.com/usage',billing:'https://platform.openai.com/settings/organization/billing/overview'}
 ].map(p=>`<details class="providerCard"><summary><strong>${p.name}</strong><span class="${p.saved?'accent':'faint'}">${p.saved?'Key saved':'Not connected'}</span></summary>
 <form id="${p.form}" class="stack"><input aria-label="${p.name} API key" type="password" id="${p.input}" required autocomplete="off" placeholder="${p.saved?'Replace saved key':'Paste API key'}">
 <div class="providerToolbar"><button type="button" class="outline" id="${p.id}Test">Test key</button><button class="primary">Save key</button><button type="button" class="subtle danger" ${p.remove} ${p.saved?'':'hidden'}>Remove</button></div>
 <div id="${p.id}TestResult" class="providerResult" hidden role="status" aria-live="polite"></div>
 <div class="providerLinks"><a href="${p.usage}" target="_blank" rel="noopener noreferrer">${p.usage===p.billing?'Usage & billing ↗':'Usage ↗'}</a>${p.usage!==p.billing?`<a href="${p.billing}" target="_blank" rel="noopener noreferrer">Billing ↗</a>`:''}</div>
 ${p.id==='meta'?'':`<details class="providerBilling"><summary>${p.id==='xai'?'Check credits':'Check organization usage'}</summary><p class="small">${p.id==='xai'?'Requires a Management API key.':'Requires an Admin API key. Reports seven complete UTC days; remaining credits are in Billing.'} Never saved.</p><div class="providerManagement"><input aria-label="${p.id==='xai'?'Management':'Admin'} API key" placeholder="${p.id==='xai'?'Management':'Admin'} key" type="password" id="${p.id}ManagementKey" autocomplete="off"><button type="button" class="outline" id="${p.id}BalanceTest">Check</button></div><div id="${p.id}BalanceResult" class="providerResult" hidden role="status" aria-live="polite"></div></details>`}</form></details>`).join('')}</div>`,
  );
  const cards = [...body.querySelectorAll('.providerCard')];
  if (activeProvider && ['meta','xai','openai'].includes(activeProvider)) cards[['meta','xai','openai'].indexOf(activeProvider)].open = true;
  cards.forEach(card => card.addEventListener('toggle', () => { if(card.open) cards.forEach(other => { if(other !== card) other.open = false; }); }));
  for (const [provider, selector] of Object.entries({meta:'#key',xai:'#xaiKey',openai:'#openaiKey'})) {
    const input = $(selector), form = input.form;
    wireProviderTest(provider, selector, providerSaved(provider));
    form.onsubmit = e => { e.preventDefault(); updateProviderKey(provider, input.value.trim(), form).catch(report); };
    form.querySelector('.providerToolbar .danger').onclick = () => updateProviderKey(provider, '', form).catch(report);
  }
}
const providerFields = {meta:['/api/key','hasKey'],xai:['/api/xai-key','hasXaiKey'],openai:['/api/openai-key','hasOpenaiKey']};
function providerSaved(provider) { return !!me[providerFields[provider][1]]; }
async function updateProviderKey(provider, token, form) {
  if (!form || form.dataset.saving) return;
  const [path, field] = providerFields[provider];
  const input = form.querySelector('input'), save = form.querySelector('button.primary'), remove = form.querySelector('.providerToolbar .danger');
  form.dataset.saving = '1';
  save.disabled = remove.disabled = input.disabled = true;
  try {
    const started=performance.now();
    if(provider==='openai'&&token){
      const result=$('#openaiTestResult');result.hidden=false;result.textContent='Verifying OpenAI key (no generation)…';
    }
    const response=await api(path, 'PUT', {token,...(provider==='openai'&&token?{validate:true}:{})});
    me[field] = response[field];
    if (!form.isConnected || !modal.open) return;
    const saved = providerSaved(provider);
    const status = form.closest('.providerCard').querySelector('summary span');
    status.textContent = saved ? 'Key saved' : 'Not connected';
    status.className = saved ? 'accent' : 'faint';
    input.value = '';
    input.placeholder = saved ? 'Replace saved key' : 'Paste API key';
    remove.hidden = !saved;
    input.dispatchEvent(new Event('input'));
    if(response.validation){
      providerResult($('#openaiTestResult'),{...response.validation,source:'saved'},(performance.now()-started)/1000);
      status.textContent=response.validation.state==='ok'?'Key verified':'Key saved · unverified';
    }
    tell(token ? (response.validation?.state==='ok'?'Key saved and verified.':response.validation?'Key saved; model access not verified.':'Key saved.') : 'Key removed.');
  } catch(e) {
    if(provider==='openai'&&form.isConnected&&modal.open){
      const result=$('#openaiTestResult');result.hidden=false;result.textContent=e.message;
      return;
    }
    throw e;
  } finally {
    delete form.dataset.saving;
    save.disabled = remove.disabled = input.disabled = false;
  }
}
function timelineReference() {
  stop();
  const available = timelineFrames(), min = 96;
  if (available < min)
    return tell('Add at least four seconds of picture to the timeline.');
  const other = S.refs.filter((id) => A[id].kind === 'video');
  if (other.length >= 5 && !S.timelineRef) return tell('Reference video limit reached.');
  const otherSeconds = other.reduce((n, id) => n + A[id].duration, 0) +
    (S.mode === 'continue' && S.previous ? A[S.previous].duration : 0);
  const maximum = Math.min(available, Math.floor((30 - otherSeconds) * 24 + .00001));
  if (maximum < min) return tell('Remove or shorten another video reference to leave at least four seconds.');
  const length = Math.min(maximum, S.timelineRef?.frames || maximum);
  const start = clamp(S.timelineRef?.start ?? 0, 0, available - length);
  show('Use timeline as reference', `<form id="timelineRefForm" class="stack">
    <p>Send the edited picture and its soundtrack as one video. Studio prepares it automatically when you generate.</p>
    <div class="row"><label>Start on timeline (s)<input id="timelineRefStart" type="number" min="0" step="any" value="${frameSeconds(start)}" required></label>
      <label>Length (s)<input id="timelineRefLength" type="number" min="4" max="${frameSeconds(maximum)}" step="any" value="${frameSeconds(length)}" required></label></div>
    <div class="row"><button type="button" class="outline compact" id="timelineRefPlayhead">From playhead</button>
      <button type="button" class="outline compact" id="timelineRefFull">${maximum === available ? 'Entire timeline' : 'Maximum range'}</button></div>
    <div id="timelineRefSummary" class="note"></div>
    <div class="actions"><button type="button" data-act="close" class="subtle">Cancel</button>
      <button type="submit" class="primary">${icon('Film')}${S.timelineRef ? 'Update range' : 'Attach timeline'}</button></div></form>`);
  const first = $('#timelineRefStart'), size = $('#timelineRefLength'), summary = $('#timelineRefSummary');
  const form = $('#timelineRefForm'), submit = form.querySelector('[type=submit]');
  function range() {
    const start = Math.round(first.valueAsNumber * 24), frames = Math.round(size.valueAsNumber * 24);
    return { start, frames };
  }
  function refresh() {
    const { start, frames } = range();
    const ok = Number.isFinite(start) && Number.isFinite(frames) && start >= 0 && frames >= min &&
      frames <= maximum && start + frames <= available;
    submit.disabled = !ok;
    summary.classList.toggle('err', !ok);
    summary.textContent = ok ? frameSeconds(start) + '–' + frameSeconds(start + frames) +
      ' s on the timeline · ' + frameSeconds(frames) + ' s input · ' + S.duration +
      ' s output. The reference keeps this range if output duration changes.' :
      'Choose a range of 4–' + frameSeconds(maximum) + ' s inside the ' + frameSeconds(available) + ' s picture timeline.';
    return ok;
  }
  first.oninput = size.oninput = refresh;
  $('#timelineRefPlayhead').onclick = () => {
    first.value = frameSeconds(clamp(Math.round(pos * 24), 0, Math.max(0, available - (range().frames || min))));
    refresh();
  };
  $('#timelineRefFull').onclick = () => { first.value = '0'; size.value = frameSeconds(maximum); refresh(); };
  form.onsubmit = (e) => {
    e.preventDefault();
    if (!refresh()) return;
    const cut = range();
    hide();
    edit('Attached timeline reference', () => {
      const old = tags();
      S.timelineRef = cut;
      updateTags(old);
    });
    tell('Timeline attached as @Video1');
  };
  refresh();
}
function picker(mode, replaceId = null) {
  stop();
  const list = project.assets.filter((a) =>
    ['song', 'addMusic'].includes(mode)
      ? a.kind === 'audio' || (a.kind === 'video' && a.sound)
      : mode === 'previous'
        ? a.kind === 'video'
        : mode === 'shot'
          ? a.kind !== 'audio'
          : true,
  );
  let title = {
    song: 'Soundtrack',
    previous: 'Continue from video',
    ref: 'Add references',
    replace: 'Replace reference',
    addMusic: 'Add audio clip',
    shot: 'Add to timeline',
  }[mode];
  show(
    title,
    `<div class="row"><p>${mode === 'ref' ? 'Select media or import your own images, video or audio.' : mode === 'replace' ? 'Choose a replacement or import a file.' : mode === 'song' ? 'Select an audio file or a video with sound. Video audio will be extracted automatically.' : 'Select media or import a file.'}</p><div class="spacer"></div>${action('pickImport', 'Import', 'Upload')}</div>
 ${mode === 'ref' ? `<div class="actions">${action('timelineReference', S.timelineRef ? 'Adjust timeline reference' : 'Use timeline as reference', 'Film', 'outline')}</div>` : ''}
 ${mode === 'song' && S.song ? `<div class="actions">${action('moreMusic', 'Append audio clip', 'Plus')}${action('noSong', 'Remove track', '', 'subtle danger')}</div>` : ''}
 ${mode === 'song' && S.music.length === 1 ? `<audio controls src="${file(S.song)}"></audio><div class="row"><label>Start in song (seconds)<input id="offset" type="number" min="0" step="0.01" value="${S.offset}"></label>${action('offset', 'Apply')}</div>` : ''}
 <div class="choices">${list.map((a) => `<button class="pick ${(mode === 'ref' ? S.refs.includes(a.id) : S[mode] === a.id) ? 'on' : ''}" data-pick="${a.id}">${tile(a)}</button>`).join('')}</div>
 <div class="actions">${action('close', 'Done', '', 'primary')}</div>`,
    true,
  );
  picking = mode;
  replacement = replaceId;
}
function pick(id, mode) {
  if (mode === 'replace') {
    hide();
    return replaceRef(replacement, id);
  }
  if (mode === 'addMusic') {
    hide();
    return A[id].kind === 'video' ? soundtrackFromVideo(id, true).catch(report) : appendMusic(id);
  }
  if (mode === 'ref') {
    if (S.refs.includes(id)) removeRef(id);
    else addRef(id);
    const b = $('[data-pick="' + id + '"]');
    if (b) b.classList.toggle('on', S.refs.includes(id));
    return;
  }
  hide();
  if (mode === 'shot') appendShot(id);
  if (mode === 'song') {
    if (A[id].kind === 'video') soundtrackFromVideo(id).catch(report);
    else setSong(id);
  }
  if (mode === 'previous')
    edit('Selected previous video', () => {
      const old = tags();
      S.mode = 'continue';
      S.previous = id;
      S.refs = S.refs.filter((i) => i !== id);
      updateTags(old);
    });
}
function inspect(id) {
  stop();
  const a = A[id];
  if (!a) return;
  const kind = a.kind,
    content =
      kind === 'image'
        ? `<img class="previewMedia" src="${file(id)}" alt="">`
        : `<${kind} class="previewMedia" controls playsinline src="${file(id)}"></${kind}>`;
  show(
    a.name,
    `${content}${
      kind === 'video'
        ? `<div class="row frameTools">
  <button class="icon" data-act="prevFrame" title="Previous frame · ←">${icon('ChevronLeft')}</button>
  <output id="assetPosition"></output>
  <button class="icon" data-act="nextFrame" title="Next frame · →">${icon('ChevronRight')}</button>
  <div class="spacer"></div>
  <button class="outline compact" data-act="assetFrame" title="Use frame as reference · Shift F">${icon('ImagePlus')}Use frame as reference</button>
 </div>`
        : ''
    }<div class="row"><small>${a.width ? a.width + ' × ' + a.height + ' · ' : ''}${a.duration ? timecode(a.duration) + ' · ' : ''}${esc(a.origin)}</small><div class="spacer"></div>
 <a href="/api/media/${id}?download" class="subtle" download>${icon('Download')}Download</a></div>
 <div class="actions">${action('assetRef', S.refs.includes(id) ? 'Remove reference' : kind === 'video' ? 'Use full video as reference' : 'Use as reference', 'AtSign')}
 ${kind === 'video' && a.duration >= 4 ? action('assetCut', 'Extract clip', 'Scissors') : ''}
 ${kind === 'video' ? action('assetPrevious', 'Continue', 'SkipForward') + action('assetEdit', 'Edit', 'Pencil') : ''}
 ${kind === 'audio' ? action('assetSong', 'Use as soundtrack', 'Music2', 'primary') : action('assetShot', 'Add to timeline', 'Plus', 'primary')}</div>`,
    true,
  );
  body.dataset.asset = id;
  if (kind === 'video') {
    const video = $('#body video.previewMedia');
    const label = $('#assetPosition');
    const update = () => (label.textContent = frameClock(video.currentTime, a.duration));
    video.ontimeupdate = video.onseeked = update;
    update();
  }
}
let uploadFor = null;
function browse(mode) {
  uploadFor = mode;
  const input = $('#upload');
  input.accept = ['song', 'addMusic'].includes(mode)
    ? 'audio/*,video/*'
    : mode === 'previous'
      ? 'video/*'
      : mode === 'shot'
        ? 'video/*,image/*'
        : 'image/*,audio/*,video/*';
  input.multiple = !['previous', 'song', 'replace'].includes(mode);
  input.value = '';
  input.click();
}
function uploadWithProgress(pid, file, note) {
  return new Promise((resolve, reject) => {
    const token = uid(), base = '/api/projects/' + pid;
    const xhr = new XMLHttpRequest(), form = new FormData();
    form.append('file', file);
    const start = Date.now();
    let stage = 'Uploading 0%', sent = false, finished = false, polling = false;
    const show = () => { note.textContent = file.name + ' — ' + stage + ' · ' + Math.floor((Date.now()-start)/1000) + 's'; };
    const timer = setInterval(async () => {
      show();
      if (!sent || polling || finished) return;
      polling = true;
      try {
        const r = await api(base + '/media-progress/' + token);
        if (!finished) { stage = r.stage; show(); }
      } catch (_) { /* upload response remains authoritative */ }
      finally { polling = false; }
    }, 1000);
    const finish = (error, item) => {
      finished = true; clearInterval(timer);
      if (error) reject(Error(error)); else resolve(item);
    };
    xhr.open('POST', base + '/media?token=' + token);
    xhr.setRequestHeader('X-Qbriq', 'studio');
    xhr.timeout = 900000;
    xhr.upload.onprogress = e => { if (e.lengthComputable) stage = 'Uploading ' + Math.round(e.loaded/e.total*100) + '%'; show(); };
    xhr.upload.onload = () => { sent = true; stage = 'Waiting for server processing'; show(); };
    xhr.onload = () => {
      let data; try { data = JSON.parse(xhr.responseText); } catch (_) {}
      if (xhr.status >= 200 && xhr.status < 300 && data?.id) finish(null, data);
      else finish(data?.error || 'Import failed (HTTP ' + xhr.status + '). Check server logs.');
    };
    xhr.onerror = () => finish('Network connection lost during import. Check the library before retrying.');
    xhr.ontimeout = () => finish('Import response timed out. Check the library before retrying.');
    xhr.onabort = () => finish('Import interrupted.');
    show(); xhr.send(form);
  });
}
async function uploadFiles(files, mode = null) {
  if (!files.length) return;
  const pid = project.id,
    oldRef = replacement,
    ids = [];
  await flush();
  const note = $('#uploadNote');
  note.hidden = false;
  try {
    for (const f of files) {
      note.textContent = 'Importing ' + f.name + '…';
      const item = await uploadWithProgress(pid, f, note);
      if (pid !== project.id) continue;
      A[item.id] = item;
      project.assets.unshift(item);
      ids.push(item.id);
      filter = 'all';
      mediaBin();
      if (mode === 'ref') addRef(item.id);
      else if (mode === 'replace') replaceRef(oldRef, item.id);
      else if (mode === 'addMusic' && item.kind === 'audio') appendMusic(item.id);
      else if (mode === 'addMusic' && item.kind === 'video') await soundtrackFromVideo(item.id, true);
      else if (mode === 'shot' && item.kind !== 'audio') appendShot(item.id);
      else if (mode === 'song' && item.kind === 'audio') setSong(item.id);
      else if (mode === 'song' && item.kind === 'video') await soundtrackFromVideo(item.id);
      else if (mode === 'previous' && item.kind === 'video') pick(item.id, mode);
      else if (mode == null && item.kind === 'audio' && !S.song) setSong(item.id);
    }
    if (ids.length && mode !== 'replace')
      tell(ids.length === 1 ? 'Added ' + A[ids[0]].name : 'Imported ' + ids.length + ' files');
    return ids;
  } catch (e) {
    note.textContent = 'Import failed: ' + e.message;
    throw e;
  } finally {
    if (!note.textContent.startsWith('Import failed:')) note.hidden = true;
    refreshStorage();
  }
}
$('#upload').onchange = (e) => {
  const files = Array.from(e.target.files);
  if (files.length) hide();
  uploadFiles(files, uploadFor).catch(report);
};
async function historyPanel(before) {
  await flush();
  const r = await api(endpoint('/history') + (before ? '?before=' + before : ''));
  if (!before)
    show(
      'History',
      `<div class="row"><p>Restore a saved edit or reuse its prompt.</p><div class="spacer"></div>${action('jobs', 'Jobs', 'Film')}</div><div id="events" class="stack"></div>`,
      true,
    );
  if (!$('#events')) return;
  $('#moreHistory')?.remove();
  $('#events').insertAdjacentHTML(
    'beforeend',
    r.items
      .map(
        (
          row,
        ) => `<div class="event"><div class="row"><h3>${esc(row.label)}</h3><div class="spacer"></div><small>${when(row.created)}</small></div>
 ${row.prompt ? `<p>${esc(row.prompt)}</p>` : ''}${row.restorable ? `<div class="actions">${row.prompt ? `<button class="subtle" data-prompt="${row.id}">Use prompt</button>` : ''}<button class="outline compact" data-restore="${row.id}">Restore edit</button></div>` : ''}</div>`,
      )
      .join('') +
      (r.items.length === 60
        ? `<button class="outline" id="moreHistory" data-more="${r.items.at(-1).id}">Older edits</button>`
        : ''),
  );
}
function jobModelLabel(job) {
  if (!job) return '';
  if (job.kind === 'storyboard') return job.model ? (storyModels[job.model] || job.model) : 'Storyboard';
  if (job.kind === 'muse') return 'Muse Video 2 · Meta';
  if (job.kind === 'burst') return 'DreamShaper 7 LCM · Local burst';
  if (job.kind === 'procedural') return 'Procedural FX · local';
  if (job.kind === 'align') return 'Muse Spark · Meta';
  if (job.kind === 'caption') return job.engine === 'whisper' ? 'Local Whisper' : job.engine === 'meta' ? 'Muse Voice · Meta' : 'Caption engine unknown';
  return '';
}
function jobStatusLabel(job) {
  if (job.kind === 'caption' && job.captionTotal > 0) {
    return `${job.captionParts || 0}/${job.captionTotal} · ${job.captionCount || 0} captions${job.status === 'failed' ? ' · Failed' : job.status === 'completed' ? ' · Ready' : ''}`;
  }
  return job.status === 'completed' ? 'Results' : job.status === 'failed' ? 'Job failed' : (job.message || 'Processing');
}
function jobsUI() {
  const running = activeJob(),
    latest = running || project.jobs[0];
  $('#progress').hidden = !running;
  if (running)
    $('#progress').innerHTML =
      icon('LoaderCircle', 'spin') + esc([jobModelLabel(running), running.message || 'Waiting for worker'].filter(Boolean).join(' · '));
  $('#jobLink').hidden = !latest;
  if (latest) {
    $('#jobLink').title = [jobModelLabel(latest), latest.message || latest.status].filter(Boolean).join(' · ');
    $('#jobLink').innerHTML =
      icon(
        running ? 'LoaderCircle' : latest.status === 'completed' ? 'Check' : 'TriangleAlert',
        running ? 'spin' : '',
      ) + '<span>' + esc([jobModelLabel(latest), jobStatusLabel(latest)].filter(Boolean).join(' · ')) + '</span>';
  }
  $('#make').disabled = !!running;
  updateImageDirectorJob();
  if(typeof burstJobUI==='function')burstJobUI();
}
function exportRecoveryActions(j) {
  if(j.kind!=='export'||j.status!=='failed')return '';
  const retry=`<button class="outline" data-act="retryExport" data-job="${j.id}" ${activeJob()?'disabled':''}>${j.retained?'Retry saving':'Retry export'}</button>`;
  if(!j.retained)return `<div class="actions">${retry}</div>`;
  return `<p class="small">Finished MP4 retained · ${storageFormat(j.retained)}. Download or retry saving without rendering again.</p>
    <div class="actions"><button class="subtle danger" data-act="discardExport" data-job="${j.id}">Remove retained copy</button>${retry}<a class="primary" href="${endpoint('/jobs/'+j.id+'/download')}" download>${icon('Download')}Download MP4</a></div>`;
}
function jobPanel() {
  show(
    'Render jobs',
    project.jobs
      .map(
        (
          j,
        ) => `<div class="event"><div class="row">${j.output ? `<img src="${file(j.output, true)}" alt="">` : ''}<h3>${esc(storyboardJobName(j))}</h3><div class="spacer"></div><small>${when(j.created)}</small></div>
 ${j.kind === 'muse' ? `<p>${esc(j.prompt)}</p>` : ''}
 ${jobModelLabel(j) ? `<small>${esc(jobModelLabel(j))}</small>` : ''}<div class="${j.status === 'failed' ? 'err' : 'accent'}">${esc(j.kind==='export'&&j.message==='Storage full. If generated, retrieve the original in Meta.'?'Previous export could not be saved because the workspace quota was exceeded. Retry the original export.':j.message || j.status)}</div>
 ${j.remote ? `<small>${esc(j.remote)}</small>` : ''}
 ${j.kind==='burst'? `<div class="actions">${!['completed','failed'].includes(j.status)?`<button class="outline" data-act="burstStop" data-job="${j.id}" ${j.cancel_requested?'disabled':''}>${j.cancel_requested?'Stopping…':'Stop & keep frames'}</button>`:''}${j.output?`<button class="outline" data-act="burstJob" data-job="${j.id}">Place latest video</button>${download(j.output)}`:''}${j.status==='failed'&&j.burstGenerated>j.burstPublished?`<button class="outline" data-act="burstFinalize" data-job="${j.id}">Finalize saved frames</button>`:''}</div>`:storyboardKinds.includes(j.kind) ? `<div class="actions"><button class="outline" data-act="storyboardJob" data-job="${j.id}">${j.kind==='storyboard'?'Open storyboard':'Review captions'}</button></div>` : j.output ? `<div class="actions"><button data-item="${j.output}" class="outline">Preview</button>${j.kind==='procedural'?`<button class="outline" data-act="proceduralJob" data-job="${j.id}">Place at saved range</button>`:''}${download(j.output)}</div>` : exportRecoveryActions(j)}</div>`,
      )
      .join('') || '<p>Generated shots and exports will appear here.</p>',
    true,
  );
  body.dataset.jobs = 'open';
  cleanup = () => delete body.dataset.jobs;
}
function planPoll() {
  clearTimeout(pollTimer);
  const job = activeJob();
  if (job || pending.size || (typeof burstRun!=='undefined'&&burstRun?.project===project) || (typeof liveStoryboard!=='undefined'&&liveStoryboard?.kind==='ai'&&liveStoryboard.project===project)) pollTimer = setTimeout(poll, Math.min(60000,(job?.kind === 'muse' ? 10000 : 2200)*2**Math.min(5,pollFailures)));
  else pollFailures=0;
}
async function poll() {
  clearTimeout(pollTimer);
  const current = project;
  if(poll.current===current){planPoll();return;}
  poll.current=current;
  try {
    const list = (await api(endpoint('/jobs'))).items;
    if (current !== project) return;
    pollFailures=0;
    const finished = list.find(
      (j) =>
        (j.status === 'completed' || j.status === 'failed') &&
        (pending.has(j.id) || project.jobs.some((old) => old.id === j.id && old.status !== j.status)),
    );
    if (list.some((j) => j.output && !A[j.output])) {
      const fresh = await api(endpoint());
      if (current !== project) return;
      project.assets = fresh.assets;
      A = Object.fromEntries(fresh.assets.map((a) => [a.id, a]));
      filter = 'all';
      mediaBin();
    }
    const changed = JSON.stringify(project.jobs) !== JSON.stringify(list);
    project.jobs = list;
    if (changed) jobsUI();
    if(typeof burstPoll==='function'){
      await burstPoll(list,finished);
      if(current!==project)return;
      if(finished?.kind==='burst'){pending.delete(finished.id);refreshStorage();return;}
    }
    const live=typeof liveStoryboard!=='undefined'?liveStoryboard:null;
    if(live?.kind==='ai'&&live.project===current){
      await pollLiveStoryboard(live,list);
      if(current!==project)return;
      if(finished?.id===live.id){
        pending.delete(finished.id);refreshStorage();
        // Live results stay in the editor, including partial/failed results.
        return;
      }
    }
    if (finished) {
      pending.delete(finished.id);
      refreshStorage();
      if(finished.kind==='procedural'){
        if(finished.status==='completed'){
          try{
            const result=await api(endpoint('/jobs/'+finished.id+'/procedural'));
            if(current!==project)return;
            if((!modal.open||body.dataset.jobs)&&!trimDrag&&!deriving&&await placeProcedural(result)){planPoll();return;}
            tell('Procedural clip saved in Media. Open Jobs if the timeline changed or was busy.');
          }catch(e){if(current===project)report(e);}
        }else tell(finished.message||'Procedural rendering failed. Open Jobs for details.');
        planPoll();return;
      }
      if (storyboardKinds.includes(finished.kind)) {
        if(finished.kind==='storyboard'&&finished.status==='completed'){
          let result;
          try{result=await api(endpoint('/jobs/'+finished.id+'/storyboard'));}
          catch(e){if(current===project)tell('Image saved in Media. Open Results to recover placement.');planPoll();return;}
          if(current!==project)return;
          if(result.plan?.[0]?.clipImage||result.plan?.[0]?.playheadImage){
            // Single-image work belongs in the editor, not a storyboard results popup.
            if((!modal.open||body.dataset.jobs)&&!deriving&&!trimDrag){
              try{
                if(await placeDirectImage(result)){planPoll();return;}
              }catch(e){report(e);}
            }
            tell('Generated image saved in Media. Open Results if the timeline changed or was busy.');
            planPoll();return;
          }
        }
        if ((!modal.open || body.dataset.jobs) && !playing && !deriving && !trimDrag &&
            document.activeElement !== $('#prompt')) {
          await storyboardPanel(finished.id);
        } else tell(finished.status === 'completed' ? (finished.kind==='storyboard'?'Storyboard results ready. Open Results.':'Captions ready. Open Results to review and apply.') : 'Job stopped. Open Results for details.');
      } else if (!modal.open || body.dataset.jobs) {
        if (
          finished.output &&
          (document.activeElement === $('#prompt') || playing || trimDrag || deriving)
        )
          tell('Ready in Media');
        else if (finished.output) inspect(finished.output);
        else jobPanel();
      } else tell(finished.output ? 'Ready in Media' : 'Job failed. Open Jobs for details.');
    } else if (changed && body.dataset.jobs && activeJob()) jobPanel();
  } catch (e) {
    if (current === project) {
      pollFailures++;
      if(typeof liveStoryboard!=='undefined'&&liveStoryboard?.kind==='ai')liveStatus(liveStoryboard,'Connection interrupted · retrying status without resubmitting');
      if (activeJob() && (pollFailures===1||pollFailures%5===0)) tell('Job status unavailable · '+e.message+' · reconnecting without resubmitting.');
    }
  } finally {
    if(poll.current===current)poll.current=null;
    if(current===project)planPoll();
  }
}
async function queue(kind) {
  const button = $('#submitJob');
  if (!button || button.disabled) return;
  button.disabled = true;
  try {
    const creative = kind === 'export' ? readCreativeExport() : null;
    const burnCaptions = !!$('#exportCaptions')?.checked;
    const exportRange = kind === 'export' ? readExportRange() : null;
    if (creative && JSON.stringify(S.exportStyle) !== JSON.stringify(creative))
      edit('Set export treatment', () => { S.exportStyle = creative; }, false);
    await flush();
    const current = project;
    const r = await api(endpoint('/jobs'), 'POST', {
      kind,
      ...(kind === 'export' ? {burnCaptions, creative, exportRange} : {}),
      id: button.dataset.id,
      cents: cents(),
      revision: project.revision,
    });
    if (current !== project) return;
    pending.add(r.id);
    hide();
    await poll();
  } finally {
    button.disabled = false;
  }
}
function review(kind) {
  stop();
  if (activeJob()) return jobPanel();
  const gen = kind === 'muse';
  if (gen && !S.prompt.trim()) {
    $('#prompt').focus();
    return tell('Describe your shot first.');
  }
  if (gen && S.mode === 'continue' && !S.previous) return picker('previous');
  if (gen && S.mode === 'edit' && !S.timelineRef && !S.refs.some((id) => A[id].kind === 'video')) {
    picker('ref');
    return tell('Select a video to edit.');
  }
  if (gen) {
    if (!validTimelineRef()) {
      timelineReference();
      return tell('The timeline reference needs a new range.');
    }
    const inputs = S.refs.filter((id) => A[id].kind === 'video').map((id) => A[id]);
    if (S.timelineRef) inputs.push({ duration: S.timelineRef.frames / 24 });
    if (S.mode === 'continue' && S.previous) inputs.push(A[S.previous]);
    if (inputs.some((a) => a.duration < 4) || inputs.reduce((n, a) => n + a.duration, 0) > 30.001)
      return tell(
        'Use 4–30 seconds of input video in total. Adjust the timeline range or extract a shorter media clip.',
      );
  }
  if (gen && !me.hasKey) return settings();
  if (!gen && !S.shots.length) return handlers.addShot();
  const names = tags().map(
    ({ tag, a, guide }) => esc(tag + ' · ' + a.name) + (guide ? ' from ' + timecode(S.cue) : ''),
  );
  if (S.mode === 'continue' && S.previous) names.unshift('Previous video · ' + esc(A[S.previous].name));
  const draft=!gen&&exportReviewDraft?.project===project.id?exportReviewDraft:null;
  if(!gen)exportReviewDraft=null;
  show(
    gen ? 'Send to Muse Video 2' : 'Export music video',
    `<h3 ${gen?'':'id="exportSummaryFormat"'}>${gen ? S.duration + ' seconds' : timecode(total())} · ${S.ratio} · 720p · 24 fps</h3>
 ${
   gen
     ? `<div class="note">${esc(S.prompt)}</div>${names.length ? `<p>${names.join('<br>')}</p>` : ''}
 ${S.timelineRef ? '<p>Studio will render the selected timeline range with audio automatically, using the saved edit at submission. No separate export is needed.</p>' : ''}
 <p>Meta receives the prompt and selected references. Estimated cost is ${money(cents())} at $0.08 per second of input and output video. Credit coverage depends on your Meta account.</p>`
     : `<p>${S.shots.length} shots · ${S.song ? S.music.length + ' music clip' + (S.music.length === 1 ? '' : 's') + ' · ' + timecode(track()) + '. This replaces clip audio.' : 'Original clip audio.'} The export ends with the final shot. ${S.song && track() < total() ? 'Silence fills the remaining time.' : ''}</p>
 <p>FFmpeg will create a local H.264 MP4 with AAC audio. No Meta charges.</p>${exportRangeUI()}${creativeExportUI(draft?.style)}${captionExportOption()}`
 }
 <div class="actions">${action('close', 'Cancel', '', 'subtle')}<button id="submitJob" class="primary" data-id="${uid()}" data-act="${gen ? 'send' : 'render'}">${gen ? 'Generate · ' + money(cents()) : 'Export MP4'}</button></div>`,
  );
  if (!gen) { initCreativeExport(); if(draft&&$('#exportCaptions'))$('#exportCaptions').checked=draft.burn; refreshExportDialog(); }
}

function applyZoom(n) {
  zoom = clamp(n, 1, 6);
  $('#zoom').value = zoom;
  timeline();
  moveNeedle();
}
Object.assign(handlers, {
  close: hide,
  async retryExport(target) {
    const jid=target.dataset.job, current=project;
    target.disabled=true;
    try {
      const result=await api(endpoint('/jobs/'+jid+'/retry-export'),'POST',{});
      if(current!==project)return;
      pending.add(result.id);
      await poll();
    } finally {target.disabled=false;}
  },
  discardExport(target) {
    const jid=target.dataset.job;
    show('Remove retained MP4',`<p>Only remove this copy after downloading it if you want to keep it. A later retry will render the export again.</p><div class="actions">${action('jobs','Cancel')}<button class="outline danger" data-act="confirmDiscardExport" data-job="${jid}">Remove retained copy</button></div>`);
  },
  async confirmDiscardExport(target) {
    await api(endpoint('/jobs/'+target.dataset.job+'/retained'),'DELETE',{});
    await poll();
    refreshStorage();
    jobPanel();
  },
  projects,
  cloneProject,
  rename: () => projectForm(false),
  new: () => projectForm(true),
  settings,
  media: () => {
    if (matchMedia('(max-width:1030px)').matches) $('#bin').classList.toggle('open');
    else {
      filter = 'all';
      mediaBin();
      $('#assets').scrollTop = 0;
    }
  },
  signin: () => gate(),
  signup: () => gate(true),
  local: async () => {
    await api('/api/auth/local', 'POST', {});
    location.reload();
  },
  logout: async () => {
    await flush();
    await api('/api/logout', 'POST', {});
    location.reload();
  },
  import: () => browse(null),
  pickImport: () => browse(picking),
  deleteProject: () =>
    show(
      'Delete project?',
      `<p>Permanently delete “${esc(project.name)}”, including its media, jobs and history on this machine?</p><div class="actions">${action('close', 'Cancel')}${action('confirmDelete', 'Delete project', 'Trash2', 'outline danger')}</div>`,
    ),
  confirmDelete: async () => {
    await flush();
    await api(endpoint(), 'DELETE', { name: project.name });
    localStorage.removeItem(stageKey(project.id));
    location.reload();
  },
  assetCut: () => {
    const a = A[body.dataset.asset],
      start = Math.max(0, Math.min(a.duration - 4, $('#body video').currentTime));
    show(
      'Extract a reference clip',
      `<p>${esc(a.name)} · ${timecode(a.duration)}</p><div class="row"><label>Start (s)<input id="clipStart" type="number" min="0" step=".01" value="${Math.floor(start * 100) / 100}"></label><label>Length (s)<input id="clipLength" type="number" min="4" max="30" step="1" value="${Math.min(S.duration, Math.max(4, Math.floor(a.duration - start)))}"></label></div><div class="actions">${action('saveCut', 'Extract clip', 'Scissors', 'primary')}</div>`,
    );
    body.dataset.asset = a.id;
  },
  saveCut: async (b) => {
    const id = body.dataset.asset,
      pid = project.id;
    b.disabled = true;
    try {
      const a = await api(endpoint('/extract'), 'POST', {
        id,
        start: +$('#clipStart').value,
        duration: +$('#clipLength').value,
      });
      if (pid === project.id) {
        A[a.id] = a;
        project.assets.unshift(a);
        filter = 'all';
        mediaBin();
        inspect(a.id);
      }
    } finally {
      b.disabled = false;
    }
  },
  assetRef: () => {
    const id = body.dataset.asset;
    hide();
    pick(id, 'ref');
  },
  assetPrevious: () => pick(body.dataset.asset, 'previous'),
  assetSong: () => pick(body.dataset.asset, 'song'),
  assetShot: () => pick(body.dataset.asset, 'shot'),
  assetEdit: () => {
    const id = body.dataset.asset;
    hide();
    edit('Chose video to edit', () => {
      S.mode = 'edit';
      delete S.timelineRef;
      S.refs = [id, ...S.refs.filter((i) => A[i].kind !== 'video')];
    });
  },
  song: () => picker('song'),
  moreMusic: () => picker('addMusic'),
  clearPrevious: () => edit('Removed previous video', () => (S.previous = null)),
  clearRefs: () => removeRef('all'),
  noSong: () => {
    hide();
    setSong(null);
  },
  offset: () => {
    const v = +$('#offset').value;
    if (!(v >= 0 && v <= A[S.song].duration - 0.1 * (S.music[0].speed || 1)))
      return tell('Start must be inside the song.');
    hide();
    edit('Set soundtrack offset', () => {
      const c = S.music[0];
      c.start = roundTime(v);
      c.duration = Math.min(roundTime((A[c.id].duration - c.start) / (c.speed || 1)), c.duration);
      if ((c.speed || 1) === 1) c.duration = Math.min(1200, roundTime(A[c.id].duration - c.start));
      S.cue = 0;
      pos = 0;
    });
  },
  previous: () => picker('previous'),
  addShot: () => picker('shot'),
  reference: () => picker('ref'),
  timelineReference,
  history: () => historyPanel(),
  jobs: jobPanel,
  generate: () => review('muse'),
  export: () => review('export'),
  send: () => queue('muse'),
  render: () => queue('export'),
  play,
  undo: () => travel(undo, redo, 'Undo'),
  redo: () => travel(redo, undo, 'Redo'),
  in: () => applyZoom(zoom + 0.5),
  out: () => applyZoom(zoom - 0.5),
  back: () => jump(Math.max(0, indexAt(pos) - 1)),
  next: () => jump(indexAt(pos) + 1),
  loop: () => {
    loop = !loop;
    $('[data-act=loop]').classList.toggle('on', loop);
  },
  mute: () => {
    muted = !muted;
    $('[data-act=mute]').innerHTML = icon(muted ? 'VolumeX' : 'Volume2');
    sync();
  },
  full: () => {
    if (document.fullscreenElement) return document.exitFullscreen();
    if ($('#view').requestFullscreen) return $('#view').requestFullscreen();
    if (movie.webkitEnterFullscreen && !movie.hidden) movie.webkitEnterFullscreen();
    else tell('Full screen is unavailable in this browser.');
  },
  fit: () => {
    fit = !fit;
    $('#fit').innerHTML = (fit ? 'Fit' : 'Fill') + icon('ChevronDown');
    layout();
  },
  cue: () =>
    show(
      'Song reference',
      `<p>Send up to ${S.duration} seconds from the selected music cue to Meta as an audio reference. Export uses the soundtrack from the start of your timeline.</p><label>Time on timeline (s)<input type="number" step=".01" id="cueTime" value="${S.cue}"></label>
 <div class="actions">${action('atCursor', 'Use playhead')}${action('setCue', 'Use excerpt', '', 'primary')}</div>`,
    ),
  atCursor: () => ($('#cueTime').value = pos.toFixed(2)),
  setCue: () => {
    const v = +$('#cueTime').value;
    if (!(v >= 0 && v < track() - 0.05)) return tell('Choose a time within the song.');
    hide();
    edit('Set song reference', () => {
      S.guide = true;
      S.cue = v;
    });
  },
  mention: () => {
    if (!tags().length) return picker('ref');
    show(
      'Insert reference',
      tags()
        .map(({ a, tag }) => `<button class="outline" data-tag="${tag}">${tag} · ${esc(a.name)}</button>`)
        .join(''),
    );
  },
  about: async () => {
    const info = await api("/api/about");
    show("About qbriq.click · v" + info.version, `<article class="aboutText">${renderAbout(info.about)}</article><h3>Release history</h3><article class="aboutText">${renderAbout(info.changelog)}</article>`, true);
  },
  help: () =>
    show(
      'Studio guide',
      `<h3>Start a cut</h3><p>Open Projects to create a video or choose Duplicate under a project to make an independent copy. Import your Suno MP3 or WAV, then add photos and clips. Drag media to a track or select it to see its actions. Open Music to set the start of the song. Click Captions below the music track to generate timed captions from vocals, import subtitles or correct lyrics. Choose Storyboard above the timeline to generate a timed picture track from the saved captions. Use CC above the preview to show or hide captions and the adjacent gear to style them.</p><h3>Direct a shot</h3><p>Use + in References to choose or import material. Choose Timeline in References to send the edited composition directly, including soundtrack. Click its reference tile to adjust the range. Click a thumbnail to replace it or its × to detach it. Pause the preview or a video from Media and choose Use frame to attach a single still. Insert tags with @. Continue takes one previous video and returns a new shot. Each input video must be at least 4 seconds, up to 30 seconds combined. A timeline video reference includes its audio. Song reference also sends a separate audio excerpt when enabled.</p><h3>Edit and export</h3><p>Select a clip or music waveform to edit it. Drag edges to trim or drag the body to reorder. On a trimmed clip, drag ↔ Slip to choose a different part of the source at the same length. Hold ${slipKey} and drag for finer control. Right-click for more actions. History restores saved edits. Export plays the music track over the cut.</p>${action('shortcuts', 'Keyboard shortcuts', 'CircleHelp')}<a class="outline" href="https://dev.meta.ai/docs/muse-video" target="_blank" rel="noreferrer">Muse Video 2 guide ${icon('ArrowUpRight')}</a>`,
    ),
});
async function click(e) {
  const target = e.target.closest('button,[data-act]');
  if (!target) {
    if (!e.target.closest('#bin')) $('#bin').classList.remove('open');
    return;
  }
  if (e.detail > 0) target.blur();
  const d = target.dataset;
  if (d.act !== 'media' && !target.closest('#bin')) $('#bin').classList.remove('open');
  if (d.act && handlers[d.act]) return handlers[d.act](target);
  if (d.project) return openProject(d.project);
  if (d.filter) {
    filter = d.filter;
    mediaBin();
    return;
  }
  if (d.mode) {
    edit('Switched to ' + d.mode, () => {
      const old = tags();
      S.mode = d.mode;
      if (d.mode === 'continue') {
        S.refs = S.refs.filter((id) => id !== S.previous);
        updateTags(old);
      }
    });
    return;
  }
  if (d.pick) return pick(d.pick, picking);
  if (d.item) {
    if (e.target.closest('[data-plus]'))
      return A[d.item].kind === 'audio' ? setSong(d.item) : addRef(d.item);
    return inspect(d.item);
  }
  if (d.replace) return picker('replace', d.replace);
  if (d.ref) return removeRef(d.ref);
  if (d.tag) {
    const t = $('#prompt');
    hide();
    t.focus();
    t.setRangeText(d.tag + ' ', t.selectionStart, t.selectionEnd, 'end');
    t.dispatchEvent(new Event('input'));
    return;
  }
  if (d.more) return historyPanel(d.more);
  if (d.restore || d.prompt) {
    const snapshot = (await api(endpoint('/history/' + (d.restore || d.prompt)))).state;
    stop();
    hide();
    edit(d.restore ? 'Restored edit' : 'Reused prompt', () => {
      if (d.restore) {
        S = snapshot;
        resetTimeline(false);
      } else S.prompt = snapshot.prompt;
    });
    return;
  }
}
document.addEventListener('click', (e) => click(e).catch(report));
$('#duration').onchange = (e) => edit('Changed duration', () => (S.duration = +e.target.value));
$('#ratio').onchange = (e) => edit('Changed aspect ratio', () => (S.ratio = e.target.value));
$('#guide').onchange = (e) =>
  edit('Changed song reference', () => {
    S.guide = e.target.checked;
    if (S.guide && S.cue >= track() - 0.05) S.cue = 0;
  });
$('#prompt').onblur = () => {
  if (dirty === 'Edited prompt') flush().catch(report);
};
$('#prompt').oninput = (e) => {
  edit('Edited prompt', () => (S.prompt = e.target.value), false);
  $('#letters').textContent = S.prompt.length + ' / 6000';
};
$('#zoom').oninput = (e) => applyZoom(+e.target.value);
$('#screen').onclick = (e) => {
  if (!e.target.closest('button')) play();
};
document.addEventListener('dragstart', (e) => {
  const b = e.target.closest('[data-shot],[data-music],[data-item]');
  if (!b) return;
  e.dataTransfer.setData('application/qbriq', JSON.stringify(b.dataset));
});
document.addEventListener('dragover', (e) => {
  e.preventDefault();
  if (!project || modal.open) return;
  $$('.dropOn').forEach((el) => el.classList.remove('dropOn'));
  e.target.closest('[data-shot],[data-music]')?.classList.add('dropOn');
  if (e.dataTransfer.types.includes('Files')) $('#bin').classList.add('drag');
});
function clearDrag() {
  $$('.dropOn,.drag').forEach((el) => el.classList.remove('dropOn', 'drag'));
}
document.addEventListener('dragend', clearDrag);
document.addEventListener('drop', (e) => {
  e.preventDefault();
  clearDrag();
  if (!project || modal.open) return;
  const dest = e.target.closest('[data-shot],[data-music]')?.dataset;
  const to = e.target.closest('#wave')
    ? 'song'
    : e.target.closest('#clips')
      ? 'shot'
      : e.target.closest('#director')
        ? 'ref'
        : null;
  if (e.dataTransfer.files.length) return uploadFiles(Array.from(e.dataTransfer.files), to).catch(report);
  const raw = e.dataTransfer.getData('application/qbriq');
  if (!raw) return;
  let d;
  try {
    d = JSON.parse(raw);
  } catch {
    return;
  }
  if (!d || typeof d !== 'object') return;
  if (d.item && A[d.item]) {
    if (to === 'ref') addRef(d.item);
    else if (to === 'song' && A[d.item].kind === 'video') soundtrackFromVideo(d.item, !!S.song).catch(report);
    else if (A[d.item].kind === 'audio') setSong(d.item);
    else if (to === 'shot' || e.target.closest('#view')) appendShot(d.item);
  } else if (dest && d.shot !== undefined && dest.shot !== undefined)
    reorder('video', +d.shot, +dest.shot);
  else if (dest && d.music !== undefined && dest.music !== undefined)
    reorder('audio', +d.music, +dest.music);
});
document.addEventListener('DOMContentLoaded', () => init().catch(report));
