import { watch, readFileSync, realpathSync } from 'node:fs'
import { sep } from 'node:path'

export function development(directory = new URL('../public/', import.meta.url)) {
  const root = realpathSync(directory) + sep
  const clients = new Set(), dirty = new Set()
  const loader = readFileSync(new URL('./client.mjs',import.meta.url))
  let timer, revision = 0
  const watcher = watch(root, {recursive:true}, (_,file)=>{
    if (!file || !/\.(mjs|css|svg|html|woff2)$/.test(file)) return
    dirty.add(file)
    clearTimeout(timer)
    timer=setTimeout(()=>{
      const message=JSON.stringify({revision:++revision, files:[...dirty]})
      for (const res of clients) res.write('data: '+message+'\n\n')
      dirty.clear()
    },150)
  })
  return {
    root,
    // Prefix the entire module graph. Relative imports then fetch the same
    // revision without changing any import specifiers in source or on disk.
    resolve: path => path.replace(/^\/__dev\/\d+\//, '/'),
    inject: bytes => Buffer.from(bytes.toString().replace('<head>', '<head><script src="/api/dev-client"></script>')),
    route(path,res) {
      if (path==='/api/dev-client') {
        res.writeHead(200, {'Content-Type':'text/javascript; charset=utf-8'}).end(loader)
        return true
      }
      if (path!=='/api/dev-events') return false
      res.writeHead(200, {'Content-Type':'text/event-stream', 'Cache-Control':'no-store'})
      res.write(': watching\n\n')
      clients.add(res)
      res.once('close',()=>clients.delete(res))
      return true
    },
    close() { watcher.close(); clearTimeout(timer) }
  }
}
