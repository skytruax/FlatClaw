'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const call = name => (...args) => ipcRenderer.invoke(`coworker:${name}`, ...args);
contextBridge.exposeInMainWorld('coworker', {
  appearance: call('appearance'),
  resume: call('resume'), connect: call('connect'), disconnect: call('disconnect'), updateKey: call('updateKey'),
  spaces: call('spaces'), files: call('files'), upload: call('upload'), save: call('save'),
  send: call('send'), stop: call('stop'), clear: call('clear'),
  library: call('library'), models: call('models'), model: call('model'), favorite: call('favorite'), changes: call('changes'),
  savedReplies: call('savedReplies'), undoEdit: call('undoEdit'),
  pickFolder: call('pickFolder'), releaseFolder: call('releaseFolder'), browse: call('browse'),
  readFile: call('readFile'), saveFile: call('saveFile'), findFiles: call('findFiles'),
  openSession: call('openSession'), sessionAction: call('sessionAction'), exportSession: call('exportSession'), decide: call('decide'),
  onChange: callback => ipcRenderer.on('coworker:change', (_, data) => callback(data)),
});
