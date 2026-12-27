(() => {
const api = window.api;
const isMac = api.platform === 'darwin';
const VIRTUAL = /keysound mic|cable input|vb-audio|blackhole|voicemeeter|loopback audio|soundflower/i;
const PREFERRED = /keysound mic|cable input|blackhole 2ch/i;
const VIRTUAL_ANY = /keysound mic|cable|vb-audio|blackhole|voicemeeter|loopback audio|soundflower/i;

const $ = (id) => document.getElementById(id);

let cfg;
let outs = [];
let ins = [];
let failedHotkeys = new Set();

// Two audio engines: one feeds the virtual mic, one feeds your own headphones.
const cable = { on: false };
const monitor = { on: true };
let micGain = null;
let micStream = null;
let micNode = null;

// (Re)creates both engines. Needed at start, and again whenever the system audio service
// restarts or devices change, because the old outputs can go silently dead.
function buildEngines() {
  for (const e of [cable, monitor]) {
    if (e.ctx) e.ctx.close().catch(() => {});
    e.ctx = new AudioContext({ latencyHint: 'interactive' });
    e.gain = e.ctx.createGain();
    e.gain.connect(e.ctx.destination);
    e.lastTime = -1;
  }
  micGain = cable.ctx.createGain();
  micGain.connect(cable.ctx.destination);
  micNode = null;
  // Taps everything sent to the virtual mic (sounds + voice) for the level meter.
  cable.analyser = cable.ctx.createAnalyser();
  cable.analyser.fftSize = 1024;
  cable.gain.connect(cable.analyser);
  micGain.connect(cable.analyser);
}
buildEngines();

let rebuilding = null;
function rebuildAudio() {
  if (!rebuilding) {
    rebuilding = (async () => {
      playing.clear();
      document.querySelectorAll('.pad.playing').forEach((p) => p.classList.remove('playing'));
      buildEngines();
      await applyRouting();
    })().finally(() => { rebuilding = null; });
  }
  return rebuilding;
}

// Watchdog: an engine that is switched on but whose clock has stopped is dead. Rebuild it.
setInterval(() => {
  if (!cfg || rebuilding) return;
  let dead = false;
  for (const e of [cable, monitor]) {
    if (!e.on) { e.lastTime = -1; continue; }
    if (e.ctx.state === 'closed' || (e.ctx.state === 'running' && e.ctx.currentTime === e.lastTime)) dead = true;
    if (e.ctx.state === 'suspended' || e.ctx.state === 'interrupted') e.ctx.resume().catch(() => {});
    e.lastTime = e.ctx.currentTime;
  }
  if (dead) { console.warn('Audio engine stalled; rebuilding'); rebuildAudio(); }
}, 2000);

const buffers = new Map(); // sound id -> AudioBuffer
const playing = new Map(); // sound id -> AudioBufferSourceNode[]

/* ---------- persistence ---------- */

let saveTimer = null;
async function saveNow() {
  clearTimeout(saveTimer);
  const failed = await api.saveConfig(cfg);
  failedHotkeys = new Set(failed);
  paintHotkeys();
}
function saveSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 300);
}

/* ---------- devices and routing ---------- */

function resolve(list, saved) {
  if (!saved) return null;
  return list.find((d) => d.deviceId === saved.id) || list.find((d) => saved.label && d.label === saved.label) || null;
}

async function refreshDevices() {
  const all = await navigator.mediaDevices.enumerateDevices();
  const real = (d) => d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications';
  outs = all.filter((d) => d.kind === 'audiooutput' && real(d));
  ins = all.filter((d) => d.kind === 'audioinput' && real(d) && !VIRTUAL_ANY.test(d.label));

  const current = resolve(outs, cfg.output);
  if (!current || !VIRTUAL.test(current.label)) {
    // Nothing usable chosen yet: switch to a virtual cable as soon as one exists.
    const auto = outs.find((d) => PREFERRED.test(d.label)) || outs.find((d) => VIRTUAL.test(d.label));
    if (auto) {
      cfg.output = { id: auto.deviceId, label: auto.label };
      saveSoon();
    }
  }
  fillSelects();
  paintBanner();
  await applyRouting();
}

