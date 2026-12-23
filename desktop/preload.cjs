const {contextBridge,ipcRenderer}=require('electron')
if (process.isMainFrame) {
  contextBridge.exposeInMainWorld('tandemDesktop',{
    postMessage(data) {
      if (data.type==='capture' && !navigator.userActivation.isActive) {
        window.dispatchEvent(new Event('tandem-release'))
        return
      }
      ipcRenderer.send('tandem-input',data)
    },
    onRelease(fn) { ipcRenderer.on('tandem-release',()=>fn()) },
    onInvite(fn) { ipcRenderer.on('tandem-invite',(_,code,address)=>fn(code,address)) }
  })
}
