const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("kvantAuth", {
  submit: (value) => ipcRenderer.send("auth:submit", value),
  cancel: () => ipcRenderer.send("auth:cancel"),
  onPrompt: (callback) => {
    const listener = (_event, kind) => callback(kind);
    ipcRenderer.on("auth:prompt", listener);
    return () => ipcRenderer.removeListener("auth:prompt", listener);
  },
});
