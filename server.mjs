// LAN lobby. Only WebRTC setup messages travel through this process.
import { createHmac, randomBytes } from 'node:crypto'
import { installLAN } from './lan.mjs'
import { readFile, realpath, stat } from 'node:fs/promises'
import { createServer as createHttpServer } from 'node:http'
import { isIPv4, isIPv6 } from 'node:net'
import { networkInterfaces } from 'node:os'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const PUBLIC = fileURLToPath(new URL('./public/', import.meta.url))
const CAPACITY = 8
const MAX_SIGNAL = 64 * 1024
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.gif': 'image/gif', '.avif': 'image/avif',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg',
}

function validIceHost(host) {
  if (!host) return false
  if (host.startsWith('[')) return isIPv6(host.slice(1, -1))
  if (/^[\d.]+$/.test(host)) return isIPv4(host)
  const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
  return host.length <= 253 && host.split('.').every(part => label.test(part))
}

function iceUrls(value, key) {
  if (!value?.trim()) return []
  return value.split(',').map(entry => {
    const url = entry.trim().toLowerCase()
    const match = /^(stun|turn|turns):(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::(\d{1,5}))?(?:\?transport=(udp|tcp))?$/.exec(url)
    const [, scheme, host, port, transport] = match || []
    if (!validIceHost(host) || (port && (+port < 1 || +port > 65535))
      || (key === 'STUN_URLS') !== (scheme === 'stun')
      || (transport && scheme === 'stun')
      || (transport === 'udp' && scheme === 'turns')) {
      throw new Error(key + ' contains an invalid ICE URL.')
    }
    return url
  })
}

function configureIce({ STUN_URLS, TURN_URLS, TURN_SECRET }) {
  const stun = iceUrls(STUN_URLS, 'STUN_URLS')
  const turn = iceUrls(TURN_URLS, 'TURN_URLS')
  if (Boolean(turn.length) !== Boolean(TURN_SECRET?.trim())) {
    throw new Error('Set both TURN_URLS and TURN_SECRET to enable a relay.')
  }
  // coturn's REST authentication uses an expiring username and HMAC-SHA1.
  // Generate a separate credential for each end of every new connection.
  return () => {
    const servers = []
    if (stun.length) servers.push({ urls: stun })
    if (turn.length) {
      const expires = Math.floor(Date.now() / 1000) + 3600
      const username = expires + ':' + randomBytes(12).toString('hex')
      const credential = createHmac('sha1', TURN_SECRET).update(username).digest('base64')
      servers.push({ urls: turn, username, credential })
    }
    return servers.length ? servers : undefined
  }
}

function loopback(host = '') {
  if (host === '::1') return true
  const name = host.replace(/:\d+$/, '').toLowerCase()
  return name === 'localhost' || name === '[::1]' || (isIPv4(name) && name.startsWith('127.'))
}

function lanUrls(port) {
  // Prefer physical interfaces over VPNs and virtual bridges in the invite UI.
  const priority = name => /^(en\d|eth|wlan|wl|wi-fi|ethernet)/i.test(name) ? 0 : 1
  const urls = Object.entries(networkInterfaces())
    .sort(([a], [b]) => priority(a) - priority(b))
    .flatMap(([, addresses]) => addresses)
    .filter(a => a.family === 'IPv4' && !a.internal)
    .map(a => `http://${a.address}:${port}`)
  return [...new Set(urls)]
}

async function serveFile(pathname, res, dev) {
  let path
  try {
    path = decodeURIComponent(pathname === '/' ? '/index.html' : pathname)
  } catch {
    return res.writeHead(400).end()
  }
  if (path.includes('\\') || path.includes('\0') || path.split('/').some(part => part.startsWith('.'))) {
    return res.writeHead(404).end()
  }
  try {
    const root = dev?.root ?? PUBLIC
    const file = await realpath(join(root, path))
    const mime = MIME[extname(file).toLowerCase()]
    if (!mime || !file.startsWith(root) || !(await stat(file)).isFile()) {
      return res.writeHead(404).end()
    }
    let bytes = await readFile(file)
    if (dev && path === '/index.html') bytes = dev.inject(bytes)
    res.writeHead(200, { 'Content-Type': mime, 'Content-Length': bytes.length }).end(bytes)
  } catch {
    res.writeHead(404).end()
  }
}

const event = body => `data: ${JSON.stringify(body)}\n\n`
function write(peer, chunk) {
  const stream = peer.res
  if (stream.destroyed || stream.writableEnded) return false
  if (stream.writableLength > 2 * MAX_SIGNAL) {
    stream.destroy()
    return false
  }
  stream.write(chunk)
  return true
}

