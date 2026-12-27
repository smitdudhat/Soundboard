const { app, BrowserWindow, ipcMain, globalShortcut, dialog, systemPreferences, shell, Tray, Menu, nativeImage, net } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { execFile } = require('child_process');

const SMOKE = process.env.KEYSOUND_SMOKE === '1';
// The Windows installer runs the app once with this flag to set up the virtual cable.
const CABLE_ONLY = process.argv.includes('--install-cable');
const AUDIO_EXT = ['mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac', 'webm', 'opus'];

// Sounds are triggered from global hotkeys, not clicks, so playback must not need a user gesture.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

let win = null;
let tray = null;
let quitting = false;
let shortcutsSuspended = false;

const dataDir = () => app.getPath('userData');
const soundsDir = () => path.join(dataDir(), 'sounds');
const configPath = () => path.join(dataDir(), 'config.json');

const defaultConfig = () => ({
  sounds: [],
  output: null,
  monitor: { id: 'default', label: '' },
  mic: null,
  micEnabled: true,
  masterVolume: 1,
  monitorVolume: 0.6,
  micVolume: 1,
  stopHotkey: '',
  theme: 'system',
  autoUpdate: true,
  demoSeeded: false,
  cableOffered: false
});

let config = defaultConfig();

function loadConfig() {
  try {
    config = { ...defaultConfig(), ...JSON.parse(fs.readFileSync(configPath(), 'utf8')) };
  } catch {
    config = defaultConfig();
  }
}

function soundFile(name) {
  // Only ever touch files directly inside the sounds folder.
  return path.join(soundsDir(), path.basename(String(name)));
}

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function registerShortcuts() {
  globalShortcut.unregisterAll();
  const failed = [];
  if (shortcutsSuspended) return failed;
  const bind = (accel, id, fn) => {
    if (!accel) return;
    let ok = false;
    try { ok = globalShortcut.register(accel, fn); } catch { ok = false; }
    if (!ok) failed.push(id);
  };
  for (const s of config.sounds) bind(s.hotkey, s.id, () => send('play', s.id));
  bind(config.stopHotkey, '__stop__', () => send('stop-all'));
  return failed;
}

function importFiles(paths) {
  fs.mkdirSync(soundsDir(), { recursive: true });
  const added = [];
  for (const p of paths) {
    const ext = path.extname(p).slice(1).toLowerCase();
    if (!AUDIO_EXT.includes(ext)) continue;
    const id = crypto.randomUUID();
    const file = `${id}.${ext}`;
    try {
      fs.copyFileSync(p, soundFile(file));
      added.push({ id, file, name: path.basename(p, path.extname(p)), hotkey: '', volume: 1 });
    } catch { /* unreadable file: skip it */ }
  }
  return added;
}

function demoFiles() {
  const dir = path.join(__dirname, 'demo-sounds');
  try {
    return fs.readdirSync(dir).filter((f) => f.endsWith('.wav')).sort().map((f) => path.join(dir, f));
  } catch {
    return [];
  }
}

function showWindow() {
  if (!win) return createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function createTray() {
  const mac = process.platform === 'darwin';
  const icon = nativeImage.createFromPath(path.join(__dirname, 'assets', mac ? 'trayTemplate.png' : 'tray.png'));
  if (mac) icon.setTemplateImage(true);
  tray = new Tray(mac ? icon : icon.resize({ width: 32, height: 32 }));
  tray.setToolTip('KeySound');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open KeySound', click: showWindow },
    { label: 'Stop all sounds', click: () => send('stop-all') },
    { type: 'separator' },
    {
      label: 'Check for updates automatically',
      type: 'checkbox',
      checked: config.autoUpdate !== false,
      click: (item) => {
        config.autoUpdate = item.checked;
        fs.mkdirSync(dataDir(), { recursive: true });
        fs.writeFileSync(configPath(), JSON.stringify(config, null, 2));
        if (item.checked) checkForUpdates();
      }
    },
    { type: 'separator' },
    { label: 'Quit KeySound', click: () => { quitting = true; app.quit(); } }
  ]));
  if (!mac) tray.on('click', showWindow);
}

async function download(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(120000) });
  if (!res.ok) throw new Error(`Download failed (${res.status})`);
  return Buffer.from(await res.arrayBuffer());
}