// Devices changed (plugged in, removed, or the audio service restarted): start clean.
let deviceTimer = null;
let deviceSignature = '';
function onDeviceChange() {
  clearTimeout(deviceTimer);
  deviceTimer = setTimeout(async () => {
    const all = await navigator.mediaDevices.enumerateDevices();
    const signature = all.map((d) => d.kind + d.deviceId + d.label).sort().join('|');
    if (signature === deviceSignature) return; // nothing really changed
    deviceSignature = signature;
    buildEngines();
    await refreshDevices();
  }, 600);
}

function fillSelect(el, fixed, list, saved) {
  el.textContent = '';
  for (const [value, text] of fixed) el.add(new Option(text, value));
  for (const d of list) el.add(new Option(d.label || 'Unnamed device', d.deviceId));
  const match = resolve(list, saved);
  el.value = match ? match.deviceId : (saved && fixed.some(([v]) => v === saved.id) ? saved.id : fixed[0][0]);
}

function fillSelects() {
  fillSelect($('output'), [['', 'None (not set up yet)']], outs, cfg.output);
  fillSelect($('monitor'), [['default', 'System default'], ['off', 'Off']], outs, cfg.monitor);
  fillSelect($('mic'), [['default', 'System default microphone']], ins, cfg.mic);
}

let tipDismissed = false;
let installState = null; // null | 'busy' | { ok, message }
let cableWatch = null;

async function installCable() {
  installState = 'busy';
  paintBanner();
  installState = await api.installCable();
  paintBanner();
  // The new device can take a moment to appear; watch for it and connect on its own.
  clearInterval(cableWatch);
  let tries = 0;
  cableWatch = setInterval(async () => {
    const all = await navigator.mediaDevices.enumerateDevices();
    const found = all.some((d) => d.kind === 'audiooutput' && VIRTUAL.test(d.label));
    if (found || ++tries > 200) clearInterval(cableWatch);
    if (found) { installState = null; onDeviceChange(); }
  }, 3000);
}

function paintBanner() {
  const b = $('banner');
  const st = $('status');
  const out = resolve(outs, cfg.output);
  const hasVirtual = outs.some((d) => VIRTUAL.test(d.label));
  b.textContent = '';
  if (out && VIRTUAL.test(out.label)) {
    st.className = 'status live';
    st.lastElementChild.textContent = 'Live on ' + out.label.replace(/\s*\(.*\)$/, '');
    b.className = 'banner ok';
    b.hidden = tipDismissed;
    const micName = isMac ? out.label : 'CABLE Output (VB-Audio Virtual Cable)';
    const text = el('span');
    text.append('In your call or game, set the microphone to ', el('b', '', micName), '. Your sound keys play there.');
    const close = el('button', 'close', '✕');
    close.title = 'Hide this tip';
    close.addEventListener('click', () => { tipDismissed = true; b.hidden = true; });
    b.append(el('span', 'dot'), text, close);
    return;
  }
  st.className = 'status setup';
  st.lastElementChild.textContent = 'Setup needed';
  b.className = 'banner warn';
  b.hidden = false;
  const name = isMac ? 'KeySound Mic' : 'VB-CABLE';
  const a = el('a', '', 'Install ' + name + ' (free)');
  a.href = 'https://vb-audio.com/Cable/';
  a.target = '_blank';
  const step = (n, ...content) => {
    const row = el('div', 'step');
    const text = el('span');
    text.append(...content);
    row.append(el('i', '', String(n)), text);
    return row;
  };
  const steps = el('div', 'steps');
  if (hasVirtual && !out) {
    steps.append(
      step(1, 'Pick your virtual device under "Virtual mic" on the left.'),
      step(2, 'Choose that same device as the microphone in your call or game.'));
  } else {
    const btn = el('button', 'btn primary', installState === 'busy' ? 'Installing…' : 'Install ' + name);
    btn.disabled = installState === 'busy';
    btn.addEventListener('click', installCable);
    a.textContent = 'download it yourself';
    steps.append(
      isMac ? step(1, btn, ' Your Mac asks for your password once.')
        : step(1, btn, ' (free, one time) or ', a, ', then restart your PC.'),
      step(2, 'KeySound connects to it automatically once it is installed.'),
      step(3, `In Discord, Zoom or your game, choose ${isMac ? name : 'CABLE Output'} as the microphone.`));
  }
  const wrong = out ? out.label.replace(/\s*\(.*\)$/, '') : '';
  b.append(
    el('div', 'banner-title', out ? `"${wrong}" is not a virtual microphone` : 'One-time setup: add a virtual microphone'),
    el('div', 'banner-sub', out
      ? 'Sounds sent there only play out loud on this computer, so Discord and other apps cannot hear them. You need a virtual audio cable:'
      : 'Sounds need a virtual audio cable to reach other people. Until then, only you hear them.'),
    steps);
  if (installState && installState !== 'busy') {
    b.append(el('div', 'install-note' + (installState.ok ? '' : ' bad'), installState.message));
  }
}