function subscribe(rooms, params, res, getIceServers) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store, no-transform',
    'X-Accel-Buffering': 'no',
  })
  const fail = code => res.end(event({ type: 'error', code }))
  const key = params.get('room')
  const token = params.get('token')
  const role = params.get('role')
  if (!/^[A-Z0-9]{6}$/.test(key) || !/^[\da-f]{32}$/i.test(token) || !['host', 'guest'].includes(role)) {
    return fail('invalid')
  }

  const id = randomBytes(8).toString('hex')
  const peer = { res, token, id }
  let room = rooms.get(key)
  if (role === 'host') {
    if (room) return fail('taken')
    room = { host: peer, peers: new Map() }
    rooms.set(key, room)
  } else {
    if (!room) return fail('not-found')
    if (room.peers.size >= CAPACITY) return fail('full')
    if (room.peers.has(token)) return fail('invalid')
  }
  room.peers.set(token, peer)
  const heartbeat = setInterval(() => write(peer, ': ping\n\n'), 15000)
  heartbeat.unref()
  res.once('close', () => {
    clearInterval(heartbeat)
    // A late close callback must never remove a newly created room.
    if (rooms.get(key) !== room || room.peers.get(token) !== peer) return
    room.peers.delete(token)
    if (peer === room.host) {
      rooms.delete(key)
      for (const guest of room.peers.values()) guest.res.end(event({ type: 'closed' }))
    } else {
      write(room.host, event({ type: 'leave', id }))
    }
  })
  write(peer, event({ type: 'ready', id, host: room.host.id, iceServers: getIceServers() }))
  // A host may have been waiting longer than the lifetime of a TURN password.
  if (peer !== room.host) write(room.host, event({ type: 'join', id, iceServers: getIceServers() }))
}

function routeSignal(rooms, body) {
  const message = JSON.parse(body)
  if (!message || !Object.hasOwn(message, 'data')) return 400
  const { room: key, token, to, data } = message
  const room = rooms.get(key)
  if (!room) return 404
  const sender = room.peers.get(token)
  if (!sender) return 401
  const receiver = [...room.peers.values()].find(peer => peer.id === to)
  if (!receiver) return 404
  if (sender === receiver || (sender !== room.host && receiver !== room.host)) return 403
  const packet = event({ type: 'signal', from: sender.id, data })
  return write(receiver, packet) ? 204 : 410
}

function acceptSignal(rooms, req, res) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) return res.writeHead(415).end()
  let size = 0
  const chunks = []
  req.on('data', chunk => {
    size += chunk.length
    if (size <= MAX_SIGNAL) chunks.push(chunk)
    else if (!res.writableEnded) res.writeHead(413, { Connection: 'close' }).end()
  })
  req.on('end', () => {
    if (res.writableEnded) return
    let status
    try {
      status = routeSignal(rooms, Buffer.concat(chunks).toString('utf8'))
    } catch {
      status = 400
    }
    res.writeHead(status).end()
  })
}

export function createServer(env = process.env, dev = null) {
  const getIceServers = configureIce(env)
  const rooms = new Map()
  const token = env.TANDEM_NATIVE_TOKEN
  if (!/^[a-f0-9]{32}$/.test(token || '')) throw new Error('Launch Tandem.app to start the game.')
  const server = createHttpServer((req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cache-Control', 'no-store')
    let url
    try {
      url = new URL(req.url, 'http://localhost')
    } catch {
      return res.writeHead(400).end()
    }
    const { origin, host } = req.headers
    const local = loopback(host) && loopback(req.socket.remoteAddress?.replace(/^::ffff:/, ''))
    const authorized = local && req.headers.cookie?.split(/; */).includes('tandem_native=' + token)
    const guest = url.pathname === '/api/events' && url.searchParams.get('role') === 'guest'
    if (!authorized && !guest && !['/api/signal','/api/room'].includes(url.pathname)) {
      return res.writeHead(403,{'Content-Type':'text/plain'}).end('Open Tandem.app to play.')
    }
    if (!url.pathname.startsWith('/api/')) {
      if (!['GET', 'HEAD'].includes(req.method)) return res.writeHead(405).end()
      return serveFile(dev ? dev.resolve(url.pathname) : url.pathname, res, dev)
    }
    if ((origin && origin !== 'http://' + host && origin !== 'https://' + host) ||
        ['same-site', 'cross-site'].includes(req.headers['sec-fetch-site'])) {
      return res.writeHead(403).end()
    }
    if (authorized && dev && req.method === 'GET' && dev.route(url.pathname, res)) return
    if (lan.route(req, res, url)) return
    if (url.pathname === '/api/info' && req.method === 'GET') {
      const urls = lanUrls(req.socket.localPort)
      return res.writeHead(200, { 'Content-Type': MIME['.json'] }).end(JSON.stringify({ urls }))
    }
    if (url.pathname === '/api/events' && req.method === 'GET') return subscribe(rooms, url.searchParams, res, getIceServers)
    if (url.pathname === '/api/signal' && req.method === 'POST') return acceptSignal(rooms, req, res)
    res.writeHead(404).end()
  })
  if (dev) server.once('close', () => dev.close())
  const lan = installLAN(server, {hasRoom:key=>rooms.has(key)})
  return server
}
