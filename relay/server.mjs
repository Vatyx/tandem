import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { randomInt } from 'node:crypto'
import { WebSocketServer, WebSocket } from 'ws'
import { pathToFileURL } from 'node:url'

const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const point = p => Array.isArray(p) && p.length === 2 && p.every(n => Number.isFinite(n) && Math.abs(n) <= 4096)
const list = (v, test) => Array.isArray(v) && v.length <= 128 && v.every(test)
const home = readFileSync(new URL("./index.html",import.meta.url))
const world = m => list(m.toys,point) && list(m.decks,n=>Number.isFinite(n) && n>=0 && n<1e5)
  && list(m.ropes,r=>r && list(r.points,point) && list(r.broken,b=>typeof b==='boolean'))
const pose = m => point(m.p) && Number.isSafeInteger(m.seq) && m.seq>=0 && (m.item==null || point(m.item))

export function service() {
  const rooms = new Map()
  let serial = 0
  const server = createServer((req,res)=>{
    if(req.url === '/') return res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','X-Content-Type-Options':'nosniff'}).end(home)
    if(req.url !== '/health') res.writeHead(404).end()
    else res.writeHead(200,{'Content-Type':'application/json'}).end('{"ok":true,"protocol":1}')
  })
  const wss = new WebSocketServer({server,path:'/play',maxPayload:32768,perMessageDeflate:false})
  function send(ws, msg) {
    if(ws.bufferedAmount > 256*1024) return ws.terminate()
    if(ws.readyState===WebSocket.OPEN) ws.send(JSON.stringify(msg))
  }
  function broadcast(room,msg,exclude=[]) {
    for(const peer of room.players.values()) if(!exclude.includes(peer.id)) send(peer,msg)
  }
  function roster(room) {
    for(const peer of room.players.values()) send(peer,{t:'room',code:room.code,id:peer.id,
      ids:[...room.players.keys()],ready:[...room.ready],live:room.live,quick:room.quick,
      epoch:room.epoch,holds:Object.fromEntries(room.holds)})
  }
  function enter(ws,m) {
    const fail = reason => { send(ws,{t:'error',reason}); ws.close(1000) }
    if(m.version!==1) return fail('Update Tandem to join this room.')
    let room
    if(m.t==='join') {
      room=rooms.get(m.code)
      if(!room) return fail('Room not found. Check the code and server.')
      if(room.players.size>=8) return fail('Room is full.')
    } else if(m.t==='quick') {
      room=[...rooms.values()].find(r=>r.quick && !r.live && r.players.size<8)
    } else if(m.t!=='create') return fail('Invalid room request.')
    if(!room) {
      let code
      do { code=Array.from({length:6},()=>alphabet[randomInt(alphabet.length)]).join('') } while(rooms.has(code))
      room={code,players:new Map(),quick:m.t==='quick',ready:new Set(),live:false,epoch:0,holds:new Map()}
      rooms.set(code,room)
    }
    ws.room=room
    room.players.set(ws.id,ws)
    roster(room)
  }
  function receive(ws, m) {
    if(!m || typeof m.t!=='string') return
    const r=ws.room, id=ws.id
    if(!r) return enter(ws,m)
    const leader=r.players.keys().next().value
    if(m.t==='ready' && !r.live) {
      if(m.value) r.ready.add(id)
      else r.ready.delete(id)
      if(r.ready.size===r.players.size && (!r.quick || r.players.size>1)) {
        r.live=true
        r.epoch++
        r.holds.clear()
      }
      return roster(r)
    }
    if(m.t==='reset' && id===leader) {
      r.epoch++
      r.holds.clear()
      return roster(r)
    }
    if(m.t==='signal' && !r.quick && r.players.has(m.to) && typeof m.data==='string' && m.data.length<16000)
      return send(r.players.get(m.to),{t:'signal',from:id,data:m.data})
    if(m.epoch!==r.epoch) return
    const envelope={t:m.t,from:id,epoch:r.epoch}
    if(m.t==='hold') {
      const key=m.key
      if(typeof key!=='string' || !/^(|toy:\d{1,3}|rope:\d{1,3}:\d{1,3}|player:\d{1,10})$/.test(key)) return
      r.holds.delete(id)
      if(key && ![...r.holds.values()].includes(key) && (!key.startsWith('player:') || r.players.has(Number(key.slice(7))))) r.holds.set(id,key)
      broadcast(r,{...envelope,holds:Object.fromEntries(r.holds)})
    } else if(m.t==='pose' && pose(m)) {
      const skip=Array.isArray(m.direct)?m.direct.slice(0,8):[]
      broadcast(r,{...envelope,p:m.p,seq:m.seq,item:m.item},[id,...skip])
    } else if(m.t==='push' && point(m.d) && r.players.has(m.to) && m.to!==id) {
      send(r.players.get(m.to),{...envelope,d:m.d})
    } else if(m.t==='world' && id===leader && world(m)) {
      broadcast(r,{...envelope,toys:m.toys,decks:m.decks,ropes:m.ropes},[id])
    }
  }
  wss.on('connection', (ws,req)=>{
    if(wss.clients.size>512 || req.headers.origin) return ws.close(1008)
    ws.id=++serial
    ws.opened=Date.now()
    ws.alive=true
    ws.on('pong',()=>ws.alive=true)
    ws.on('error',()=>ws.terminate())
    let allowance=240, last=Date.now()
    ws.on('message',(data,binary)=>{
      const now=Date.now()
      allowance=Math.min(240,allowance+(now-last)*0.15)-1
      last=now
      if(binary || allowance<0) return ws.close(1008)
      try { receive(ws,JSON.parse(data.toString())) } catch { ws.close(1007) }
    })
    ws.on('close',()=>{
      const r=ws.room
      if(!r) return
      r.players.delete(ws.id)
      r.ready.delete(ws.id)
      r.holds.delete(ws.id)
      for(const [owner,key] of r.holds) if(key==='player:'+ws.id) r.holds.delete(owner)
      if(!r.players.size) rooms.delete(r.code)
      else roster(r)
    })
  })
  const beat=setInterval(()=>{
    for(const ws of wss.clients) {
      if(!ws.alive || (!ws.room && Date.now()-ws.opened>12000)) ws.terminate()
      else { ws.alive=false; ws.ping() }
    }
  },15000)
  beat.unref()
  server.on('close',()=>clearInterval(beat))
  return server
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const server=service()
  server.listen(Number(process.env.PORT||8787),process.env.HOST||'127.0.0.1',()=>console.log('Tandem relay listening',server.address()))
}