async function applyRouting() {
  const out = resolve(outs, cfg.output);
  cable.on = false;
  if (out) {
    try {
      await cable.ctx.setSinkId(out.deviceId);
      cable.on = true;
      cable.virtual = VIRTUAL.test(out.label);
    } catch (err) {
      console.warn('Could not open virtual mic device', err.message);
    }
  }
  monitor.on = cfg.monitor.id !== 'off';
  if (monitor.on) {
    const m = cfg.monitor.id === 'default' ? null : resolve(outs, cfg.monitor);
    if (m && out && m.deviceId === out.deviceId) {
      monitor.on = false; // same device as the virtual mic: avoid playing twice
    } else {
      try { await monitor.ctx.setSinkId(m ? m.deviceId : ''); } catch (err) { console.warn(err.message); }
    }
  }
  applyVolumes();
  await applyMic();
}

function applyVolumes() {
  cable.gain.gain.value = cfg.masterVolume;
  monitor.gain.gain.value = cfg.monitorVolume;
  micGain.gain.value = cfg.micVolume;
}

function paintUpdate(update) {
  const bar = $('updateBar');
  bar.hidden = !update;
  if (!update) return;
  const text = $('updateText');
  const btn = $('updateBtn');
  text.textContent = '';
  const name = document.createElement('b');
  name.textContent = 'KeySound ' + update.version;
  text.append(name, update.state === 'ready' ? ' is ready to install.'
    : update.state === 'downloading' ? ' is downloading…' : ' is available.');
  btn.hidden = update.state === 'downloading';
  btn.textContent = update.state === 'ready' ? 'Restart and update' : 'Download';
}

function setMicNote(text) {
  const note = $('micNote');
  note.textContent = text;
  note.hidden = !text;
}

async function openMic(deviceId) {
  return navigator.mediaDevices.getUserMedia({
    audio: {
      deviceId: deviceId ? { exact: deviceId } : undefined,
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false
    }
  });
}

async function applyMic() {
  if (micNode) { micNode.disconnect(); micNode = null; }
  if (micStream) { micStream.getTracks().forEach((t) => t.stop()); micStream = null; }
  if (!cfg.micEnabled) return setMicNote('');
  // Never send the live mic to real speakers: that only causes echo and feedback.
  if (!cable.on || !cable.virtual) return setMicNote('Your voice is added once the virtual mic is set up.');
  const chosen = resolve(ins, cfg.mic);
  try {
    micStream = await openMic(chosen && chosen.deviceId);
    if (VIRTUAL_ANY.test(micStream.getAudioTracks()[0].label)) {
      // The system default mic is the virtual cable itself: mixing it would feed back.
      // Use the first real microphone instead.
      micStream.getTracks().forEach((t) => t.stop());
      micStream = null;
      if (!ins.length) return setMicNote('No real microphone found. Plug one in or pick it above.');
      micStream = await openMic(ins[0].deviceId);
    }
    micNode = cable.ctx.createMediaStreamSource(micStream);
    micNode.connect(micGain);
    cable.ctx.resume();
    setMicNote('');
  } catch (err) {
    console.warn('Microphone unavailable', err.message);
    micStream = null;
    setMicNote(/denied|permission|notallowed/i.test(err.name + err.message)
      ? (isMac ? 'Microphone access is blocked. Allow KeySound under System Settings → Privacy & Security → Microphone.'
        : 'Microphone access is blocked. Turn on "Let desktop apps access your microphone" in Windows Settings → Privacy & security → Microphone.')
      : 'Could not open the microphone (' + err.message + '). Pick another one above.');
  }
}

