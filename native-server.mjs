// Private child process of the Mac window. The game UI and host controls are
// available only to the window that created this instance.
import { createServer } from './server.mjs'
import { createServer as probe } from 'node:net'

const game = createServer()
let stopping = false

function stop() {
  if (stopping) return
  stopping = true
  process.stdin.pause()
  game.close(() => process.exit())
  game.closeAllConnections()
  setTimeout(() => process.exit(), 1200).unref()
}
process.stdin.on('end', stop)
process.stdin.resume()
process.once('SIGTERM', stop)
process.once('SIGINT', stop)
process.once('SIGHUP', stop)

async function choosePort() {
  // On macOS a wildcard listen can coexist with a loopback-only listener.
  // Probe the exact address that WebKit will use before binding to the LAN.
  return new Promise(resolve => {
    const check = probe()
    check.once('error', () => resolve(0))
    check.listen(4187, '127.0.0.1', () => check.close(() => resolve(4187)))
  })
}
let port = await choosePort()
game.on('error', error => {
  if (port && error.code === 'EADDRINUSE') {
    port=0
    game.listen(0, '0.0.0.0')
  } else {
    console.error(error.message)
    process.exit(1)
  }
})
game.once('listening', () => {
  process.stdout.write('http://127.0.0.1:' + game.address().port + '/\n')
})
if (!stopping) game.listen(port, '0.0.0.0')
