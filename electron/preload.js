const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("gateDesktop", {
  isDesktop: true,
  notify: (payload) => ipcRenderer.invoke("gate:notify", payload),
  getAppVersion: () => ipcRenderer.invoke("gate:version"),
});