// Level meter: shows what KeySound is sending to the virtual mic right now.
const meterData = new Float32Array(1024);
let meterLevel = 0;
setInterval(() => {
  const bar = $('sendLevel');
  if (!bar || document.hidden) return;
  let peak = 0;
  if (cable.on && cable.analyser) {
    cable.analyser.getFloatTimeDomainData(meterData);
    for (const v of meterData) peak = Math.max(peak, Math.abs(v));
  }
  meterLevel = Math.max(peak, meterLevel * 0.8);
  bar.style.width = Math.min(100, Math.round(Math.sqrt(meterLevel) * 100)) + '%';
  bar.classList.toggle('hot', meterLevel > 0.95);
}, 60);

/* ---------- playback ---------- */

async function getBuffer(sound) {
  if (!buffers.has(sound.id)) {
    const bytes = await api.readSound(sound.file);
    const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    buffers.set(sound.id, await monitor.ctx.decodeAudioData(ab));
  }
  return buffers.get(sound.id);
}

function stop(id) {
  for (const src of playing.get(id) || []) {
    try { src.stop(); } catch { /* already ended */ }
  }
  playing.delete(id);
  paintPlaying(id);
}

function stopAll() {
  for (const id of [...playing.keys()]) stop(id);
}

async function play(id) {
  const sound = cfg.sounds.find((s) => s.id === id);
  if (!sound) return;
  let buf;
  try { buf = await getBuffer(sound); } catch (err) {
    console.warn('Could not load sound', sound.name, err.message);
    return;
  }
  if (rebuilding) await rebuilding;
  stop(id);
  const nodes = [];
  for (const engine of [cable, monitor]) {
    if (!engine.on) continue;
    engine.ctx.resume();
    const src = engine.ctx.createBufferSource();
    const g = engine.ctx.createGain();
    g.gain.value = sound.volume;
    src.buffer = buf;
    src.connect(g).connect(engine.gain);
    src.onended = () => {
      const list = playing.get(id);
      if (!list || !list.includes(src)) return;
      const rest = list.filter((n) => n !== src);
      if (rest.length) playing.set(id, rest); else playing.delete(id);
      paintPlaying(id);
    };
    src.start();
    nodes.push(src);
  }
  if (nodes.length) playing.set(id, nodes);
  paintPlaying(id, buf.duration);
}

/* ---------- hotkeys ---------- */

const CODE_MAP = {
  Space: 'Space', Enter: 'Return', Tab: 'Tab', Backspace: 'Backspace', Delete: 'Delete', Insert: 'Insert',
  Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown',
  ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
  Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';',
  Quote: "'", Comma: ',', Period: '.', Slash: '/', Backquote: '`',
  NumpadAdd: 'numadd', NumpadSubtract: 'numsub', NumpadMultiply: 'nummult', NumpadDivide: 'numdiv',
  NumpadDecimal: 'numdec'
};

function keyFromCode(code) {
  let m;
  if ((m = /^Key([A-Z])$/.exec(code))) return m[1];
  if ((m = /^Digit(\d)$/.exec(code))) return m[1];
  if ((m = /^Numpad(\d)$/.exec(code))) return 'num' + m[1];
  if (/^F([1-9]|1\d|2[0-4])$/.test(code)) return code;
  return CODE_MAP[code] || null;
}

function accelFromEvent(e) {
  const key = keyFromCode(e.code);
  if (!key) return null;
  const parts = [];
  if (e.ctrlKey) parts.push('Ctrl');
  if (e.metaKey) parts.push(isMac ? 'Command' : 'Super');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  parts.push(key);
  return parts.join('+');
}

