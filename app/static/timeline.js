'use strict';
// A clip stores its in point in the source and its duration on the timeline.
const roundTime = (n) => Math.round(n * 1000) / 1000;
const rates = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];
const clipsFor = (which) => (which === 'audio' ? S.music : S.shots);
const currentClip = () => clipsFor(lane)[selected];
const clipStart = (i = selected, which = lane) => startOf(i, clipsFor(which));
const clipEnd = () => clipStart() + currentClip().duration;
const trackLength = (which) => (which === 'audio' ? track() : total());
const sourceTime = (clip, delta) => clip.start + delta * (clip.speed || 1);
// A slip moves the source window. Round the last legal in point down to a millisecond.
function slipLimit(clip) {
  const asset = A[clip.id];
  if (asset.kind === 'image') return 0;
  const spare = asset.duration - clip.duration * (clip.speed || 1);
  return Math.max(0, Math.floor(spare * 1000 + 1e-6) / 1000);
}
const slipPosition = (start, limit) => 100 * clamp(start / limit, 0, 1) + '%';
const onMac = /Mac|iPhone|iPad/.test(navigator.platform);
const slipKey = onMac ? 'Option' : 'Alt';
const editSnapshot = () => ({ S: structuredClone(S), lane, selected, pos, multiClips: [...multiClips], selectionAnchor });
let multiClips = new Set(), selectionAnchor = -1;
let pasteMode = 'append';
let clipCopy = null,
  trimDrag = null,
  deriving = false,
  replacement = null;
const clipMenu = $('#clipMenu'),
  sequence = $('#sequence');
