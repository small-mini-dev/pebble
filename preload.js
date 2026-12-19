const { contextBridge, ipcRenderer } = require('electron');

const on = (channel) => (fn) => ipcRenderer.on(channel, (_e, d) => fn(d));

contextBridge.exposeInMainWorld('pebble', {
  open: () => ipcRenderer.invoke('file:open'),
  openFolder: () => ipcRenderer.invoke('folder:open'),
  setFolder: (dir) => ipcRenderer.invoke('folder:set', dir),
  read: (p) => ipcRenderer.invoke('file:read', p),
  save: (data) => ipcRenderer.invoke('file:save', data),
  askUnsaved: (names) => ipcRenderer.invoke('dialog:unsaved', names),
  setTheme: (mode) => ipcRenderer.invoke('theme:set', mode),
  close: () => ipcRenderer.invoke('app:close'),
  run: (data) => ipcRenderer.invoke('run:start', data),
  stop: () => ipcRenderer.invoke('run:stop'),
  gitHead: (p) => ipcRenderer.invoke('git:head', p),
  gitStatus: () => ipcRenderer.invoke('git:status'),
  gitCommit: (msg) => ipcRenderer.invoke('git:commit', msg),
  agents: () => ipcRenderer.invoke('agent:list'),
  ask: (id, prompt) => ipcRenderer.invoke('agent:ask', { id, prompt }),
  stopAgent: () => ipcRenderer.invoke('agent:stop'),
  checkSyntax: (data) => ipcRenderer.invoke('syntax:check', data),
  onAgentDone: on('agent:done'),
  onRunData: on('run:data'),
  onRunExit: on('run:exit'),
  onCloseRequest: on('app:close-request'),
  onFileChange: on('fs:change'),
  onAgent: on('agent:event'),
});
