'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('flatcoworker', {
  connect: (address, token) => ipcRenderer.invoke('flatcoworker:choose', 'gateway', address, token),
  providers: () => ipcRenderer.invoke('flatcoworker:choose', 'providers'),
});
