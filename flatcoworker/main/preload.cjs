'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const call = name => (...args) => ipcRenderer.invoke(`coworker:${name}`, ...args);
contextBridge.exposeInMainWorld('coworker', {
  resume: call('resume'), connect: call('connect'), disconnect: call('disconnect'), updateKey: call('updateKey'),
  spaces: call('spaces'), files: call('files'), upload: call('upload'), save: call('save'),
  send: call('send'), stop: call('stop'), clear: call('clear'),
  onChange: callback => ipcRenderer.on('coworker:change', (_, data) => callback(data)),
});
