const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('api', {
  platform: process.platform,
  getConfig: () => ipcRenderer.invoke('config:get'),
  saveConfig: (cfg) => ipcRenderer.invoke('config:save', cfg),
  addDemos: () => ipcRenderer.invoke('sounds:demos'),
  installCable: () => ipcRenderer.invoke('cable:install'),
  pickSounds: () => ipcRenderer.invoke('sounds:pick'),
  importFiles: (files) => ipcRenderer.invoke('sounds:import', files.map((f) => webUtils.getPathForFile(f))),
  readSound: (file) => ipcRenderer.invoke('sounds:read', file),
  removeSound: (file) => ipcRenderer.invoke('sounds:remove', file),
  suspendShortcuts: (on) => ipcRenderer.invoke('shortcuts:suspend', on),
  micAccess: () => ipcRenderer.invoke('mic:access'),
  getUpdate: () => ipcRenderer.invoke('update:get'),
  applyUpdate: () => ipcRenderer.invoke('update:apply'),
  onUpdate: (fn) => ipcRenderer.on('update:state', (_e, state) => fn(state)),
  onPlay: (fn) => ipcRenderer.on('play', (_e, id) => fn(id)),
  onStopAll: (fn) => ipcRenderer.on('stop-all', () => fn())
});
