const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("kvantSetup", {
  getConfig: () => ipcRenderer.invoke("setup:get"),
  save: (config) => ipcRenderer.invoke("setup:save", config),
  cancel: () => ipcRenderer.send("setup:cancel"),
});
