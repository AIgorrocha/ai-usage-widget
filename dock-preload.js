'use strict'

const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('dock', {
  expand: (id) => ipcRenderer.send('dock-expand', id),
  onColor: (fn) => ipcRenderer.on('dock-color', (_e, sev) => fn(sev))
})