function resetTimeline(clearCopy = true) {
  if (!S.music)
    S.music = S.song
      ? [
          {
            id: S.song,
            start: S.offset,
            duration: Math.min(1200, roundTime(A[S.song].duration - S.offset)),
          },
        ]
      : [];
  if (clearCopy) { clipCopy = null; pasteMode = 'append'; }
  multiClips.clear(); selectionAnchor = -1;
  lane = S.shots.length || !S.music.length ? 'video' : 'audio';
  selected = clipsFor(lane).length ? 0 : -1;
  pos = 0;
  audio.dataset.index = '';
}
function syncMusicFields() {
  const first = S.music[0];
  S.song = first?.id || null;
  S.offset = first?.start || 0;
  if (!first || S.cue >= track() - 0.05) {
    S.cue = 0;
    S.guide = false;
  }
}
function findAt(t, clips) {
  let cursor = 0;
  const n = clips.findIndex((c) => (cursor += c.duration) > t + 0.000001);
  return n < 0 && Math.abs(cursor - t) < 0.00001 ? clips.length - 1 : n;
}
function syncMusic(force) {
  audio.muted = muted;
  const i = pos < track() ? findAt(pos, S.music) : -1;
  const c = S.music[i];
  if (!c) {
    audio.pause();
    audio.dataset.index = '';
    if (!S.song && audio.hasAttribute('src')) {
      audio.removeAttribute('src');
      audio.load();
      audio.dataset.id = '';
    }
    return;
  }
  const changed = audio.dataset.id !== c.id || audio.dataset.index !== String(i);
  if (audio.dataset.id !== c.id) {
    audio.dataset.id = c.id;
    audio.src = file(c.id);
  }
  audio.dataset.index = String(i);
  const v = sourceTime(c, pos - startOf(i, S.music));
  if (audio.playbackRate !== (c.speed || 1)) audio.playbackRate = c.speed || 1;
  if (force || changed || Math.abs(audio.currentTime - v) > 0.22) audio.currentTime = Math.max(0, v);
  if (playing && audio.paused) audio.play().catch(() => {});
}
function clipWaveform(s, px) {
  const a = A[s.id];
  const lo = Math.floor((a.peaks.length * s.start) / a.duration);
  const hi = Math.ceil((a.peaks.length * sourceTime(s, s.duration)) / a.duration);
  return waveform(a.peaks.slice(lo, hi), clamp(Math.round(px / 3), 8, 4200));
}
function renderClips(which, len, w) {
  const isAudio = which === 'audio';
  return clipsFor(which)
    .map((s, i) => {
      const a = A[s.id],
        on = which === lane && (multiClips.size ? multiClips.has(i) : selected === i),
        px = (w * s.duration) / len;
      const gap=!isAudio&&a.origin==='timeline-gap';
      const label = isAudio ? 'Audio' : gap?'Black gap':'Shot',
        num = String(i + 1).padStart(2, '0');
      const badge = [
        a.reverseOf ? '↤' : '',
        s.speed && s.speed !== 1 ? s.speed + '×' : '',
        a.frameOf ? 'Still' : '',
      ]
        .filter(Boolean)
        .join(' ');
      const name = esc(a.name),
        limit = slipLimit(s),
        hint = limit
          ? ` · Source ${s.start}s–${roundTime(sourceTime(s, s.duration))}s · Drag ↔ or ${slipKey}-drag to slip`
          : '',
        title = `${label} ${num} · ${name} · ${s.duration}s ${badge}${hint} · Right-click for actions`;
      const content = isAudio ? clipWaveform(s, px) + `<span>${name}</span>` : `<b>${gap?'GAP':num}</b>`;
      const slip = limit
        ? `<i class="slipTrack" aria-hidden="true"><i data-slip style="--at:${slipPosition(s.start, limit)}"
            title="Drag to slip · left for earlier, right for later · ${slipKey}-drag for fine control">↔${px >= 110 ? ' Slip' : ''}</i></i>`
        : '';
      return `<button draggable="true" title="${title}" aria-label="${title}" aria-pressed="${on}" data-${isAudio ? 'music' : 'shot'}="${i}"
      class="${isAudio ? 'waveBox' : 'shot'} clip ${gap?'storyboardGap':''} ${on ? 'on' : ''} ${px < 38 ? 'narrow' : ''}"
      style="width:${(100 * s.duration) / len}%;${isAudio ? '' : `background-image:url(${file(s.id, true)})`}">
      ${content}${badge ? `<em>${badge}</em>` : ''}${slip}
      <i data-edge="left" title="Drag to trim start"></i><i data-edge="right" title="Drag to trim end"></i>
    </button>`;
    })
    .join('');
}
function highlightClips() {
  for (const el of $$('.clip')) {
    const index = Number(el.dataset.music ?? el.dataset.shot);
    const which = el.dataset.music !== undefined ? 'audio' : 'video';
    const on = which === lane && (multiClips.size ? multiClips.has(index) : index === selected);
    el.classList.toggle('on', on);
    el.setAttribute('aria-pressed', String(on));
  }
  buttons();
}
function cursorTime(e) {
  const rect = sequence.getBoundingClientRect();
  return ((e.clientX - rect.left) / rect.width) * span();
}
function selectElement(el, e, preserve = false, keepGroup = false) {
  const nextLane = el.dataset.music !== undefined ? 'audio' : 'video';
  const nextIndex = Number(el.dataset.music ?? el.dataset.shot);
  if (e?.shiftKey && nextLane === lane && (selectionAnchor >= 0 || currentClip())) {
    if (selectionAnchor < 0) selectionAnchor = selected;
    const from = Math.min(selectionAnchor, nextIndex), to = Math.max(selectionAnchor, nextIndex);
    multiClips = new Set(Array.from({length: to - from + 1}, (_, i) => from + i));
  } else if (!(keepGroup && nextLane === lane && multiClips.has(nextIndex))) {
    multiClips = new Set([nextIndex]);
    selectionAnchor = nextIndex;
  }
  lane = nextLane;
  selected = nextIndex;
  if(nextLane==='video')imageDirectorMode='selection';
  highlightClips();
  if (preserve && pos >= clipStart() && pos < clipEnd()) return;
  const target = !e || (!e.detail && !e.clientX) ? clipStart() : cursorTime(e);
  seek(clamp(target, clipStart(), clipEnd() - 0.001), false);
}
function fits(which, extraCount, extraTime) {
  if (clipsFor(which).length + extraCount > 1200 || trackLength(which) + extraTime > 1200.0001) {
    tell('Each track can hold 1200 clips or 20 minutes.');
    return false;
  }
  return true;
}
function insertClip(which, clip, at, label) {
  if (!clip || !fits(which, 1, clip.duration)) return;
  stop();
  edit(label, () => {
    lane = which;
    selected = at;
    clipsFor(lane).splice(at, 0, { ...clip });
    pos = clipStart();
  });
}
// Asset placement is independent of clipboard ripple mode. Overwrite never ripples.
function planVisualPlacement(list, asset, mode, at, length, index, framing) {
  const ms = n => Math.round(n * 1000);
  const end = list.reduce((n,c)=>n+ms(c.duration),0);
  let start = mode === 'append' ? end : ms(at);
  let size = ms(length);
  if (mode === 'replace') {
    if (!list[index]) throw Error('Select one picture clip to replace.');
    start = list.slice(0,index).reduce((n,c)=>n+ms(c.duration),0);
    size = ms(list[index].duration);
    framing = list[index].fit || 'contain';
  }
  if (!Number.isFinite(start) || !Number.isFinite(size) || start < 0 || start > end || size < 1)
    throw Error('Choose a valid position and duration inside the picture track.');
  if ((mode === 'overwrite' || mode === 'replace') && start+size>end)
    throw Error('Replacement must fit inside the existing picture track.');
  if (asset.kind === 'video' && size/1000 > asset.duration+.003)
    throw Error('Source video is shorter than the requested duration. Choose a shorter range.');
  const clip = {id:asset.id,start:0,duration:size/1000,...(framing==='cover'?{fit:'cover'}:{})};
  const before=[], after=[]; let cursor=0;
  const cutEnd = mode==='overwrite'||mode==='replace' ? start+size : start;
  for (const c of list) {
    const next=cursor+ms(c.duration);
    if(next<=start) before.push({...c});
    else if(cursor<start) before.push(part(c,0,(start-cursor)/1000));
    if(cursor>=cutEnd) after.push({...c});
    else if(next>cutEnd) after.push(part(c,(cutEnd-cursor)/1000,ms(c.duration)/1000));
    cursor=next;
  }
  const rows=[...before,clip,...after];
  if(rows.length>1200 || rows.reduce((n,c)=>n+ms(c.duration),0)>1200000)
    throw Error('Timeline limit is 1200 shots or 20 minutes.');
  return {rows,index:before.length,at:start/1000};
}
function placeVisualAsset(id, framing) {
  const asset=A[id]; if(!asset || !['image','video'].includes(asset.kind)) return;
  const mode=$('#assetPlacement')?.value || 'append';
  const choice=$('#assetPlacementLength')?.value || 'native';
  let at=pos, length=asset.kind==='image'?S.duration:asset.duration;
  if(mode!=='append' && mode!=='replace') {
    if(choice==='frame') { const f=Math.floor(pos*24+.0121); at=roundTime(f/24); length=roundTime((f+1)/24)-at; }
    else if(choice==='range') { const r=readExportRange(); if(!r) return tell('Enable timeline IN/OUT first.'); at=roundTime(r.start/24); length=roundTime((r.start+r.frames)/24)-at; }
    else if(choice==='custom') length=Number($('#assetPlacementSeconds').value);
    else if(choice==='selected') { if(lane!=='video'||!currentClip()) return tell('Select a picture clip first.'); length=currentClip().duration; }
  }
  if(mode==='replace' && (lane!=='video'||selectedClipIndices().length!==1)) return tell('Select one picture clip to replace.');
  let plan; try { plan=planVisualPlacement(S.shots,asset,mode,at,length,selected,framing); }
  catch(e) { return tell(e.message); }
  stop(); edit('Placed asset · '+mode,()=>{
    S.shots=plan.rows; lane='video'; selected=plan.index; pos=plan.at;
    multiClips=new Set([selected]); selectionAnchor=selected;
    imageDirectorMode='selection'; imageDirectorKey='';
  });
}
function appendMusic(id) {
  if (A[id].duration < 0.1) return tell('Choose audio at least 0.1 seconds long.');
  insertClip(
    'audio',
    { id, start: 0, duration: Math.min(A[id].duration, 1200) },
    S.music.length,
    'Added music clip',
  );
}
function reorder(which, from, to) {
  const list = clipsFor(which);
  if (from === to || !Number.isInteger(from) || !Number.isInteger(to) || !list[from] || !list[to]) return;
  stop();
  edit(which === 'video' ? 'Reordered shots' : 'Reordered music', () => {
    list.splice(to, 0, list.splice(from, 1)[0]);
    lane = which;
    selected = to;
    pos = clipStart();
  });
}
function part(s, from, to) {
  return {
    ...s,
    start: A[s.id].kind === 'image' ? 0 : roundTime(sourceTime(s, from)),
    duration: roundTime(to - from),
  };
}
function splitClip() {
  stop();
  const i = findAt(pos, clipsFor(lane)),
    s = clipsFor(lane)[i];
  const n = roundTime(pos - clipStart(i));
  if (!s || n < 0.1 || roundTime(s.duration - n) < 0.1)
    return tell('Place the playhead at least 0.1 s from either edge.');
  if (!fits(lane, 1, 0)) return;
  edit(lane === 'video' ? 'Split shot' : 'Split music', () => {
    clipsFor(lane).splice(i, 1, part(s, 0, n), part(s, n, s.duration));
    selected = i + 1;
  });
}
// Copy independent clip values, not references to the original timeline entries.
function selectedClipIndices() {
  const list = clipsFor(lane);
  if (!list[selected]) return [];
  return multiClips.has(selected)
    ? [...multiClips].filter(i => Number.isInteger(i) && list[i]).sort((a,b) => a-b)
    : [selected];
}
function syncPlacementControls() {
  const mode=$('#assetPlacement')?.value||'append', duration=$('#assetPlacementLength')?.value||'native';
  const labels={append:'Append',replace:'Replace',overwrite:'Overwrite',ripple:'Insert'};
  const hints={append:'Add after the last picture clip.',replace:'Swap one selected picture clip, keeping its timing.',overwrite:'Replace only the chosen time range; later clips stay in place.',ripple:'Insert time at the playhead and shift later picture clips.'};
  const range=mode==='overwrite'||mode==='ripple';
  $('#placementLabel').textContent='Add: '+(labels[mode]||labels.append);
  $('#placementHint').textContent=hints[mode]||hints.append;
  $('#placementLengthRow').hidden=!range;
  $('#placementSecondsRow').hidden=!range||duration!=='custom';
}
function syncPasteMode() {
  const button = $('#pasteModeToggle');
  if (!button) return;
  const insert = pasteMode === 'insert';
  button.textContent = 'Paste: ' + (insert ? 'Insert' : 'Append');
  button.setAttribute('aria-pressed', String(insert));
  button.title = insert
    ? 'Insert at playhead, shifting later clips on the copied track. Click for Append.'
    : 'Append to the end of the copied track. Click for Insert at playhead.';
}
function togglePasteMode() {
  pasteMode = pasteMode === 'append' ? 'insert' : 'append';
  syncPasteMode();
}
function copyClip() {
  const indices = selectedClipIndices();
  if (!indices.length) return;
  clipCopy = { lane, clips: indices.map(i => structuredClone(clipsFor(lane)[i])) };
  buttons();
  tell(indices.length + (indices.length === 1 ? ' clip copied' : ' clips copied') + ' · ' + modLabel + ' V to paste.');
}
async function pasteClip() {
  if (!clipCopy?.clips.length) return;
  const mode = pasteMode;
  const which = clipCopy.lane, list = clipsFor(which);
  const copies = structuredClone(clipCopy.clips);
  if (!copies.every(c => A[c.id] && (which === 'audio' ? A[c.id].kind === 'audio' : ['image','video'].includes(A[c.id].kind))))
    return tell('Copied media is no longer available in this project.');
  // Work in integer milliseconds, the same precision as saved clip timing.
  const length = list.reduce((sum,c) => sum + Math.round(c.duration * 1000), 0);
  const time = mode === 'append' ? length : Math.round(pos * 1000);
  if (!Number.isFinite(time) || time < 0) return tell('Choose a valid playhead position.');
  const gapLength = Math.max(0, time - length);
  if (gapLength && which === 'audio')
    return tell('Playhead is beyond the music track. Move it onto that track or use Append.');
  if (gapLength && gapLength < 100)
    return tell('Move the playhead to the cut or at least 0.1 s past it.');
  let cursor = 0, index = 0, split = null;
  for (; index < list.length; index++) {
    const clip = list[index], end = cursor + Math.round(clip.duration * 1000);
    if (time === cursor) break;
    if (time < end) {
      const minimum = which === 'audio' ? 10 : 100;
      if (time - cursor < minimum || end - time < minimum)
        return tell('Move the playhead to the cut or at least ' + (minimum / 1000) + ' s inside the clip.');
      const delta = (time - cursor) / 1000;
      split = [part(clip, 0, delta), part(clip, delta, clip.duration)];
      // A rounded source in point must still meet the media's saved bounds.
      if (split.some(c => c.start > A[c.id].duration ||
          (A[c.id].kind !== 'image' && c.start + c.duration * (c.speed || 1) > A[c.id].duration + .003)))
        return tell('Cannot split at this source boundary. Move the playhead slightly.');
      break;
    }
    cursor = end;
  }
  if (!fits(which, copies.length + (split ? 1 : 0) + (gapLength ? 1 : 0),
      copies.reduce((sum,c) => sum + c.duration, 0) + gapLength / 1000)) return;
  stop();
  let gap = null;
  if (gapLength) {
    const pid = project.id, signature = JSON.stringify(list);
    const id = await getTimelineGap(pid);
    if (project.id !== pid || clipsFor(which) !== list || JSON.stringify(list) !== signature ||
        Math.round(pos * 1000) !== time || pasteMode !== mode || !copies.every(c => A[c.id]))
      return tell('Timeline changed while preparing the gap. Paste again at the new position.');
    gap = {id, start: 0, duration: gapLength / 1000};
  }
  edit((mode === 'append' ? 'Appended ' : 'Inserted ') + copies.length + (copies.length === 1 ? ' clip' : ' clips'), () => {
    if (split) list.splice(index, 1, split[0], ...copies, split[1]);
    else list.splice(index, 0, ...(gap ? [gap, ...copies] : copies));
    lane = which;
    selected = index + (split || gap ? 1 : 0);
    selectionAnchor = selected;
    multiClips = new Set(copies.map((_,i) => selected + i));
    pos = time / 1000;
    if (which === 'video') { imageDirectorMode = 'selection'; imageDirectorKey = ''; }
  });
  tell(copies.length + (copies.length === 1 ? ' clip pasted' : ' clips pasted') + ' · ' + (mode === 'append' ? 'Append' : 'Insert'));
}
function removeClip() {
  if (!currentClip()) return;
  stop();
  const indices = selectedClipIndices();
  const first = Math.min(...indices), at = clipStart(first);
  edit(indices.length > 1 ? `Removed ${indices.length} clips` : (lane === 'audio' ? 'Removed music clip' : 'Removed shot'), () => {
    for (const i of indices.sort((a,b) => b-a)) clipsFor(lane).splice(i, 1);
    multiClips.clear(); selectionAnchor = -1;
    selected = -1;
    pos = Math.min(at, playingLength());
  });
}
function validRange(s, start, duration, speed) {
  return (
    Number.isFinite(start) &&
    Number.isFinite(duration) &&
    start >= 0 &&
    duration >= (lane === 'video' ? 0.001 : 0.1) &&
    (A[s.id].kind === 'image' || start + duration * speed <= A[s.id].duration + 0.003) &&
    fits(lane, 0, duration - s.duration)
  );
}
function changeSpeed(rate) {
  const s = currentClip();
  closeClipMenu();
  if (!s || A[s.id].kind === 'image' || !rates.includes(rate) || rate === (s.speed || 1)) return;
  const d = roundTime((s.duration * (s.speed || 1)) / rate);
  if (!validRange(s, s.start, d, rate))
    return tell('Choose a speed that keeps this clip at least 0.1 s and the track within 20 minutes.');
  stop();
  edit('Changed speed to ' + rate + '×', () => {
    pos = clipStart() + clamp(((pos - clipStart()) * (s.speed || 1)) / rate, 0, d - 0.001);
    s.speed = rate;
    s.duration = d;
  });
}
function trimPanel() {
  stop();
  const s = currentClip();
  if (!s) return;
  const a = A[s.id],
    image = a.kind === 'image';
  show(
    (lane === 'audio' ? 'Music clip ' : 'Shot ') + (selected + 1),
    `<p>${esc(a.name)} · ${image ? 'Still image' : 'Source ' + timecode(a.duration) + ' · ' + (s.speed || 1) + '×'}</p>
     <div class="row">${image ? '' : `<label>Source in (s)<input id="trimStart" type="number" value="${s.start}" min="0" step=".001"></label>`}
     <label>Timeline length (s)<input id="length" type="number" value="${s.duration}" min="${lane === 'video' ? .001 : .1}" step=".001"></label></div>
     ${image ? '' : `<label id="slipField">Slip source <output for="slipSource"></output>
       <input type="range" id="slipSource" min="0" step=".001" aria-label="Slip source"></label>`}
     <div class="actions">${action('left', 'Left', 'MoveLeft')}${action('right', 'Right', 'MoveRight')}<div class="spacer"></div>${action('saveTrim', 'Apply', '', 'primary')}</div>`,
  );
  $('#body [data-act=left]').disabled = selected === 0;
  $('#body [data-act=right]').disabled = selected === clipsFor(lane).length - 1;
  if (!image) {
    const input = $('#trimStart'), length = $('#length'), slider = $('#slipSource');
    const refresh = () => {
      const clip = { ...s, start: Number(input.value), duration: Number(length.value) };
      const limit = slipLimit(clip);
      $('#slipField').hidden = !limit || clip.duration <= 0;
      slider.max = limit;
      slider.value = clip.start;
      const end = roundTime(sourceTime(clip, clip.duration));
      $('#slipField output').textContent = `${clip.start.toFixed(3)}s – ${end.toFixed(3)}s`;
    };
    input.oninput = length.oninput = refresh;
    slider.oninput = () => {
      input.value = slider.value;
      refresh();
    };
    refresh();
  }
}
function applySlip(clip, start) {
  if (start === clip.start) return;
  edit(lane === 'audio' ? 'Slipped music' : 'Slipped shot', () => {
    clip.start = start;
  });
}
function saveTrim() {
  const s = currentClip(),
    start = roundTime(Number($('#trimStart')?.value || 0)),
    duration = roundTime(Number($('#length').value));
  if (duration === s.duration && (start === s.start || (start >= 0 && start <= slipLimit(s)))) {
    hide();
    return applySlip(s, start);
  }
  if (!validRange(s, start, duration, s.speed || 1))
    return tell('Choose a range inside the source and timeline limits.');
  hide();
  edit('Trimmed clip', () => {
    s.start = start;
    s.duration = duration;
    pos = clipStart();
  });
}