// Installs the virtual cable. The system asks for the admin password itself; KeySound never sees it.
async function installCable() {
  if (process.platform === 'darwin') {
    // The KeySound Mic driver ships inside the app; macOS asks for the admin password itself.
    const base = app.isPackaged ? path.join(process.resourcesPath, 'drivers') : path.join(__dirname, 'drivers', 'mac');
    const q = (p) => '"' + p.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
    const osa = 'do shell script "/bin/sh " & quoted form of ' + q(path.join(base, 'install-driver.sh'))
      + ' & " " & quoted form of ' + q(path.join(base, 'KeySoundMic.driver'))
      + ' with prompt "KeySound needs to install its virtual microphone, KeySound Mic." with administrator privileges';
    await new Promise((resolve, reject) => execFile('osascript', ['-e', osa], (e, _out, stderr) => {
      if (!e) return resolve();
      reject(new Error(/-128|cancel/i.test(stderr) ? 'cancelled' : (stderr || e.message).trim()));
    }));
    return 'KeySound Mic is installed. KeySound connects to it in a few seconds. If it does not appear, restart your Mac once.';
  }
  if (process.platform === 'win32') {
    const dir = fs.mkdtempSync(path.join(app.getPath('temp'), 'keysound-'));
    const page = await (await fetch('https://vb-audio.com/Cable/', { signal: AbortSignal.timeout(30000) })).text();
    const links = page.match(/https:\/\/download\.vb-audio\.com\/Download_CABLE\/VBCABLE_Driver_Pack\d+\.zip/g) || [];
    const latest = links.sort((a, b) => Number(a.match(/Pack(\d+)/)[1]) - Number(b.match(/Pack(\d+)/)[1])).pop();
    if (!latest) throw new Error('Download link not found');
    const zip = path.join(dir, 'vbcable.zip');
    fs.writeFileSync(zip, await download(latest));
    const script = `Expand-Archive -LiteralPath '${zip}' -DestinationPath '${dir}' -Force; `
      + `Start-Process -FilePath '${path.join(dir, 'VBCABLE_Setup_x64.exe')}' -Verb RunAs`;
    await new Promise((resolve, reject) => execFile('powershell.exe', ['-NoProfile', '-Command', script],
      (e) => (e ? reject(e) : resolve())));
    return 'Click "Install Driver" in the VB-CABLE window, then restart your PC. KeySound connects to it automatically.';
  }
  throw new Error('Unsupported system');
}

function saveConfig() {
  fs.mkdirSync(dataDir(), { recursive: true });
  fs.writeFileSync(configPath(), JSON.stringify(config, null, 2));
}

// Windows only: is the VB-CABLE driver already on this PC?
function windowsCablePresent() {
  return new Promise((resolve) => execFile('powershell.exe', ['-NoProfile', '-Command',
    "@(Get-CimInstance Win32_SoundDevice | Where-Object { $_.Name -like '*VB-Audio*' }).Count"],
  (e, out) => resolve(!e && Number(String(out).trim()) > 0)));
}

async function installCableOnly() {
  try {
    loadConfig();
    if (!(await windowsCablePresent())) await installCable();
    config.cableOffered = true;
    saveConfig();
  } catch { /* KeySound offers the install again on first launch */ }
  app.quit();
}

/* ---------- updates ---------- */
// Windows: new versions are downloaded from the GitHub releases of this project and
// installed when the app restarts. macOS: the app is not signed with a Developer ID,
// so it cannot replace itself; it only tells the user that a new version exists.
const RELEASES_API = 'https://api.github.com/repos/smitdudhat/Soundboard/releases/latest';
const RELEASES_PAGE = 'https://github.com/smitdudhat/Soundboard/releases/latest';
let updateState = null; // { state: 'available' | 'ready', version }
let autoUpdater = null;

function setUpdateState(state) {
  updateState = state;
  send('update:state', state);
}

function isNewer(candidate, current) {
  const a = String(candidate).replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0);
  const b = String(current).split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  }
  return false;
}

