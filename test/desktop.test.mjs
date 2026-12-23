import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pointerTarget, invite } from '../desktop/geometry.mjs'
import { development } from '../dev/server.mjs'
import { createServer } from '../server.mjs'

test('desktop invitation parser limits links to the join form',()=>{
  assert.deepEqual(invite('tandem://join/AA1234'),['AA1234',''])
  assert.deepEqual(invite('tandem://join/AA1234?address=192.168.1.5%3A4187'),['AA1234','192.168.1.5:4187'])
  for (const s of ['--dev','tandem://join/123','tandem://join/ABCDEF?address=unknown:90','tandem://join/ABCDEF?address=127.0.0.1:65536']) assert.equal(invite(s),undefined)
})

test('macOS and Windows share window-relative logical points and clip to visible work areas',()=>{
  const area={x:-500,y:90,width:1200,height:660}
  const monitors=[{workArea:{x:-800,y:0,width:800,height:600}},{workArea:{x:0,y:0,width:1280,height:960}}]
  const data={left:0,top:0,x:230,y:220,width:1200,height:660}
  assert.deepEqual(pointerTarget(area,monitors,data),{x:-270,y:310})
  assert.deepEqual(pointerTarget(area,monitors,{...data,x:1300}),{x:698,y:310})
  assert.equal(pointerTarget(area,monitors,{...data,width:Infinity}),undefined)
  assert.equal(pointerTarget(area,[],data),undefined)
})

test('development watcher sends private hot updates and serves versioned sources',{timeout:6000},async t=>{
  const dir=await mkdtemp(join(tmpdir(),'tandem-test-'))
  await writeFile(join(dir,'index.html'),'<head></head>')
  const token='f'.repeat(32)
  const server=createServer({TANDEM_NATIVE_TOKEN:token},development(dir))
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const abort=new AbortController()
  t.after(async()=>{
    abort.abort()
    server.close()
    server.closeAllConnections()
    await rm(dir,{recursive:true,force:true})
  })
  const url='http://127.0.0.1:'+server.address().port
  const request=path=>fetch(url+path,{headers:{cookie:'tandem_native='+token},signal:abort.signal})
  assert.equal((await fetch(url+'/api/dev-events')).status,403)
  assert.match(await (await request('/')).text(),/dev-client/)
  const reader=(await request('/api/dev-events')).body.pipeThrough(new TextDecoderStream()).getReader()
  await reader.read()
  await writeFile(join(dir,'physics.mjs'),'export const X=5')
  let chunk=''
  while(!chunk.includes('\n\n')) chunk+=(await reader.read()).value
  const {revision,files}=JSON.parse(chunk.slice(6))
  assert.deepEqual(files,['physics.mjs'])
  assert.equal(await (await request('/__dev/'+revision+'/physics.mjs')).text(),'export const X=5')
})