// Do not mutate the saved state while the pointer moves. A drag is one undo step.
function beginTrim(e, el, edge) {
  e.preventDefault();
  e.stopPropagation();
  stop();
  closeClipMenu();
  document.activeElement?.blur();
  const before = pos;
  const previous = { lane, selected, multiClips, selectionAnchor };
  selectElement(el, e, true);
  const s = currentClip();
  trimDrag = {
    id: e.pointerId,
    el,
    edge,
    orig: s,
    draft: { ...s },
    before,
    previous,
    x: e.clientX,
    len: span(),
    width: sequence.getBoundingClientRect().width,
  };
  if (edge === 'slip') {
    const grip = el.querySelector('[data-slip]');
    const travel = grip.parentElement.clientWidth - grip.offsetWidth;
    trimDrag.grip = grip;
    trimDrag.limit = slipLimit(s);
    // Slide the handle over the whole source, or use the zoomed timeline scale for fine control.
    trimDrag.secondsPerPixel = e.altKey
      ? (trimDrag.len / trimDrag.width) * (s.speed || 1)
      : trimDrag.limit / Math.max(24, travel);
    el.classList.add('slipping');
    moveSlip(e, trimDrag);
  }
  el.draggable = false;
  sequence.setPointerCapture(e.pointerId);
  document.body.classList.add('trimming');
}
function trimTip(e, el, message) {
  const tip = $('#trimTip');
  tip.hidden = false;
  tip.textContent = message;
  tip.style.left = clamp(e.clientX - tip.offsetWidth / 2, 6, innerWidth - tip.offsetWidth - 6) + 'px';
  tip.style.top = Math.max(4, el.getBoundingClientRect().top - tip.offsetHeight - 5) + 'px';
}
function moveSlip(e, d) {
  const { orig, draft, grip, limit, el } = d;
  const delta = (e.clientX - d.x) * d.secondsPerPixel;
  const start = delta === 0 ? orig.start : clamp(roundTime(orig.start + delta), 0, limit);
  if (start !== draft.start) {
    draft.start = start;
    grip.style.setProperty('--at', slipPosition(start, limit));
    const preview = sourceTime(draft, clamp(pos - clipStart(), 0, draft.duration - 0.001));
    if (lane === 'audio') {
      const wave = el.querySelector('.waveform');
      if (wave) wave.outerHTML = clipWaveform(draft, (d.width * draft.duration) / d.len);
      audio.currentTime = preview;
    } else {
      movie.currentTime = preview;
    }
  }
  const end = roundTime(sourceTime(draft, draft.duration));
  trimTip(e, el, `Slip · In ${start.toFixed(3)}s · Out ${end.toFixed(3)}s · ${draft.duration}s fixed`);
}
function moveTrim(e) {
  const d = trimDrag;
  if (!d || d.id !== e.pointerId) return;
  if (d.edge === 'slip') return moveSlip(e, d);
  const { orig: s, el, len } = d,
    left = d.edge === 'left',
    a = A[s.id],
    rate = s.speed || 1;
  const delta = ((e.clientX - d.x) * len) / d.width;
  const room = 1200 - trackLength(lane) + s.duration;
  const bound =
    a.kind === 'image' ? room : left ? s.duration + s.start / rate : (a.duration - s.start) / rate;
  const duration = roundTime(clamp(s.duration + (left ? -delta : delta), lane === 'video' ? .001 : .1, Math.min(bound, room)));
  const start =
    left && a.kind !== 'image'
      ? Math.max(0, roundTime(s.start + (s.duration - duration) * rate))
      : s.start;
  d.draft = { ...s, start, duration };
  el.style.width = (100 * duration) / len + '%';
  if (left) el.style.marginLeft = (100 * (s.duration - duration)) / len + '%';
  trimTip(
    e, el,
    (a.kind === 'image'
      ? ''
      : (left ? 'In ' + start : 'Out ' + roundTime(start + duration * rate)) + 's · ') +
    duration +
    's',
  );
  const v = left ? start : start + duration * rate - 1 / 48;
  if (a.kind === 'video' && !movie.hidden) movie.currentTime = clamp(v, 0, a.duration - 0.001);
  if (a.kind === 'audio') audio.currentTime = clamp(v, 0, a.duration - 0.001);
}
function endTrim(commit) {
  if (!trimDrag) return;
  const { orig, draft, before, previous, el, id, edge } = trimDrag;
  trimDrag = null;
  el.draggable = true;
  document.body.classList.remove('trimming');
  $('#trimTip').hidden = true;
  if (sequence.hasPointerCapture(id)) sequence.releasePointerCapture(id);
  pos = before;
  if (edge === 'slip') {
    if (commit && currentClip() === orig && draft.start !== orig.start &&
        draft.start >= 0 && draft.start <= slipLimit(orig))
      return applySlip(orig, draft.start);
    if (!commit && currentClip() === orig)
      ({ lane, selected, multiClips, selectionAnchor } = previous);
    buttons();
    timeline();
    sync(true);
    return;
  }
  if (
    commit &&
    orig === currentClip() &&
    orig.duration !== draft.duration &&
    validRange(orig, draft.start, draft.duration, draft.speed || 1)
  ) {
    edit('Trimmed ' + (lane === 'audio' ? 'music' : 'shot') + ' · ' + edge, () => {
      clipsFor(lane)[selected] = draft;
      pos = edge === 'left' ? clipStart() : clipEnd() - Math.min(0.01, draft.duration / 2);
    });
  } else {
    timeline();
    sync(true);
  }
}
sequence.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || !e.isPrimary || trimDrag) return;
  const handle = e.target.closest('[data-edge]');
  const el = e.target.closest('.clip');
  if (!el) return;
  if (handle) return beginTrim(e, el, handle.dataset.edge);
  if (e.shiftKey || !(e.altKey || e.target.closest('[data-slip]'))) return;
  if (!el.querySelector('[data-slip]')) {
    e.preventDefault();
    return tell('Slip needs a video or music clip with unused source material.');
  }
  beginTrim(e, el, 'slip');
});
sequence.addEventListener('pointermove', moveTrim);
sequence.addEventListener('pointerup', (e) => {
  if (e.pointerId !== trimDrag?.id) return;
  if (trimDrag.edge === 'slip') moveSlip(e, trimDrag);
  endTrim(true);
});
window.addEventListener('blur', () => endTrim(false));
for (const event of ['pointercancel', 'lostpointercapture'])
  sequence.addEventListener(event, (e) => {
    if (e.pointerId === trimDrag?.id) endTrim(false);
  });
