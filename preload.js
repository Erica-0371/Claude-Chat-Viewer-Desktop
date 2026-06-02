const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  getConfig: () => ipcRenderer.invoke('get-config'),
  setConfig: (config) => ipcRenderer.invoke('set-config', config),
  selectDirectory: () => ipcRenderer.invoke('select-directory'),
  scanDirectory: (dirPath) => ipcRenderer.invoke('scan-directory', dirPath),
  loadConversation: (filePath) => ipcRenderer.invoke('load-conversation', filePath),
  saveFile: (content, defaultName) => ipcRenderer.invoke('save-file', { content, defaultName }),
  onFileAdded: (callback) => ipcRenderer.on('file-added', (_, meta) => callback(meta)),
  onFileChanged: (callback) => ipcRenderer.on('file-changed', (_, meta) => callback(meta)),
  onFileRemoved: (callback) => ipcRenderer.on('file-removed', (_, filePath) => callback(filePath))
});
