const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  async loadDefaultFont() {
    const bytes = await ipcRenderer.invoke('read-default-font');
    return new Uint8Array(bytes);
  },
  async readSiblingSubtitle(file) {
    const filePath = webUtils.getPathForFile(file);
    if (!filePath) return null;
    return ipcRenderer.invoke('read-sibling-subtitle', filePath);
  },
});