async function checkForUpdates() {
  if (!app.isPackaged || SMOKE || config.autoUpdate === false) return;
  if (updateState && updateState.state === 'ready') return;
  try {
    if (process.platform === 'win32') {
      if (!autoUpdater) {
        autoUpdater = require('electron-updater').autoUpdater;
        // Set here rather than through app-update.yml, which the two-step Windows build does not ship.
        autoUpdater.setFeedURL({ provider: 'github', owner: 'smitdudhat', repo: 'Soundboard' });
        autoUpdater.autoDownload = true;
        autoUpdater.autoInstallOnAppQuit = true;
        autoUpdater.on('update-available', (info) => setUpdateState({ state: 'downloading', version: info.version }));
        autoUpdater.on('update-downloaded', (info) => setUpdateState({ state: 'ready', version: info.version }));
        autoUpdater.on('error', (err) => {
          console.warn('Update failed:', err.message);
          if (updateState && updateState.state === 'downloading') {
            setUpdateState({ state: 'available', version: updateState.version });
          }
        });
      }
      await autoUpdater.checkForUpdates();
    } else {
      const res = await net.fetch(RELEASES_API, { headers: { Accept: 'application/vnd.github+json' } });
      if (!res.ok) return;
      const tag = (await res.json()).tag_name;
      if (/^v?\d+\.\d+\.\d+$/.test(tag || '') && isNewer(tag, app.getVersion())) {
        setUpdateState({ state: 'available', version: tag.replace(/^v/, '') });
      }
    }
  } catch (err) {
    console.warn('Update check failed:', err.message);
  }
}

ipcMain.handle('update:get', () => updateState);
ipcMain.handle('update:apply', () => {
  if (updateState && updateState.state === 'ready' && autoUpdater) {
    quitting = true;
    autoUpdater.quitAndInstall(true, true);
  } else {
    shell.openExternal(RELEASES_PAGE);
  }
});

ipcMain.handle('cable:install', async () => {
  if (SMOKE) return { ok: false, message: 'Skipped in self-test.' };
  try {
    return { ok: true, message: await installCable() };
  } catch (err) {
    if (process.platform === 'darwin') {
      return { ok: false, message: err.message === 'cancelled'
        ? 'Install cancelled. Click the button above whenever you are ready.'
        : `The install did not work (${err.message}).` };
    }
    shell.openExternal('https://vb-audio.com/Cable/');
    return { ok: false, message: `Automatic install did not work (${err.message}). The download page is open in your browser instead.` };
  }
});

ipcMain.handle('config:get', () => config);
ipcMain.handle('sounds:demos', () => importFiles(demoFiles()));
ipcMain.handle('config:save', (_e, next) => {
  // autoUpdate is owned by the tray menu, not the window.
  config = { ...defaultConfig(), ...next, autoUpdate: config.autoUpdate };
  fs.mkdirSync(dataDir(), { recursive: true });
  fs.writeFileSync(configPath(), JSON.stringify(config, null, 2));
  return registerShortcuts();
});
ipcMain.handle('sounds:pick', async () => {
  const res = await dialog.showOpenDialog(win, {
    title: 'Add sounds',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Audio', extensions: AUDIO_EXT }]
  });
  return res.canceled ? [] : importFiles(res.filePaths);
});
ipcMain.handle('sounds:import', (_e, paths) => importFiles(Array.isArray(paths) ? paths : []));
ipcMain.handle('sounds:read', (_e, file) => fs.promises.readFile(soundFile(file)));
ipcMain.handle('sounds:remove', (_e, file) => {
  try { fs.unlinkSync(soundFile(file)); } catch { /* already gone */ }
});
ipcMain.handle('shortcuts:suspend', (_e, on) => {
  shortcutsSuspended = !!on;
  registerShortcuts();
});
ipcMain.handle('mic:access', async () => {
  if (SMOKE) return false;
  if (process.platform === 'darwin') {
    try { return await systemPreferences.askForMediaAccess('microphone'); } catch { return false; }
  }
  return true;
});

