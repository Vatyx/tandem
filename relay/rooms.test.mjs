import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { WebSocket } from 'ws'
import { service } from './server.mjs'

test('room lifecycle, quick play, identity and contested grabs',{timeout:8000},async t=>{
  const server=service().listen(0,'127.0.0.1')
  await once(server,'listening')
  const sockets=[]
  t.after(()=>{for(const ws of sockets) ws.terminate(); server.close()})
  async function open(action,code) {
    const ws=new WebSocket('ws://127.0.0.1:'+server.address().port+'/play')
    sockets.push(ws)
    await once(ws,'open')
    ws.next=async ()=>JSON.parse((await once(ws,'message'))[0])
    ws.post=m=>ws.send(JSON.stringify({version:1,epoch:0,...m}))
    ws.post({t:action,code})
    return [ws,await ws.next()]
  }
  const [a,first]=await open('create')
  assert.match(first.code,/^[A-Z2-9]{6}$/)
  const [,bad]=await open('join','INVALID')
  assert.equal(bad.t,'error')
  const [b,second]=await open('join',first.code)
  assert.equal(second.ids.length,2)
  const [,quick]=await open('quick')
  const [,quick2]=await open('quick')
  assert.equal(quick.code,quick2.code)
  assert.notEqual(quick.code,first.code)
  a.post({t:'pose',p:[142.25,651.75],seq:1,from:999})
  const pose=await b.next()
  assert.equal(pose.from,first.id)
  assert.deepEqual(pose.p,[142.25,651.75])
  a.post({t:'hold',key:'toy:2'})
  assert.equal((await b.next()).holds[first.id],'toy:2')
  b.post({t:'hold',key:'toy:2'})
  assert.deepEqual((await b.next()).holds,{[first.id]:'toy:2'})
  a.close()
  assert.deepEqual((await b.next()).holds,{})
  for(let i=0;i<7;i++) await open('join',first.code)
  assert.equal((await open('join',first.code))[1].reason,'Room is full.')
})
