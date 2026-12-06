const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("kvant", {
  send: (payload, chatId) => {
    const request = payload && typeof payload === "object"
      ? payload
      : { text: payload, chatId };
    return ipcRenderer.invoke("kvant:send", request);
  },
  saveAttachments: (items) => ipcRenderer.invoke("attachment:save", items),
  removeAttachment: (id) => ipcRenderer.invoke("attachment:remove", id),
  getSettings: () => ipcRenderer.invoke("kvant:settings"),
  getSecrets: () => ipcRenderer.invoke("kvant:secrets"),
  setTitleBarColor: (color, symbolColor) => ipcRenderer.invoke("window:titlebar", color, symbolColor),
  onReply: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("kvant:reply", listener);
    return () => ipcRenderer.removeListener("kvant:reply", listener);
  },
  onBusy: (callback) => {
    const listener = (_event, value) => callback(value);
    ipcRenderer.on("kvant:busy", listener);
    return () => ipcRenderer.removeListener("kvant:busy", listener);
  },
});