function prettyAccel(accel) {
  if (!accel) return 'Set key';
  const names = { numadd: 'Num +', numsub: 'Num -', nummult: 'Num *', numdiv: 'Num /', numdec: 'Num .', Return: 'Enter' };
  const mods = isMac ? { Ctrl: '⌃', Alt: '⌥', Shift: '⇧', Command: '⌘' } : { Super: 'Win' };
  const parts = accel.split(/\+(?=.)/).map((k) => mods[k] || names[k] || k.replace(/^num(\d)$/, 'Num $1'));
  if (!isMac) return parts.join('+');
  const key = parts.pop();
  return parts.join('') + (parts.length ? ' ' : '') + key;
}

let capture = null; // { button, apply }

function endCapture() {
  if (!capture) return;
  capture.button.classList.remove('capturing');
  capture = null;
  window.removeEventListener('keydown', onCaptureKey, true);
  api.suspendShortcuts(false).then(saveNow);
}

function onCaptureKey(e) {
  e.preventDefault();
  e.stopPropagation();
  if (e.code === 'Escape') return endCapture();
  const accel = accelFromEvent(e);
  if (!accel) return; // modifier alone: keep waiting
  // A key can belong to one action only.
  for (const s of cfg.sounds) if (s.hotkey === accel) s.hotkey = '';
  if (cfg.stopHotkey === accel) cfg.stopHotkey = '';
  capture.apply(accel);
  endCapture();
}

function startCapture(button, apply) {
  if (capture) endCapture();
  capture = { button, apply };
  button.classList.add('capturing');
  button.textContent = 'Press a key…';
  api.suspendShortcuts(true);
  window.addEventListener('keydown', onCaptureKey, true);
}

function paintHotkeys() {
  if (capture) return;
  for (const btn of document.querySelectorAll('.hotkey')) {
    const id = btn.dataset.id;
    const accel = id === '__stop__' ? cfg.stopHotkey : (cfg.sounds.find((s) => s.id === id) || {}).hotkey;
    const failed = failedHotkeys.has(id);
    btn.textContent = failed ? prettyAccel(accel) + ' ⚠' : prettyAccel(accel);
    btn.title = failed ? 'Another app or the system already uses this key. Pick a different one.'
      : 'Click, then press the key you want (Esc cancels)';
    btn.classList.toggle('unset', !accel);
    btn.classList.toggle('failed', failed);
  }
}

/* ---------- UI ---------- */

const systemDark = window.matchMedia('(prefers-color-scheme: dark)');

function applyTheme() {
  const choice = (cfg && cfg.theme) || 'system';
  const dark = choice === 'system' ? systemDark.matches : choice === 'dark';
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  for (const b of document.querySelectorAll('#theme button')) b.classList.toggle('on', b.dataset.theme === choice);
}
applyTheme();
systemDark.addEventListener('change', applyTheme);

const HUES = [250, 205, 160, 35, 340, 285, 185, 12];
const ICON_PLAY = '<svg class="i-play" viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M8 5.2v13.6a1 1 0 0 0 1.5.86l11.3-6.8a1 1 0 0 0 0-1.72L9.5 4.34A1 1 0 0 0 8 5.2z"/></svg>'
  + '<svg class="i-stop" viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><rect x="5" y="5" width="14" height="14" rx="2.5"/></svg>';
const ICON_X = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>';

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text) n.textContent = text;
  return n;
}

function fillRange(input) {
  const p = ((input.value - input.min) / (input.max - input.min)) * 100;
  input.style.setProperty('--p', p + '%');
}

function paintPlaying(id, duration) {
  const pad = document.querySelector(`.pad[data-id="${id}"]`);
  if (!pad) return;
  const on = playing.has(id);
  pad.classList.toggle('playing', on);
  const bar = pad.querySelector('.progress i');
  bar.style.animation = 'none';
  if (on && duration) {
    void bar.offsetWidth; // restart the animation
    bar.style.animation = `prog ${duration}s linear forwards`;
  }
}

