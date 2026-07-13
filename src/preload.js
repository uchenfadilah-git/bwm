const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("watermarkApi", {
  selectMedia: () => ipcRenderer.invoke("select-media"),
  selectFolderMedia: () => ipcRenderer.invoke("select-folder-media"),
  selectWatermark: () => ipcRenderer.invoke("select-watermark"),
  selectOutputFolder: () => ipcRenderer.invoke("select-output-folder"),
  runBatch: (payload) => ipcRenderer.invoke("run-batch", payload),
  cancelBatch: () => ipcRenderer.invoke("cancel-batch"),
  openPath: (targetPath) => ipcRenderer.invoke("open-path", targetPath),
  onBatchEvent: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on("batch-event", listener);
    return () => ipcRenderer.removeListener("batch-event", listener);
  }
});
