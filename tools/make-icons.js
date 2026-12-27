// Renders the app and tray icons from SVG. Run: npx electron tools/make-icons.js
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const bars = (xs, hs, mid, width, color) => xs.map((x, i) =>
  `<line x1="${x}" x2="${x}" y1="${mid - hs[i] / 2}" y2="${mid + hs[i] / 2}" stroke="${color}" stroke-width="${width}" stroke-linecap="round"/>`).join('');

const appIcon = (inset) => {
  const size = 1024 - inset * 2;
  const k = size / 1024;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8a6bff"/><stop offset="1" stop-color="#4aa8ff"/></linearGradient>
    <linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".22"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/></linearGradient>
  </defs>
  <g transform="translate(${inset} ${inset}) scale(${k})">
    <rect width="1024" height="1024" rx="230" fill="url(#g)"/>
    <rect width="1024" height="1024" rx="230" fill="url(#s)"/>
    ${bars([252, 382, 512, 642, 772], [150, 400, 620, 340, 150], 512, 74, '#fff')}
  </g></svg>`;
};

const trayTemplate = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 16 16">
  ${bars([2, 5, 8, 11, 14], [3, 8, 12, 7, 3], 8, 1.7, '#000')}</svg>`;

const jobs = [
  [appIcon(100), 1024, 1024, 'build/icon-mac.png'],
  [appIcon(0), 1024, 1024, 'build/icon-win.png'],
  [appIcon(0), 1024, 64, 'assets/tray.png'],
  [trayTemplate, 32, 32, 'assets/trayTemplate@2x.png'],
  [trayTemplate, 32, 16, 'assets/trayTemplate.png']
];

app.on('window-all-closed', () => {}); // keep running between renders

app.whenReady().then(async () => {
  for (const [svg, render, out, file] of jobs) {
    const win = new BrowserWindow({ width: render, height: render, show: false, frame: false, transparent: true, webPreferences: { offscreen: true } });
    await win.loadURL('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg));
    await new Promise((r) => setTimeout(r, 400));
    let img = await win.webContents.capturePage();
    if (img.getSize().width !== out) img = img.resize({ width: out, height: out, quality: 'best' });
    fs.writeFileSync(path.join(root, file), img.toPNG());
    console.log(file, img.getSize());
    win.destroy();
  }
  app.quit();
});
