'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  const listener = (_event, ...args) => callback(...args);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('onboarding', {
  getState: () => ipcRenderer.invoke('onboarding:getState'),
  onState: (callback) => subscribe('onboarding:state', callback),
  addKey: (payload) => ipcRenderer.invoke('onboarding:addKey', payload),
  addAliyun: (payload) => ipcRenderer.invoke('onboarding:addAliyun', payload),
  addCustom: (payload) => ipcRenderer.invoke('onboarding:addCustom', payload),
  removeSource: (provider) => ipcRenderer.invoke('onboarding:removeSource', provider),
  importLegacy: () => ipcRenderer.invoke('onboarding:importLegacy'),
  finish: () => ipcRenderer.invoke('onboarding:finish'),
  openConsole: (key) => ipcRenderer.invoke('onboarding:openConsole', key),
});