function renderGrid() {
  const grid = $('grid');
  grid.textContent = '';
  const total = cfg.sounds.length;
  $('empty').hidden = total > 0;
  $('count').textContent = total ? `${total} sound${total === 1 ? '' : 's'}` : '';
  const q = $('search').value.trim().toLowerCase();
  const shown = cfg.sounds.filter((s) => !q || s.name.toLowerCase().includes(q));
  if (total && !shown.length) grid.append(el('div', 'no-match', 'No sounds match your search.'));

  for (const s of shown) {
    const pad = el('div', 'pad');
    pad.dataset.id = s.id;
    pad.style.setProperty('--h', s.hue);
    pad.classList.toggle('playing', playing.has(s.id));

    const hit = el('button', 'pad-hit');
    hit.title = 'Play / stop';
    const icon = el('span', 'pad-icon');
    icon.innerHTML = ICON_PLAY;
    hit.append(icon);
    hit.addEventListener('click', () => (playing.has(s.id) ? stop(s.id) : play(s.id)));

    const del = el('button', 'pad-del');
    del.innerHTML = ICON_X;
    del.title = 'Remove sound';
    del.addEventListener('click', () => {
      stop(s.id);
      buffers.delete(s.id);
      cfg.sounds = cfg.sounds.filter((x) => x.id !== s.id);
      api.removeSound(s.file);
      renderGrid();
      saveNow();
    });

    const body = el('div', 'pad-body');
    const name = el('input', 'name');
    name.value = s.name;
    name.spellcheck = false;
    name.title = 'Rename';
    name.addEventListener('input', () => { s.name = name.value; saveSoon(); });
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter') name.blur(); });

    const foot = el('div', 'pad-foot');
    const hk = el('button', 'hotkey');
    hk.dataset.id = s.id;
    hk.addEventListener('click', () => startCapture(hk, (accel) => { s.hotkey = accel; }));
    hk.addEventListener('contextmenu', (e) => { e.preventDefault(); s.hotkey = ''; saveNow(); });
    const vol = el('input');
    vol.type = 'range';
    vol.min = 0; vol.max = 1.5; vol.step = 0.01;
    vol.value = s.volume;
    vol.title = 'Volume of this sound';
    fillRange(vol);
    vol.addEventListener('input', () => { s.volume = Number(vol.value); fillRange(vol); saveSoon(); });
    foot.append(hk, vol);
    body.append(name, foot);

    const progress = el('div', 'progress');
    progress.append(el('i'));

    pad.append(hit, del, body, progress);
    grid.append(pad);
  }
  paintHotkeys();
}

function addSounds(list) {
  if (!list.length) return;
  for (const s of list) {
    s.hue = HUES[cfg.sounds.length % HUES.length];
    cfg.sounds.push(s);
  }
  $('search').value = '';
  renderGrid();
  saveNow();
}

function bindControls() {
  const browse = async () => addSounds(await api.pickSounds());
  $('addSounds').addEventListener('click', browse);
  $('emptyAdd').addEventListener('click', browse);
  $('emptyDemos').addEventListener('click', async () => addSounds(await api.addDemos()));
  $('stopAll').addEventListener('click', stopAll);
  $('search').addEventListener('input', renderGrid);

  for (const b of document.querySelectorAll('#theme button')) {
    b.addEventListener('click', () => { cfg.theme = b.dataset.theme; applyTheme(); saveNow(); });
  }

  const stopBtn = $('stopHotkey');
  stopBtn.dataset.id = '__stop__';
  stopBtn.addEventListener('click', () => startCapture(stopBtn, (accel) => { cfg.stopHotkey = accel; }));
  stopBtn.addEventListener('contextmenu', (e) => { e.preventDefault(); cfg.stopHotkey = ''; saveNow(); });

  const pick = (selectId, key, list) => $(selectId).addEventListener('change', async (e) => {
    const id = e.target.value;
    const d = list().find((x) => x.deviceId === id);
    cfg[key] = id ? { id, label: d ? d.label : '' } : null;
    paintBanner();
    await applyRouting();
    saveNow();
  });
  pick('output', 'output', () => outs);
  pick('monitor', 'monitor', () => outs);
  pick('mic', 'mic', () => ins);

  const micSection = $('mic').closest('.section');
  $('micEnabled').checked = cfg.micEnabled;
  micSection.classList.toggle('off', !cfg.micEnabled);
  $('micEnabled').addEventListener('change', async (e) => {
    cfg.micEnabled = e.target.checked;
    micSection.classList.toggle('off', !cfg.micEnabled);
    await applyMic();
    saveNow();
  });

  for (const key of ['masterVolume', 'monitorVolume', 'micVolume']) {
    const input = $(key);
    const paint = () => {
      fillRange(input);
      $(key + 'Val').textContent = Math.round(input.value * 100) + '%';
    };
    input.value = cfg[key];
    paint();
    input.addEventListener('input', () => {
      cfg[key] = Number(input.value);
      paint();
      applyVolumes();
      saveSoon();
    });
  }

  // Drag and drop audio files onto the window.
  window.addEventListener('dragover', (e) => { e.preventDefault(); document.body.classList.add('dragging'); });
  window.addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('dragging'); });
  window.addEventListener('drop', async (e) => {
    e.preventDefault();
    document.body.classList.remove('dragging');
    addSounds(await api.importFiles([...e.dataTransfer.files]));
  });
}

