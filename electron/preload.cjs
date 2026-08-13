const { contextBridge, ipcRenderer } = require('electron')

const desktopHarness = Object.freeze({
  getState: () => ipcRenderer.invoke('harness:get-state'),
  chooseWorkspace: () => ipcRenderer.invoke('harness:choose-workspace'),
  restart: () => ipcRenderer.invoke('harness:restart'),
  openDataDirectory: () => ipcRenderer.invoke('harness:open-data-directory'),
  openLogDirectory: () => ipcRenderer.invoke('harness:open-log-directory'),
  onState: (listener) => {
    const handler = (_event, state) => listener(state)
    ipcRenderer.on('harness:state', handler)
    return () => ipcRenderer.removeListener('harness:state', handler)
  },
})

contextBridge.exposeInMainWorld('desktopHarness', desktopHarness)
