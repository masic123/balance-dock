'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  const listener = (_event, ...args) => callback(...args);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('dock', {
  getState: () => ipcRenderer.invoke('state:get'),
  refresh: () => ipcRenderer.invoke('refresh'),
  onState: (callback) => subscribe('state', callback),
  onNavigate: (callback) => subscribe('ui:navigate', callback),
  ready: () => ipcRenderer.send('widget:ready'),
  resize: (height) => ipcRenderer.send('window:resize', height),
  hide: () => ipcRenderer.send('window:hide'),
  close: () => ipcRenderer.send('window:close'),
  openOnboarding: () => ipcRenderer.invoke('onboarding:open'),
  updateSettings: (patch) => ipcRenderer.invoke('settings:update', patch),
  saveAliyun: (credentials) => ipcRenderer.invoke('settings:saveAliyun', credentials),
  clearAliyun: () => ipcRenderer.invoke('settings:clearAliyun'),
  openRecharge: (accountId) => ipcRenderer.invoke('shell:openRecharge', accountId),
  openDoc: (docKey) => ipcRenderer.invoke('shell:openDoc', docKey),
});