async function init() {
  document.body.classList.toggle('mac', isMac);
  cfg = await api.getConfig();
  if (!cfg.monitor) cfg.monitor = { id: 'default', label: '' };
  cfg.sounds.forEach((s, i) => { if (s.hue == null) s.hue = HUES[i % HUES.length]; });
  applyTheme();
  bindControls();
  renderGrid();

  api.onPlay(play);
  api.onStopAll(stopAll);
  api.onUpdate(paintUpdate);
  api.getUpdate().then(paintUpdate);
  $('updateBtn').addEventListener('click', () => api.applyUpdate());

  // Device names are only visible once microphone access is granted.
  if (await api.micAccess()) {
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: true });
      s.getTracks().forEach((t) => t.stop());
    } catch (err) {
      console.warn('Microphone permission denied', err.message);
    }
  }
  await refreshDevices();
  navigator.mediaDevices.addEventListener('devicechange', onDeviceChange);
  // First launch without a virtual cable: start its installer straight away.
  if (!cfg.cableOffered && !outs.some((d) => VIRTUAL.test(d.label))) {
    cfg.cableOffered = true;
    installCable();
  }
  await saveNow(); // registers hotkeys and reports any that are taken
  window.__ready = true;
}

// Self-check used by KEYSOUND_DIAG=1: sends a quiet beep to the virtual mic and listens for it there.
window.__diag = async () => {
  const report = {
    output: cfg.output && cfg.output.label, cableOn: cable.on, cableState: cable.ctx.state, cableSink: cable.ctx.sinkId,
    monitorOn: monitor.on, monitorState: monitor.ctx.state, micMixed: !!micNode, failedHotkeys: [...failedHotkeys],
    hotkeys: cfg.sounds.filter((s) => s.hotkey).map((s) => s.hotkey)
  };
  try {
    const all = await navigator.mediaDevices.enumerateDevices();
    const input = all.find((d) => d.kind === 'audioinput' && VIRTUAL_ANY.test(d.label));
    report.loopInput = input && input.label;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: input.deviceId },
      echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    const probe = new AudioContext();
    const analyser = probe.createAnalyser();
    probe.createMediaStreamSource(stream).connect(analyser);
    const data = new Float32Array(analyser.fftSize);
    const listen = async (ms) => {
      let peak = 0;
      const end = performance.now() + ms;
      while (performance.now() < end) {
        analyser.getFloatTimeDomainData(data);
        for (const v of data) peak = Math.max(peak, Math.abs(v));
        await new Promise((r) => setTimeout(r, 20));
      }
      return Number(peak.toFixed(4));
    };
    report.peakBefore = await listen(400);
    const osc = cable.ctx.createOscillator();
    const g = cable.ctx.createGain();
    g.gain.value = 0.05;
    osc.frequency.value = 660;
    osc.connect(g).connect(cable.gain);
    osc.start();
    report.peakDuringBeep = await listen(500);
    osc.stop();
    stream.getTracks().forEach((t) => t.stop());
    probe.close();
  } catch (err) {
    report.error = err.message;
  }
  return report;
};

window.__smoke = () => ({
  cards: document.querySelectorAll('.pad').length,
  playing: document.querySelectorAll('.pad.playing').length,
  outputs: outs.length,
  banner: $('banner').className,
  accel: accelFromEvent({ code: 'Numpad1', ctrlKey: true, shiftKey: true })
});

init();
})();
