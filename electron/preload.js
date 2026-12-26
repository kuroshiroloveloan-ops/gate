const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("gateDesktop", {
  isDesktop: true,
  notify: (payload) => ipcRenderer.invoke("gate:notify", payload),
  getAppVersion: () => ipcRenderer.invoke("gate:version"),
  loadPrefs: () => ipcRenderer.invoke("gate:load-prefs"),
  savePrefs: (prefs) => ipcRenderer.invoke("gate:save-prefs", prefs),
  checkForUpdates: () => ipcRenderer.invoke("gate:check-update"),
  downloadAndInstallUpdate: (updateInfo) =>
    ipcRenderer.invoke("gate:download-and-install-update", updateInfo),
  cancelUpdateDownload: () => ipcRenderer.invoke("gate:cancel-update"),
  onUpdateProgress: (callback) => {
    if (typeof callback !== "function") return () => {};
    const handler = (_event, data) => callback(data);
    ipcRenderer.on("gate:update-progress", handler);
    return () => ipcRenderer.removeListener("gate:update-progress", handler);
  },
  onTriggerUpdateCheck: (callback) => {
    if (typeof callback !== "function") return () => {};
    const handler = () => callback();
    ipcRenderer.on("gate:trigger-update-check", handler);
    return () => ipcRenderer.removeListener("gate:trigger-update-check", handler);
  },
});