function createWindow() {
  win = new BrowserWindow({
    width: 1080,
    height: 720,
    minWidth: 820,
    minHeight: 480,
    backgroundColor: '#0e1014',
    title: 'KeySound',
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'assets', 'tray.png'),
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false // keep audio running while the window is hidden
    }
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());

  // Closing the window only hides it to the tray, so hotkeys keep working.
  win.on('close', (e) => {
    if (!quitting) {
      e.preventDefault();
      win.hide();
    }
  });
  win.on('closed', () => { win = null; });

  if (process.env.KEYSOUND_DIAG_OUT) {
    // Self-check: appends the renderer's console and a loopback report to the given file.
    const out = (line) => fs.appendFileSync(process.env.KEYSOUND_DIAG_OUT, line + '\n');
    out('started');
    win.webContents.on('console-message', (e) => out('[renderer] ' + e.message));
    win.webContents.on('did-finish-load', async () => {
      out('loaded');
      for (let i = 0; i < 90; i++) {
        if (await win.webContents.executeJavaScript('!!window.__ready')) break;
        if (i % 10 === 9) out('waiting for startup (microphone permission?)');
        await new Promise((r) => setTimeout(r, 1000));
      }
      await new Promise((r) => setTimeout(r, 1500));
      out('DIAG ' + JSON.stringify(await win.webContents.executeJavaScript('window.__diag()')));
    });
  }

  if (SMOKE) {
    let errors = 0;
    win.webContents.on('console-message', (e, level, message) => {
      const msg = typeof message === 'string' ? message : e.message;
      const lvl = typeof level === 'number' ? level : e.level;
      if (lvl === 3 || lvl === 'error') errors++;
      console.log('[renderer]', lvl, msg);
    });
    win.webContents.on('did-finish-load', () => {
      setTimeout(async () => {
        const failed = registerShortcuts();
        if (config.sounds[0]) send('play', config.sounds[0].id);
        await new Promise((r) => setTimeout(r, 400));
        const cards = await win.webContents.executeJavaScript('window.__smoke && window.__smoke()');
        if (process.env.KEYSOUND_SMOKE_SHOT) {
          fs.writeFileSync(process.env.KEYSOUND_SMOKE_SHOT, (await win.webContents.capturePage()).toPNG());
        }
        console.log('SMOKE', JSON.stringify(cards), 'failedHotkeys=' + JSON.stringify(failed), 'errors=' + errors);
        quitting = true;
        app.quit();
      }, 2500);
    });
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showWindow);
  app.whenReady().then(() => {
    if (CABLE_ONLY) return installCableOnly();
    if (SMOKE) app.setPath('userData', process.env.KEYSOUND_SMOKE_DIR);
    loadConfig();
    if (SMOKE && process.env.KEYSOUND_SMOKE_THEME) config.theme = process.env.KEYSOUND_SMOKE_THEME;
    if (SMOKE && process.env.KEYSOUND_SMOKE_FILE) {
      const f = process.env.KEYSOUND_SMOKE_FILE;
      const names = ['Airhorn', 'Drum roll', 'Applause', 'Sad trombone', 'Bruh', 'Victory'];
      const keys = ['Ctrl+Alt+Shift+F9', 'num1', 'num2', 'F13', '', 'Ctrl+Shift+V'];
      config.sounds = importFiles(names.map(() => f));
      config.sounds.forEach((s, i) => { s.name = names[i]; s.hotkey = keys[i]; s.volume = 0.03; });
    }
    if (!config.demoSeeded) {
      // First run: start with the bundled demo sounds.
      if (!config.sounds.length) config.sounds = importFiles(demoFiles());
      config.demoSeeded = true;
      if (!SMOKE) {
        fs.mkdirSync(dataDir(), { recursive: true });
        fs.writeFileSync(configPath(), JSON.stringify(config, null, 2));
      }
    }
    createWindow();
    if (!SMOKE || process.env.KEYSOUND_SMOKE_TRAY) createTray();
    registerShortcuts();
    if (SMOKE && process.env.KEYSOUND_SMOKE_UPDATE) {
      const [state, version] = process.env.KEYSOUND_SMOKE_UPDATE.split(':');
      updateState = { state, version };
    }
    setTimeout(checkForUpdates, 10 * 1000);
    setInterval(checkForUpdates, 6 * 60 * 60 * 1000);
    app.on('activate', () => {
      showWindow();
    });
  });
  app.on('before-quit', () => { quitting = true; });
  app.on('will-quit', () => globalShortcut.unregisterAll());
  app.on('window-all-closed', () => app.quit());
}
