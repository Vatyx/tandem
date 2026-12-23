import { app, BrowserWindow, Menu, ipcMain, screen, dialog } from 'electron'
import { randomBytes } from 'node:crypto'
import { join, dirname } from 'node:path'
import { once } from 'node:events'
import { createServer } from '../server.mjs'
import { pointerDriver } from './cursor.mjs'
import { invite, pointerTarget } from './geometry.mjs'

const checking=process.argv.includes('--check-startup')
const dev=process.argv.includes('--dev')
const token=randomBytes(16).toString('hex')
let win, server, ready=false, captured=false, origin, move, watchdog
let pending=process.argv.map(invite).find(Boolean)
app.setName('Tandem')
if (checking) app.setPath('userData',join(app.getPath('temp'),'tandem-check-'+process.pid))
if (!checking && !app.requestSingleInstanceLock()) app.exit(0)
app.on('open-url',(event,url)=>{event.preventDefault(); accept(invite(url))})
app.on('second-instance',(_,args)=>{
  if (win?.isMinimized()) win.restore()
  win?.focus()
  accept(args.map(invite).find(Boolean))
})
function accept(link) {
  if (link) pending=link
  if (ready && pending && win && !win.isDestroyed()) {
    release()
    win.webContents.send('tandem-invite',...pending)
    pending=null
  }
}
function release(force=false) {
  if ((force || captured) && win && !win.isDestroyed()) win.webContents.send('tandem-release')
  captured=false
}
function stop() {
  clearTimeout(watchdog)
  server?.close()
  server?.closeAllConnections()
}
app.on('before-quit',stop)
app.on('window-all-closed',()=>app.quit())
function fail(error) {
  stop()
  console.error(error)
  if (!checking) dialog.showErrorBox('Tandem could not start',String(error))
  app.exit(1)
}

async function launch() {
  const root=app.isPackaged
    ? join(dirname(process.execPath),process.platform==='darwin'?'../../..': '..','Tandem','public')
    : join(app.getAppPath(),'public')
  const live=dev ? (await import('../dev/server.mjs')).development(root) : null
  server=createServer({...process.env,TANDEM_NATIVE_TOKEN:token},live)
  try {
    server.listen(checking?0:4187,'0.0.0.0')
    await once(server,'listening')
  } catch(error) {
    if (error.code!=='EADDRINUSE') throw error
    server.listen(0,'0.0.0.0')
    await once(server,'listening')
  }
  origin='http://127.0.0.1:'+server.address().port+'/'
  move=pointerDriver(screen)
  const {width,height}=screen.getPrimaryDisplay().workAreaSize
  const title=dev?'Tandem · Development':'Tandem'
  Menu.setApplicationMenu(process.platform==='darwin'?Menu.buildFromTemplate([
    {role:'appMenu'},{role:'editMenu'},{role:'windowMenu'}
  ]):null)
  win=new BrowserWindow({
    title,show:false,backgroundColor:'#f4f6fa',
    width:Math.min(1360,Math.round(width*.94)),height:Math.min(900,Math.round(height*.9)),
    minWidth:640,minHeight:440,
    webPreferences:{
      preload:join(import.meta.dirname,'preload.cjs'),
      nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true,
      devTools:dev,backgroundThrottling:!checking
    }
  })
  const wc=win.webContents
  wc.setWindowOpenHandler(()=>({action:'deny'}))
  wc.on('will-navigate',(e,url)=>{if(url!==origin) e.preventDefault()})
  wc.on('will-redirect',e=>e.preventDefault())
  wc.on('page-title-updated',e=>e.preventDefault())
  wc.on('did-start-navigation',()=>{ready=false;release()})
  wc.on('render-process-gone',(_,d)=>fail('Game renderer exited: '+d.reason))
  wc.session.setPermissionRequestHandler((_,permission,cb)=>cb(permission==='clipboard-sanitized-write' || permission==='fullscreen'))
  wc.session.on('will-download',(event,item,source)=>{
    if (source!==wc || !item.getURL().startsWith('blob:'+origin)) return event.preventDefault()
    release()
    item.setSaveDialogOptions({defaultPath:'tandem-level.json',filters:[{name:'Tandem level',extensions:['json']}]})
  })
  for (const event of ['blur','minimize','hide','will-resize','will-move','close']) win.on(event,()=>release())
  wc.on('before-input-event',(event,key)=>{
    if (key.type==='keyDown' && key.key==='Escape' && captured) {event.preventDefault();release()}
  })
  ipcMain.on('tandem-input',(event,data)=>{
    if (event.sender!==wc || event.senderFrame!==wc.mainFrame || wc.getURL()!==origin || !data) return
    if (data.type==='ready' && !ready) {
      ready=true
      clearTimeout(watchdog)
      if (checking) check(wc).catch(fail)
      else {if (!win.isVisible()) win.show();accept()}
      return
    }
    if (data.type==='release') {captured=false;return}
    if (data.type!=='capture' && !(data.type==='warp' && captured)) return
    if (checking || !ready || !win.isFocused() || !win.isVisible() || win.isMinimized()) return release(true)
    const point=pointerTarget(win.getContentBounds(),screen.getAllDisplays(),data)
    if (!point) return release(true)
    captured=true
    const current=screen.getCursorScreenPoint()
    if ((current.x!==point.x || current.y!==point.y) && !move(point)) release()
  })
  await wc.session.cookies.set({url:origin,name:'tandem_native',value:token,path:'/',httpOnly:true,sameSite:'strict'})
  watchdog=setTimeout(()=>fail('Game startup timed out.'),15000)
  await win.loadURL(origin)
}

async function check(wc) {
  watchdog=setTimeout(()=>fail('Local WebRTC check timed out.'),25000)
  await wc.executeJavaScript(`(async()=>{
    if (!['create','join','design','dress','debug'].every(id=>typeof document.getElementById(id)?.onclick==='function')) throw Error('Menu missing')
    if (!!window.tandemDev!==${dev}) throw Error('Wrong live reload mode')
    const {connect}=await import('./peers.mjs')
    const room='CHECK1'
    await new Promise((resolve,reject)=>{
      let guest
      const host=connect({role:'host',room,onError:reject,onReady(){
        guest=connect({role:'guest',room,onError:reject,onPeer(id){guest.send(id,{ping:true})},
          onData(_,msg){if(msg.pong){resolve();guest.close();host.close()}}})
      },onData(id,msg){if(msg.ping) host.send(id,{pong:true})}})
    })
  })()`)
  console.log('Tandem Electron ready. Cursor bindings, menu and two-way WebRTC passed.')
  app.quit()
}
app.whenReady().then(launch).catch(fail)