sequence.onclick = (e) => {
  const el = e.target.closest('.clip');
  if (el && !e.target.closest('[data-edge]')) selectElement(el, e);
  else if (e.target.closest('#ruler')) seek(cursorTime(e));
};
sequence.ondblclick = (e) => {
  if (e.target.closest('.clip') && !e.target.closest('[data-edge],[data-slip]')) trimPanel();
};
$('#ruler').onpointerdown = (e) => {
  if (e.button !== 0) return;
  e.currentTarget.setPointerCapture(e.pointerId);
  seek(cursorTime(e));
};
$('#ruler').onpointermove = (e) => {
  if (e.currentTarget.hasPointerCapture(e.pointerId)) seek(cursorTime(e));
};

// Reuse local, project-owned media. Reversing back points at the original source.
const playheadSource = (s, i) =>
  sourceTime(s, clamp(pos - startOf(i), 0, Math.max(0, s.duration - 0.001)));
const frameIndex = (seconds, duration) =>
  clamp(Math.floor(seconds * 24 + 1e-5), 0, Math.max(0, Math.round(duration * 24) - 1));
function frameClock(seconds, duration) {
  const frame = frameIndex(seconds, duration);
  return fmt(frame / 24) + '.' + String(frame % 24).padStart(2, '0');
}
function frameSpec(id, seconds) {
  const frame = frameIndex(seconds, A[id].duration);
  // Round up to a millisecond within the displayed frame, never into the previous one.
  return { id, operation: 'freeze', start: Math.ceil((frame * 1000) / 24) / 1000 };
}
function stepAsset(delta) {
  const v = $('#body video.previewMedia');
  if (!v || !v.readyState) return;
  v.pause();
  const duration = A[body.dataset.asset].duration;
  const target = frameIndex(v.currentTime, duration) + delta;
  v.currentTime = clamp((target + 0.01) / 24, 0, duration - 0.001);
  $('#assetPosition').textContent = frameClock(v.currentTime, duration);
}
async function derivedMedia(p, spec) {
  const { id, operation, start, duration } = spec,
    a = A[id],
    frame = operation === 'freeze'||operation === 'last-frame';
  const cached = frame
    ? p.assets.find((x) => x.frameOf === id && (operation==='last-frame'?x.frameEnd===start:x.frameAt===start))
    : a.reverseOf
      ? A[a.reverseOf]
      : p.assets.find(
          (x) => x.reverseOf === id && x.reverseStart === start && x.reverseLength === duration,
        );
  if (cached) return cached;
  if (deriving) {
    tell('Finishing the previous clip first.');
    return;
  }
  deriving = true;
  const status = $('#localEdit');
  status.hidden = false;
  status.innerHTML = icon('LoaderCircle', 'spin') + (frame ? 'Saving frame…' : 'Reversing clip…');
  try {
    const asset = await api(endpoint('/extract'), 'POST', spec);
    if (project !== p) return;
    if (!A[asset.id]) {
      A[asset.id] = asset;
      p.assets.unshift(asset);
      filter = 'all';
      mediaBin();
    }
    return asset;
  } finally {
    status.hidden = true;
    deriving = false;
  }
}
async function referenceFrame(fromMedia = false) {
  stop();
  const p = project;
  const v = fromMedia ? $('#body video.previewMedia') : null;
  if (fromMedia && !v) return;
  if (v) v.pause();
  const i = indexAt(pos),
    s = S.shots[i],
    a = A[v ? body.dataset.asset : s?.id];
  if (!a) return tell('Move the playhead onto a shot.');
  if (tags().filter((t) => t.a.kind === 'image').length >= 20)
    return tell('Remove an image reference first. The limit is 20.');
  const button = v ? $('#body [data-act=assetFrame]') : $('#frameReference');
  button.disabled = true;
  try {
    const seconds = v ? v.currentTime : a.kind === 'video' ? playheadSource(s, i) : 0;
    const image = a.kind === 'image' ? a : await derivedMedia(p, frameSpec(a.id, seconds));
    if (!image || p !== project) return;
    if (v && !v.isConnected) return tell('Frame saved in Media.');
    if (v) hide();
    const already = S.refs.includes(image.id);
    if (!already && !addRef(image.id, 'Used frame as reference')) return;
    const tag = tags().find((t) => t.a.id === image.id)?.tag;
    tell(already ? tag + ' is already attached.' : 'Added ' + tag + ' to References.');
    $('#refs [data-replace="' + image.id + '"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  } finally {
    button.disabled = false;
  }
}
async function derive(operation) {
  stop();
  const freeze = operation === 'freeze';
  if (freeze) {
    const index = indexAt(pos);
    if (index < 0 || A[S.shots[index].id].kind !== 'video')
      return tell('Place the playhead on a video to freeze a frame.');
    lane = 'video';
    selected = index;
    highlightClips();
  }
  const s = currentClip(),
    i = selected,
    p = project;
  if (!s || A[s.id].kind !== 'video') return tell('Select a video clip.');
  const a = A[s.id],
    rate = s.speed || 1;
  const at = roundTime(pos - clipStart());
  const left = at >= 0.1,
    right = roundTime(s.duration - at) >= 0.1;
  if (freeze && !fits('video', Number(left && right) + 1, 2)) return;
  const duration = roundTime(s.duration * rate);
  const spec = freeze
    ? frameSpec(s.id, playheadSource(s, i))
    : { id: s.id, operation, start: s.start, duration };
  const original = JSON.stringify(s);
  const asset = await derivedMedia(p, spec);
  if (!asset) return;
  if (
    p !== project ||
    currentClip() !== s ||
    i !== selected ||
    original !== JSON.stringify(s) ||
    trimDrag
  )
    return tell('Selection changed. The result is available in Media.');
  stop();
  if (freeze) {
    const split = left && right;
    const after = split || (!right && left);
    const still = { id: asset.id, start: 0, duration: 2, ...(s.fit==='cover'?{fit:'cover'}:{}) };
    edit('Froze frame', () => {
      if (split) S.shots.splice(i, 1, part(s, 0, at), still, part(s, at, s.duration));
      else S.shots.splice(i + Number(after), 0, still);
      selected = i + Number(after);
      pos = clipStart();
    });
    tell('Inserted a 2 s still. Drag an edge to change the hold.');
  } else {
    const offset = a.reverseOf
      ? roundTime(Math.max(a.reverseStart, a.reverseStart + a.reverseLength - s.start - duration))
      : 0;
    const length = Math.min(s.duration, roundTime((asset.duration - offset) / rate));
    if (length < 0.1) return tell('Trim a slightly longer section before reversing.');
    edit(a.reverseOf ? 'Restored forward playback' : 'Reversed video', () => {
      S.shots[i] = { ...s, id: asset.id, start: offset, duration: length };
      pos = clipStart() + clamp(at, 0, length - 0.001);
    });
  }
}

// Keep prompt references attached to the same assets when numbering changes.
function updateTags(old, from = null, to = null) {
  const next = tags();
  const map = new Map(
    old.map((t) => {
      const id = t.a.id === from ? to : t.a.id;
      const keep = next.find((n) => (t.guide ? n.guide : !n.guide && n.a.id === id));
      return [t.tag, keep?.tag || ''];
    }),
  );
  S.prompt = S.prompt.replace(/@(Image|Audio|Video)\d+\b/g, (tag) => map.get(tag) ?? tag);
}
function removeRef(id) {
  const old = tags();
  edit(id === 'all' ? 'Cleared references' : 'Removed reference', () => {
    if (id === 'all' || id === 'cue') S.guide = false;
    if (id === 'all' || id === 'timeline') delete S.timelineRef;
    S.refs = id === 'all' ? [] : S.refs.filter((r) => r !== id);
    updateTags(old);
  });
}
function replaceRef(from, id) {
  const index = S.refs.indexOf(from);
  if (index < 0) return tell('Reference has changed. Select it again.');
  if (from === id) return;
  if (S.refs.includes(id) || (S.mode === 'continue' && S.previous === id))
    return tell('Already selected.');
  const old = tags(),
    kind = A[id].kind;
  if (
    old.filter((t) => t.a.kind === kind && (t.guide || t.a.id !== from)).length >=
    (kind === 'image' ? 20 : 5)
  )
    return tell('Reference limit reached.');
  edit('Replaced reference', () => {
    S.refs[index] = id;
    updateTags(old, from, id);
  });
}
const modLabel = onMac ? '⌘' : 'Ctrl';
const menuButton = (act, text, ic, key = '', disabled = false) =>
  `<button data-act="${act}" ${disabled ? 'disabled' : ''}>${icon(ic)}${text}<kbd>${key}</kbd></button>`;
function closeClipMenu() {
  clipMenu.hidden = true;
  clipMenu.replaceChildren();
  $('#timeline [data-act=clipMenu]').setAttribute('aria-expanded', 'false');
}
function openClipMenu(x, y, focus = false) {
  stop();
  const s = currentClip(),
    a = s ? A[s.id] : null;

  const isMovie = a?.kind === 'video';
  const count = selectedClipIndices().length;
  const copied = clipCopy?.clips.length || 0;
  clipMenu.innerHTML = `<div class="menuLabel">${count > 1 ? count + ' clips selected' : s ? esc(a.name) + ' · ' + s.duration + ' s' : 'Timeline'}</div>
    ${s && a.kind !== 'image' ? `<label>${icon('Timer')}Speed<select id="speed" aria-label="Playback speed">${rates.map((r) => `<option value="${r}" ${r === (s.speed || 1) ? 'selected' : ''}>${r}×</option>`).join('')}</select></label>` : ''}
    ${
      isMovie
        ? menuButton('frameRef', 'Use frame as reference', 'ImagePlus', 'Shift F') +
          (typeof storyLocalAvailable==='function'&&storyLocalAvailable()?menuButton('continueBurst','Continue from last frame','Film','',!!activeJob()):'') +
          menuButton('reverse', a.reverseOf ? 'Play forward' : 'Play backwards', 'RotateCcw', 'R') +
          menuButton('freeze', 'Freeze at playhead', 'Camera', 'F')
        : ''
    }
    ${s ? menuButton('trim', slipLimit(s) ? 'Trim or slip…' : 'Trim clip…', 'SlidersHorizontal') + menuButton('split', 'Split at playhead', 'Scissors', 'S') + '<hr>' : ''}
    ${s && lane==='video' && a.origin!=='timeline-gap' ? `<label>Framing<select id="menuFraming" aria-label="Selected clip framing"><option value="cover" ${s.fit==='cover'?'selected':''}>Fill frame</option><option value="contain" ${s.fit!=='cover'?'selected':''}>Entire image</option></select></label>` : ''}
    ${s && lane==='video' ? menuButton('procedural','Procedural FX…','Grid2x2') : ''}
    ${s ? menuButton('duplicate', 'Duplicate', 'Copy', 'Shift D') + menuButton('copy', count > 1 ? 'Copy ' + count + ' clips' : 'Copy clip', 'Copy', modLabel + ' C') : ''}
    ${menuButton('paste', 'Paste' + (copied > 1 ? ' ' + copied + ' clips' : '') + ' · ' + (pasteMode === 'append' ? 'Append' : 'Insert'), 'FolderPlus', modLabel + ' V', !copied)}
    ${s ? `<div class="moveRow">${menuButton('moveLeft', 'Left', 'MoveLeft', '', selected === 0)}${menuButton('moveRight', 'Right', 'MoveRight', '', selected === clipsFor(lane).length - 1)}</div><hr>` + menuButton('remove', count > 1 ? 'Remove ' + count + ' clips' : 'Remove clip', 'Trash2', 'X') : ''}<hr>${menuButton('shortcuts','Keyboard shortcuts','CircleHelp','?')}`;
  if ($('#speed')) $('#speed').onchange = (e) => changeSpeed(+e.target.value);
  if ($('#menuFraming')) $('#menuFraming').onchange = e => setClipFraming(
    multiClips.has(selected) ? [...multiClips] : [selected], e.target.value);
  clipMenu.hidden = false;
  $('#timeline [data-act=clipMenu]').setAttribute('aria-expanded', 'true');
  clipMenu.style.left = clamp(x, 6, innerWidth - clipMenu.offsetWidth - 6) + 'px';
  clipMenu.style.top =
    clamp(y - clipMenu.offsetHeight - 4, 6, innerHeight - clipMenu.offsetHeight - 6) + 'px';
  if (focus) clipMenu.querySelector('button:enabled,select')?.focus({ preventScroll: true });
}
sequence.oncontextmenu = (e) => {
  const el = e.target.closest('.clip');
  if (!el) return;
  e.preventDefault();
  if (trimDrag) return;
  document.activeElement?.blur();
  stop();
  selectElement(el, e, true, true);
  openClipMenu(e.clientX, e.clientY + 10);
};
document.addEventListener('pointerdown', (e) => {
  if (!clipMenu.hidden && !e.target.closest('#clipMenu,[data-act=clipMenu]')) closeClipMenu();
  const settings=$('#placementSettings');if(settings?.open&&!e.target.closest('#placementSettings'))settings.open=false;
});
clipMenu.addEventListener('click', (e) => {
  if (e.target.closest('button')) closeClipMenu();
});
document.addEventListener('change',e=>{if(['assetPlacement','assetPlacementLength'].includes(e.target.id))syncPlacementControls();});
document.addEventListener("keydown",e=>{if(e.key==='Escape'&&$('#placementSettings')?.open){$('#placementSettings').open=false;$('#placementSettings summary')?.focus();}});
window.addEventListener('resize', closeClipMenu);
$('#scroll').addEventListener('scroll', closeClipMenu);
function shortcuts() {
  const rows = [
    ['Slip a trimmed clip', 'Drag ↔ Slip'],
    ['Slip at timeline scale', slipKey + ' + drag'],
    ['Cancel a trim or slip', 'Esc'],
    ['Remove selected clip', 'X / Delete / Backspace'],
    ['Duplicate', 'Shift D'],
    ['Select a range of clips', 'Shift + click'],
    ['Copy selection / paste', modLabel + ' C / ' + modLabel + ' V'],
    ['Split at playhead', 'S'],
    ['Play backwards / forward', 'R'],
    ['Use frame as reference', 'Shift F'],
    ['Freeze video at playhead', 'F'],
    ['Play / pause', 'Space'],
    ['Step one frame', '← / →'],
    ['Set export IN / OUT at playhead', 'I / O'],
    ['Step one second', 'Shift ← / →'],
    ['Undo / redo', modLabel + ' Z / ' + modLabel + ' Shift Z'],
    ['Save now', modLabel + ' S'],
    ['Show shortcuts', 'Ctrl + / (or ?)'],
  ];
  show(
    'Keyboard shortcuts',
    `<p>Drag an edge to trim. Hover over a trimmed video or music clip and drag ↔ Slip left for earlier material or right for later. Both cuts stay fixed. Drag the clip body to reorder. Shift-click to select a range, then copy it. Open the Add placement control and choose Paste: Append or Paste: Insert before pasting. Insert splits the clip at the playhead and shifts only the copied track.</p>
    <div class="keyRows">${rows.map(([label, key]) => `<div>${label}<kbd>${key}</kbd></div>`).join('')}</div>
    <p>Shift F also works in a Media video. It attaches a still without changing the cut. F inserts a 2 s hold. Removing a clip leaves its file in Media. Text fields keep their usual shortcuts.</p>`,
  );
}
Object.assign(handlers, {
  shortcuts,
  clipMenu: (b) => {
    if (!clipMenu.hidden) return closeClipMenu();
    const box = b.getBoundingClientRect();
    openClipMenu(box.left, box.top, true);
  },
  split: splitClip,
  copy: copyClip,
  paste: pasteClip,
  pasteMode: togglePasteMode,
  duplicate: () =>
    insertClip(
      lane,
      currentClip(),
      selected + 1,
      lane === 'audio' ? 'Duplicated music' : 'Duplicated shot',
    ),
  remove: removeClip,
  trim: trimPanel,
  saveTrim,
  left: () => {
    hide();
    reorder(lane, selected, selected - 1);
  },
  right: () => {
    hide();
    reorder(lane, selected, selected + 1);
  },
  moveLeft: () => reorder(lane, selected, selected - 1),
  moveRight: () => reorder(lane, selected, selected + 1),
  reverse: () => derive('reverse'),
  freeze: () => derive('freeze'),
  frameRef: () => referenceFrame(),
  assetFrame: () => referenceFrame(true),
  prevFrame: () => stepAsset(-1),
  nextFrame: () => stepAsset(1),
});
document.addEventListener('keydown', (e) => {
  if (trimDrag) {
    if (e.key === 'Escape') endTrim(false);
    e.preventDefault();
    return;
  }
  if (
    modal.open &&
    $('#body video.previewMedia') &&
    !e.altKey &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.isComposing
  ) {
    if (e.shiftKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      if (!e.repeat) referenceFrame(true).catch(report);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      stepAsset(e.key === 'ArrowLeft' ? -1 : 1);
    }
    return;
  }
  if ((e.ctrlKey && !e.metaKey && (e.code === 'Slash' || e.key === '/')) && !e.isComposing && !e.repeat && !$('#studio').hidden) { e.preventDefault(); if (modal.open) hide(); shortcuts(); return; }
  if (!project || modal.open || e.isComposing || e.defaultPrevented || e.altKey || $('#studio').hidden)
    return;
  if (e.key === 'Escape' && !clipMenu.hidden) {
    closeClipMenu();
    return;
  }
  const key = e.key.toLowerCase(),
    mod = e.metaKey || e.ctrlKey;
  if (mod && key === 's') {
    e.preventDefault();
    if (!e.repeat) flush().catch(report);
    return;
  }
  if (e.target.closest('input,textarea,select,[contenteditable]')) return;
  if (mod && ['c', 'v'].includes(key) && !window.getSelection()?.isCollapsed) return;
  let act = null;
  if (mod) {
    if (key === 'z') act = e.shiftKey ? 'redo' : 'undo';
    else if (key === 'c' && !e.shiftKey && currentClip()) act = 'copy';
    else if (key === 'v' && !e.shiftKey && clipCopy) act = 'paste';
  } else if (e.code === 'Space' && !e.target.matches('button')) act = 'play';
  else if (key === '?' || (e.shiftKey && e.code === 'Slash')) act = 'shortcuts';
  else if (key === 'd' && e.shiftKey) act = 'duplicate';
  else if (!e.shiftKey && ['backspace', 'delete', 'x'].includes(key)) act = 'remove';
  else if (!e.shiftKey && key === 's') act = 'split';
  else if (key === 'f') act = e.shiftKey ? 'frameRef' : 'freeze';
  else if (!e.shiftKey && key === 'r') act = 'reverse';
  else if (!e.shiftKey && key === 'i') act = 'exportIn';
  else if (!e.shiftKey && key === 'o') act = 'exportOut';
  else if (key === 'arrowright' || key === 'arrowleft') {
    e.preventDefault();
    stop();
    closeClipMenu();
    seek(pos + (key === 'arrowright' ? 1 : -1) * (e.shiftKey ? 1 : 1 / 24));
    return;
  }
  if (!act) return;
  e.preventDefault();
  if (e.repeat) return;
  closeClipMenu();
  Promise.resolve(handlers[act]()).catch(report);
});
