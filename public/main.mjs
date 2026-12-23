import { draw as initialDraw } from './render.mjs'
import { Session as InitialSession } from './session.mjs'
import { connect } from './peers.mjs'
import { play, unlock, setSound } from './feedback.mjs'
import * as initialGame from './game.mjs'
import * as initialEditor from './editor.mjs'
import * as initialArt from './art.mjs'
import { CAMPAIGN } from './levels.mjs'

let draw=initialDraw, Session=InitialSession
let { COLORS, HATS, PLAYGROUND, TIP, cleanName } = initialGame
let { openEditor, normalizeLevel } = initialEditor
let { hat, arrow } = initialArt

const $ = id => document.getElementById(id)
const board = $('board'), modal = $('modal'), body = document.body
let room, pendingLevel, cancelEditor, toastTimer, refreshPanel, lastPhase = '', lastEpoch = -1
const setting = (key, alt) => { try { return JSON.parse(localStorage.getItem('tandem.'+key)) ?? alt } catch { return alt } }
function save(key,value) { try { localStorage.setItem('tandem.'+key,JSON.stringify(value)) } catch {} }
let style = setting('style', {})
let sound = setting('sound', true)
const debugOptions = {bounds:setting('bounds', false), coordinates:setting('coordinates', false)}
let pointerStyle
function updatePointer(player = style) {
  const color = COLORS[player.color] || COLORS[0]
  const hatIndex = Number(player.hat) || 0
  if (pointerStyle === color + hatIndex) return
  pointerStyle = color + hatIndex
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="50" viewBox="-53 -56 87 91">${arrow(color,hatIndex)}</svg>`
  document.documentElement.style.setProperty('--pointer', `url("data:image/svg+xml,${encodeURIComponent(svg)}") 19 18, default`)
}
updatePointer()
function notice(message) {
  $('toast').textContent = message
  $('toast').classList.add('visible')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => $('toast').classList.remove('visible'), 2400)
}
function soundIcon() {
  setSound(sound)
  $('sound').title = sound ? 'Mute sounds' : 'Enable sounds'
  $('sound').setAttribute('aria-label',$('sound').title)
  $('sound').querySelector('use').setAttribute('href',sound ? '#speaker':'#mute')
}
soundIcon()
document.addEventListener('pointerdown',unlock)
$('sound').onclick = () => {
  sound = !sound
  save('sound',sound)
  soundIcon()
  if (sound) { unlock(); play({type:'grab'}) }
}

const icon = name => `<svg aria-hidden="true"><use href="#${name}"/></svg>`
const keys = new Set()
let sample, finger, pressed, repaintUntil=0, hudKey='', oldTime=0
const native = window.tandemDesktop
if (!native) {
  body.textContent='Launch the Tandem desktop app to play.'
  throw new Error('Tandem needs its native window.')
}
let nativeLocked = false
const locked=()=>nativeLocked
function captureChanged() {
  const enabled=locked()
  if (!enabled) stopMotion()
  body.classList.toggle('mouse-locked',enabled)
  $('capture').setAttribute('aria-pressed',enabled)
  $('capture').querySelector('span').textContent=enabled?'Esc to release':'Click to play'
  $('capture').setAttribute('aria-label',enabled?'Esc to release':'Click to play')
  if(enabled) notice('Esc releases the pointer')
}
let lastTarget
function nativePoint(type, input) {
  if(!room?.game) return
  if(type==='release') {
    lastTarget=null
    native.postMessage({type})
    return
  }
  const {left,top,width,height}=board.getBoundingClientRect()
  const p=room.me
  const x=left+Math.max(1,p.x+TIP.x)*width/1200
  const y=top+Math.max(1,p.y+TIP.y)*height/660
  // Leave normal mouse travel alone. A delayed warp to an earlier input
  // would undo newer movement that has already reached the operating system.
  const same=lastTarget && lastTarget.x===x && lastTarget.y===y
  lastTarget={x,y}
  if(type==='warp') {
    if(input && Math.abs(input.x-p.x-TIP.x)<0.001 && Math.abs(input.y-p.y-TIP.y)<0.001) return
    if(!input && same) return
  }
  native.postMessage({type,x,y,left,top,width,height})
}
window.tandemReleased=()=>{
  if (!nativeLocked) return
  nativeLocked=false
  captureChanged()
  breakFree()
}
function breakFree() {
  if (room?.game?.players.some(p=>p.carry===room.active)) room.input({type:'escape'})
}
function unlockMouse() {
  if(!nativeLocked) return
  nativePoint('release')
  window.tandemReleased()
}
function lockMouse() {
  if(locked()) return unlockMouse()
  if(!active()) return
  stopMotion()
  nativeLocked=true
  nativePoint('capture')
  captureChanged()
}
$('capture').onclick=lockMouse
// Canceling pointerdown suppresses compatibility mouse events.
// Use one pointer stream through the whole drag, including over controls.
window.addEventListener('pointermove',e=>{
  if(!locked() || !active() || !e.isPrimary) return
  if(finger===e.pointerId && !(e.buttons & 1)) release(e)
  sample=point(e)
})
window.addEventListener('resize',()=>{repaintUntil=performance.now()+160})
const editing = () => body.classList.contains('editing')
const active = () => room?.game && !modal.open && !editing() && ['playing','lobby'].includes(room.phase)
function stopMotion(release=true) {
  if (release && pressed && room?.game) room.input({type:'up'})
  keys.clear()
  sample = finger = pressed = null
}
function show(title, contents) {
  unlockMouse()
  stopMotion()
  refreshPanel = null
  $('modalTitle').textContent = title
  $('contents').innerHTML = contents
  if (!modal.open) modal.showModal()
}
function dismiss() { refreshPanel=null; modal.close() }
$('close').onclick = dismiss
modal.addEventListener('click', e => { if (e.target === modal) dismiss() })
modal.addEventListener('cancel',()=>{refreshPanel=null})

function help() {
  show('How to play', `
    <div class="help-row"><span class="help-icon">${icon('move')}</span><div><h3>Move and bump</h3><p>Click the board to play. Move the mouse or use WASD to push another cursor.</p></div></div>
    <div class="help-row"><span class="help-icon">${icon('mouse')}</span><div><h3>Grab or ping</h3><p>Hold the mouse button or Space over a toy or beside another cursor to drag it. Release to drop. Esc lets a player break free.</p></div></div>
    <div class="help-row"><span class="help-icon">${icon('check')}</span><div><h3>Finish together</h3><p>Everyone marks ready in the lobby. Reach the green exit together. Touching red restarts the level for everyone.</p></div></div>
    <p class="small rule">Esc releases the pointer. Press L to resume. Open the bug menu to add players or show collision bounds (B). Switch with Tab or 1–8.</p>
    <button id="okay" class="primary">Got it</button>`)
  $('okay').onclick = dismiss
}
$('help').onclick = help

function customize() {
  const current = room?.game ? room.me : style
  let color = current.color ?? 0, accessory = current.hat ?? 0
  const names = ['Violet','Coral','Mint','Sky','Honey','Pink','Lime','Orange']
  show('Customize cursor',`
    <div id="preview"></div>
    <label>Display name<input id="nickname" autocomplete="off" maxlength="14" placeholder="Mochi"></label>
    <div><h3>Color</h3><div class="options" id="colors">${COLORS.map((c,i) => `<button title="${names[i]}" aria-label="${names[i]}" style="background:${c}"></button>`).join('')}</div></div>
    <div><h3>Hat</h3><div class="options" id="hats">${HATS.map((h,i) => `<button title="${h}" aria-label="${h}"><svg viewBox="-28 -39 56 53">${i ? hat(i) : '<circle cy="-12" r="14" stroke="var(--ink)" stroke-width="3"/><path d="M-10-22 10-2" stroke="var(--ink)" stroke-width="3"/>'}</svg></button>`).join('')}</div></div>
    <button class="primary" id="saveLook">Save cursor</button>`)
  $('nickname').value = current.name || ''
  function preview() {
    $('preview').innerHTML = `<svg viewBox="-59 -55 118 99">${arrow(COLORS[color],accessory)}</svg>`
    Array.from($('colors').children).forEach((btn,i) => {
      btn.setAttribute('aria-pressed',i===color)
      btn.innerHTML = i===color ? icon('check') : ''
      btn.onclick = () => { color=i; preview() }
    })
    Array.from($('hats').children).forEach((btn,i) => {
      btn.setAttribute('aria-pressed',i===accessory)
      btn.onclick = () => { accessory=i; preview() }
    })
  }
  preview()
  $('saveLook').onclick = () => {
    const choice = {name:cleanName($('nickname').value), color, hat:accessory}
    if (!room || room.active === room.id) {
      style = choice
      save('style',style)
      updatePointer(style)
    }
    room?.input({type:'style', ...choice})
    dismiss()
  }
  $('nickname').onkeydown = e => { if(e.key === 'Enter') $('saveLook').click() }
}
$('dress').onclick = $('customize').onclick = customize

function menu() {
  unlockMouse()
  stopMotion()
  room?.close()
  room = null
  updatePointer()
  pendingLevel=null
  dismiss()
  body.classList.remove('focus')
  if (document.fullscreenElement) document.exitFullscreen().catch(()=>{})
  body.classList.add('menu')
  $('roundMessage').hidden = true
  $('toast').classList.remove('visible')
  $('create').disabled = $('join').disabled = false
  history.replaceState(null,'','/')
  lastPhase = hudKey = ''
  lastEpoch = -1
}
function exitDialog() {
  if(cancelEditor) return cancelEditor()
  show('Leave the lobby?',`<p>${room?.isHost ? 'Leaving closes this lobby for everyone.' : 'You can rejoin with the same code while the host is here.'}</p>
    <div class="pair"><button id="stay">Stay</button><button class="primary" id="leave">Leave</button></div>`)
  $('stay').onclick=dismiss
  $('leave').onclick=menu
}
$('home').onclick=exitDialog
function connectionError(reason) {
  const errors = {
    'not-found':'No lobby with that code is running here. Check the code and server address.',
    taken:'This code is already in use.', full:'This lobby already has eight players.',
    invalid:'That lobby code is invalid.', closed:'The host closed this lobby.',
    unsupported:'WebRTC is unavailable on this computer. You can still play locally.',
    offline:'The room server is unreachable.', failed:'Couldn’t connect to the host. Check your network and try again.'
  }
  if(room?.isHost) {
    notice('Local play only. '+errors[reason])
    hudKey=''
    changed([])
    return
  }
  menu()
  joinDialog(errors[reason] || 'Couldn’t join this lobby.')
}
function begin(code, level, prefix = '', address = '') {
  dismiss()
  room?.close()
  pendingLevel = level
  $('create').disabled = $('join').disabled = true
  if(code) {
    show('Joining lobby', '<p>Connecting to the host…</p><button id="abort">Cancel</button>')
    $('abort').onclick=menu
  }
  room = new Session(code,style,{
    notice,
    ready() {
      dismiss()
      body.classList.remove('menu')
      if (pendingLevel) {
        room.selectCourse(pendingLevel)
        pendingLevel = null
        room.input({type:'ready',ready:true})
      }
      changed([])
    },
    error:connectionError, change:changed
  }, callbacks => connect({...callbacks, prefix}))
  room.hostAddress = address
}
modal.addEventListener('close', () => {
  if (!modal.open && room?.status==='connecting' && !room.isHost) menu()
})
$('create').onclick = () => begin()
function joinDialog(problem, code='', address='') {
  show('Join lobby',`
    <p>Enter a code from a player on your network, or paste an invite link.</p>
    <form id="joinForm"><label>Lobby code or invite<input id="joinCode" maxlength="160" placeholder="ABC123" autocomplete="off" autocapitalize="off" required></label>
    <details id="manual"><summary>Enter host address</summary><label>Host address<input id="hostAddress" placeholder="192.168.1.5:4187" autocomplete="off"></label></details>
    <p class="err" id="problem" hidden></p>
    <button id="submitJoin" class="primary">Join lobby</button></form>`)
  const form=$('joinForm'), entry=$('joinCode')
  entry.value=code
  $('hostAddress').value=address
  $('manual').open=!!address
  entry.focus()
  function alertUser(message) {
    $('problem').hidden=false
    $('problem').textContent=message
    $('submitJoin').disabled=false
    $('submitJoin').textContent='Join lobby'
  }
  if (problem) alertUser(problem)
  form.onsubmit=async e=>{
    e.preventDefault()
    let code=entry.value.trim()
    let address=$('hostAddress').value.trim()
    if (/^tandem:/i.test(code)) {
      try {
        const url=new URL(code)
        if(url.hostname.toLowerCase()!=='join') throw new Error()
        code=url.pathname.slice(1)
        address=url.searchParams.get('address') || ''
      } catch { return alertUser('Paste a complete Tandem invite link.') }
    }
    code=code.toUpperCase()
    if(!/^[A-Z0-9]{6}$/.test(code)) return alertUser('Enter a six-character lobby code.')
    $('submitJoin').disabled=true
    $('submitJoin').textContent='Looking for lobby…'
    const query=new URLSearchParams({room:code})
    if(address) query.set('address',address)
    try {
      const response=await fetch('/api/lookup?'+query)
      const info=await response.json()
      if(!form.isConnected || !modal.open) return
      if(!response.ok || typeof info.prefix!=='string') {
        $('manual').open=true
        return alertUser(info.error==='invalid'?'Check the host address and port.':'Lobby not found. Check the code, or paste the host’s invite link.')
      }
      begin(code, null, info.prefix, info.address || address)
    } catch {
      if(form.isConnected) alertUser('Couldn’t reach the lobby. Check your Wi-Fi and try again.')
    }
  }
}
$('join').onclick=()=>joinDialog()
window.tandemJoin=(code,address='')=>{
  if(!/^[A-Z0-9]{6}$/.test(code)) return
  if(!room && !editing()) return joinDialog('',code,address)
  show('Open invitation?',`<p>Joining ${code} will close this session and discard unsaved edits.</p>
    <div class="pair"><button id="stay">Stay</button><button id="accept" class="primary">Continue</button></div>`)
  $('stay').onclick=dismiss
  $('accept').onclick=()=>{cancelEditor?.();menu();joinDialog('',code,address)}
}
function copyButton(btn, value) {
  btn.onclick=async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error()
      await navigator.clipboard.writeText(value())
    } catch {
      const tmp=document.createElement('textarea')
      tmp.value=value()
      modal.append(tmp)
      tmp.select()
      const ok=document.execCommand('copy')
      tmp.remove()
      if(!ok) { $('inviteLink').select(); return }
    }
    const original=btn.innerHTML
    btn.innerHTML=icon('check')
    setTimeout(() => btn.innerHTML=original,1300)
  }
}
async function invite() {
  if (room.status!=='live') return show('Local play only','<p>Waiting for the network to reconnect. You can still add local players with the debug tools.</p>')
  const options=room.isHost?await fetch('/api/info').then(r=>r.json()).then(o=>o.urls.map(url=>new URL(url).host)).catch(()=>[]):[room.hostAddress].filter(Boolean)
  if(!room) return
  show('Invite friends',`
    <div class="row share-code"><div><span>Lobby code</span><br><b id="inviteCode"></b></div><button id="copyCode" aria-label="Copy lobby code">${icon('copy')}</button></div>
    <p>Friends on your Wi-Fi can enter this code in Tandem or open your invite link.</p>
    ${options.length>1 ? '<label>Host address<select id="address"></select></label>' : ''}
    <div class="pair"><input class="copyline" aria-label="Invite link" id="inviteLink" readonly><button id="copyLink" class="primary">${icon('copy')}Copy link</button></div>
    <p class="small">Keep the host’s app open. Up to eight people can play, including local players.</p>`)
  $('inviteCode').textContent=room.room
  function updateLink() {
    const address=$('address')?.value || options[0] || ''
    $('inviteLink').value='tandem://join/'+room.room+(address?'?address='+address:'')
  }
  if($('address')) {
    options.forEach(url=>$('address').add(new Option(url,url)))
    $('address').onchange=updateLink
  }
  updateLink()
  $('inviteLink').onclick=e=>e.target.select()
  copyButton($('copyLink'),()=>$('inviteLink').value)
  copyButton($('copyCode'),()=>$('inviteCode').textContent)
}
$('share').onclick=$('room').onclick=invite

function switchTo(id) {
  if(!room.locals.includes(id)) return
  stopMotion()
  room.active=id
  dismiss()
  changed([])
  if (locked()) nativePoint('warp')
  else lockMouse()
  notice('Controlling '+room.me.name+' · '+(room.locals.indexOf(id)+1))
}
function setDebug(key, enabled) {
  debugOptions[key]=enabled
  save(key, enabled)
  $('debug').classList.toggle('enabled',debugOptions.bounds || debugOptions.coordinates)
  repaintUntil=performance.now()+170
  if ($('boundsKey')) $('boundsKey').hidden=!debugOptions.bounds
}
function debugSettings() {
  const options=document.createElement('div')
  options.className='debug-options'
  options.innerHTML=`<label>Collision bounds <kbd>B</kbd><input type="checkbox" role="switch" id="bounds"></label>
    <div id="boundsKey" ${debugOptions.bounds?'':'hidden'}>
      <span style="--dot:#0068df">Cursors and walls</span><span style="--dot:#d74a00">Wall and hazard checks</span>
      <span style="--dot:#8520dc">Grab points and toys</span><span style="--dot:#007454">Exit</span>
      <span style="--dot:#bc004b">Hazards</span>
    </div>
    <label>Cursor coordinates<input type="checkbox" role="switch" id="coordinatesToggle"></label>`
  $('contents').prepend(options)
  for(const [id,key] of [['bounds','bounds'],['coordinatesToggle','coordinates']]) {
    $(id).checked=debugOptions[key]
    $(id).onchange=e=>setDebug(key,e.target.checked)
  }
}
function playerPanel(debug=false) {
  show(debug?'Debug tools':'Players','')
  if (debug && !room) {
    debugSettings()
    $('contents').insertAdjacentHTML('beforeend','<p class="small">Create a lobby to add local players and test individual levels.</p>')
    return
  }
  const update = () => {
    if (!modal.open || !room) return
    const solo=room.humans.length === 1 && room.isHost && room.phase==='lobby'
    const html = room.game.players.map(p => {
      const local = room.locals.indexOf(p.id)
      const status = p.bot?'Practice bot':local>=0?'Local '+(local+1):'Remote'
      const progress = p.ready && room.phase==='lobby'?' · Ready':p.finished?' · At exit':''
      return `<div class="person">
        <i style="background:${COLORS[p.color]}">${icon(p.bot?'bot':'move')}</i>
        <strong>${cleanName(p.name)}</strong>
        <span>${status}${progress}</span>
        ${debug && room.isHost && local>=0 ? `<button data-switch="${local}" class="switch ${p.id===room.active?'primary':''}">${p.id===room.active?'Active':'Control'}</button>` : ''}
        ${debug && room.isHost && local>0 ? `<button data-remove="${local}" class="remove" aria-label="Remove local player ${local+1}">${icon('x')}</button>` : ''}
        </div>`
    }).join('')
    $('contents').innerHTML=(debug?'<h3>Players</h3>':'')+html + (debug && room.isHost ? `
      <button class="primary" id="addLocal" ${room.humans.length>=8?'disabled':''}>${icon('plus')}Add local player</button>
      ${room.phase==='lobby' && room.locals.length>1 ? '<button id="allReady">Ready all local players</button>' : ''}
      <label class="rule">Test a campaign level<select id="testStage">
        <option value="">Choose a level</option>
        ${CAMPAIGN.map((stage,n)=>`<option value="${n}">${n+1} · ${stage.name}</option>`).join('')}
      </select></label>
      <p class="small rule">Press Tab to cycle through local cursors or use keys 1–8. Each cursor keeps its own appearance and ready state.</p>` : `
      ${solo ? `<button id="practice">${room.game.practice?'Hide':'Show'} practice bots</button><p class="small">Bots leave when another player joins. You can push them or use the arrow keys to steer Pip.</p>` : ''}
      ${!debug?'<button id="goDebug">'+icon('debugIcon')+'Debug tools</button>':''}`)
    if(debug) debugSettings()
    $('contents').querySelectorAll('[data-switch]').forEach(btn => btn.onclick=()=>switchTo(room.locals[+btn.dataset.switch]))
    $('contents').querySelectorAll('[data-remove]').forEach(btn => btn.onclick=()=>room.removeLocal(room.locals[+btn.dataset.remove]))
    if($('allReady')) $('allReady').onclick = () => {
      dismiss()
      for (const id of room.locals) if(room.phase==='lobby') room.input({type:'ready',ready:true},id)
      if (room.phase==='playing' && !locked()) lockMouse()
    }
    if($('addLocal')) $('addLocal').onclick = () => {room.addLocal();update()}
    if($('testStage')) $('testStage').onchange = e => {
      if(e.target.value==='') return
      dismiss()
      room.custom=null
      room.start('playing',Number(e.target.value))
    }
    if($('goDebug')) $('goDebug').onclick = () => playerPanel(true)
    if($('practice')) $('practice').onclick = () => {room.input({type:'practice', enabled:!room.game.practice});dismiss()}
  }
  refreshPanel=update
  update()
}
$('debug').onclick=()=>playerPanel(true)
$('debug').classList.toggle('enabled',debugOptions.bounds || debugOptions.coordinates)
$('roster').onclick=()=>playerPanel()
function savedLevel() {
  try { return normalizeLevel(setting('level',null)) } catch { return null }
}
function design() {
  unlockMouse()
  dismiss()
  stopMotion()
  const game=room?.custom || savedLevel() || PLAYGROUND
  cancelEditor=openEditor({game,notice,onCancel:()=>{cancelEditor=null;changed([])},onPlay:level=>{
    cancelEditor=null
    level.name='Custom level'
    save('level',level)
    if(!room) return begin(null,level)
    room.selectCourse(level)
    if(room.humans.length===1) room.input({type:'ready',ready:true})
    else notice('Custom level selected. Mark ready to play.')
  }})
}
$('design').onclick=$('edit').onclick=design
$('course').onclick=()=>{
  if(room.phase!=='lobby') { room.start('lobby');return }
  const saved=savedLevel()
  show('Choose a level',`<button id="campaign">Campaign · 3 levels</button>
    ${saved?'<button id="savedCourse">Last custom level</button>':''}
    <button id="makeCourse" class="primary">${icon('pencil')}Level editor</button>
    <p class="small">Everyone will need to mark ready after the level changes.</p>`)
  $('campaign').onclick=()=>{dismiss();room.selectCourse(null)}
  if(saved) $('savedCourse').onclick=()=>{dismiss();room.selectCourse({...saved,name:'Custom level'})}
  $('makeCourse').onclick=design
}
$('ready').onclick=()=>{
  room.input({type:'ready',ready:!room.me.ready})
  $('ready').blur()
  if (room.phase==='playing' && !locked() && matchMedia('(pointer:fine)').matches) lockMouse()
}
$('restart').onclick=()=>{room.input({type:'reset'});$('restart').blur()}

function toggleFocus(on) {
  body.classList.toggle('focus',on)
  $('fullscreen').title=on?'Exit full screen':'Full screen'
  $('fullscreen').setAttribute('aria-label',$('fullscreen').title)
  $('fullscreen').querySelector('use').setAttribute('href', on?'#shrink':'#expand')
}
$('fullscreen').onclick=async ()=>{
  const on=!body.classList.contains('focus')
  toggleFocus(on)
  try {
    if (on) await document.documentElement.requestFullscreen()
    else if (document.fullscreenElement) await document.exitFullscreen()
  } catch {}
}
document.addEventListener('fullscreenchange',()=>toggleFocus(!!document.fullscreenElement))

function changed(events) {
  if(!room?.game) return
  repaintUntil=performance.now()+150
  const {phase, epoch, humans, me, isHost, game} = room
  for (const e of events) {
    play(e,game)
    if(e.type==='join') notice((game.players.find(p=>p.id===e.id)?.name || 'A player')+' joined')
    if(e.type==='leave') notice(e.name+' left')
    if(e.type==='lift' && e.target===room.active) notice('Press Esc to break free')
  }
  if (phase!==lastPhase || epoch!==lastEpoch) {
    lastPhase=phase
    lastEpoch=epoch
    stopMotion(false)
    room.moved=false
    $('toast').classList.remove('visible')
    if (phase!=='lobby' && modal.open) dismiss()
    const panel=$('roundMessage')
    panel.hidden=['lobby','playing'].includes(phase)
    if (phase==='complete') unlockMouse()
    if (locked() && active()) nativePoint('warp')
    if (!locked() && active()) notice('Click the board to play · Esc for menus')
    if (!panel.hidden) {
      const failed=phase==='failed', done=phase==='complete'
      panel.innerHTML=`<div role="status"><h2>${failed?'Try again!':done?'You did it!':'Level clear!'}</h2><p></p>
        ${failed?'<span>Restarting the level…</span>':done && isHost?'<button class="primary" id="backLobby">Back to lobby</button>':''}</div>`
      panel.querySelector('p').textContent=done?(room.custom?'Custom level complete.':'All three levels complete!'):room.reason
      if($('backLobby')) $('backLobby').onclick=()=>room.start('lobby')
    }
  }
  const key=[epoch,phase,room.active,room.status,...game.players.map(p=>[p.id,p.name,p.color,p.hat,p.ready,p.finished].join())].join()
  if(key===hudKey) return
  hudKey=key
  const lobby=phase==='lobby'
  const n=humans.length
  $('count').textContent=n+' player'+(n!==1?'s':'')
  $('bots').hidden=!game.players.some(p=>p.bot)
  updatePointer(me)
  $('edit').hidden=!isHost || (!lobby && !room.custom)
  $('restart').hidden=!isHost
  $('status').textContent=room.status==='live'?'Lobby':'Local play'
  $('code').textContent=room.status==='live'?room.room:''
  $('light').className=room.status==='live'?'live':'err'
  $('stageTitle').textContent=lobby?'Playground':(room.custom?'Custom level':(room.index+1)+' / '+room.courses.length+' · '+room.level.name)
  $('course').disabled=!isHost
  $('course').hidden=!isHost&&!lobby
  $('course').querySelector('span').textContent=lobby?(room.custom?'Custom level':'Campaign'):'Back to lobby'
  $('course').querySelector('svg').style.display=isHost && lobby?'block':'none'
  $('ready').hidden=!lobby
  $('ready').querySelector('span').textContent=me.ready?'Unready':'Ready'
  $('ready').classList.toggle('waiting',!!me.ready)
  $('objective').textContent=lobby?humans.filter(p=>p.ready).length+' / '+n+' ready':humans.filter(p=>p.finished).length+' / '+n+' at exit · Avoid red'
  refreshPanel?.()
}
function point(e) {
  const box=board.getBoundingClientRect()
  return {x:(e.clientX-box.left)*1200/box.width,y:(e.clientY-box.top)*660/box.height}
}
function move(point) {
  if(!active()) return
  room.moved=true
  room.input({type:'move',x:point.x,y:point.y})
  if (locked() && active()) nativePoint('warp',point)
}
board.addEventListener('pointerdown',e=>{
  if(!active()||!e.isPrimary||e.button!==0) return
  e.preventDefault()
  if (!locked()) {
    // A click in a level resumes at the spawn or last resolved position.
    // Clicking in the lobby can also pick up the toy under the pointer.
    if(room.phase==='lobby') move(point(e))
    lockMouse()
    if(room.phase!=='lobby') return
  } else if (sample) move(sample)
  if(!active()) return
  finger=e.pointerId
  if (board.hasPointerCapture?.(finger)===false) {
    try { board.setPointerCapture(finger) } catch { /* Window handlers still track release. */ }
  }
  sample=null
  room.input({type:'down'})
  pressed=true
})
function release(e) {
  if(finger!==e.pointerId) return
  if(active() && pressed) {
    if(sample) move(sample)
    room.input({type:'up'})
  }
  sample=finger=pressed=null
}
for(const name of ['pointerup','pointercancel','lostpointercapture']) window.addEventListener(name,release)
window.addEventListener('blur',()=>{unlockMouse();stopMotion()})
window.addEventListener('pagehide',()=>room?.close())
window.addEventListener('keydown', e=>{
  if(e.metaKey||e.ctrlKey||e.altKey||editing()||modal.open) return
  if(e.key==='Escape' && locked()) { unlockMouse();return }
  if(e.key==='Escape') breakFree()
  if(e.key==='Escape' && body.classList.contains('focus')) { toggleFocus(false);return }
  if(!active()) return
  unlock()
  if(room.locals.length>1 && (e.key==='Tab'||/^[1-8]$/.test(e.key))) {
    e.preventDefault()
    const local=room.locals
    const i=local.indexOf(room.active)
    switchTo(e.key==='Tab'?local[(i+(e.shiftKey?-1:1)+local.length)%local.length]:local[+e.key-1])
    return
  }
  const key=e.key.toLowerCase()
  if (key==='b' && !e.repeat) {
    setDebug('bounds', !debugOptions.bounds)
    notice(debugOptions.bounds?'Collision bounds on':'Collision bounds off')
    return
  }
  if (key==='l' && !e.repeat) { lockMouse(); return }
  if (key==='r' && !e.repeat && room.phase==='lobby') { $('ready').click();return }
  if(!['w','a','s','d',' ','arrowleft','arrowright','arrowup','arrowdown'].includes(key)) return
  if(key===' ' && e.target.tagName==='BUTTON') return
  e.preventDefault()
  if(key===' '&&!e.repeat) {room.input({type:'down'});pressed=true}
  keys.add(key)
})
window.addEventListener('keyup',e=>{
  if(e.key===' '&&keys.has(' ')&&pressed&&room) {room.input({type:'up'});pressed=false}
  keys.delete(e.key.toLowerCase())
})
function frame(now) {
  requestAnimationFrame(frame)
  const dt=Math.min(.04,(now-oldTime)/1000)
  oldTime=now
  if (!room?.game || editing()) return
  if (active()) {
    if(sample) {move(sample);sample=null}
    if(keys.size) {
      const walk=(left,right,up,down,id)=>{
        const dx=+keys.has(right)-keys.has(left),dy=+keys.has(down)-keys.has(up)
        if(dx||dy) {
          room.moved=true
          const mult=dt*320/Math.hypot(dx,dy)
          room.input({type:'delta',dx:dx*mult,dy:dy*mult},id)
        }
      }
      walk('a','d','w','s',room.active)
      walk('arrowleft','arrowright','arrowup','arrowdown',room.game.players.some(p=>p.bot)?'bot1':room.active)
    }
  }
  if (now<repaintUntil) draw(room,now,debugOptions)
  if (nativeLocked && active()) nativePoint('warp')
}
requestAnimationFrame(frame)
// The development loader is absent from the packaged game.
window.tandemDev?.attach({
  busy: () => !!room || editing() || modal.open,
  editing,
  notice,
  replace({render,session,game,art,editor,sync}) {
    draw=render.draw
    Session=session.Session
    ;({ COLORS, HATS, PLAYGROUND, TIP, cleanName } = game)
    ;({ hat, arrow } = art)
    ;({ openEditor, normalizeLevel } = editor)
    if (room) {
      Object.setPrototypeOf(room,Session.prototype)
      for (const track of room.timelines.values()) Object.setPrototypeOf(track,sync.Timeline.prototype)
    }
    for (const id of ['players','objects','walls','collisionBounds']) $(id).replaceChildren()
    pointerStyle=null
    updatePointer(room?.game ? room.me : style)
    repaintUntil=performance.now()+200
  }
})
native.onRelease(window.tandemReleased)
window.addEventListener('tandem-release',window.tandemReleased)
native.onInvite(window.tandemJoin)
native.postMessage({type:'ready'})
