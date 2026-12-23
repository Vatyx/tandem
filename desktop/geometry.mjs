import { isIPv4 } from 'node:net'

export function invite(value) {
  if (typeof value!=='string' || value.length>160) return
  const match=/^tandem:\/\/join\/([A-Z0-9]{6})(?:\?address=([0-9.]+)(?::|%3[Aa])([1-9][0-9]{0,4}))?$/.exec(value)
  if (!match) return
  const [,code,host,port]=match
  if (!host) return [code,'']
  if (isIPv4(host) && +port<=65535) return [code,host+':'+port]
}

export function pointerTarget(bounds,displays,data) {
  const {x,y,left,top,width,height}=data
  if (![x,y,left,top,width,height].every(Number.isFinite) ||
      width<100 || height<55 || width>bounds.width+2 || height>bounds.height+2) return
  const tx=bounds.x+x, ty=bounds.y+y
  let closest, distance=Infinity
  for (const {workArea:a} of displays) {
    const x0=Math.max(a.x,bounds.x,bounds.x+left)+2
    const y0=Math.max(a.y,bounds.y,bounds.y+top)+2
    const x1=Math.min(a.x+a.width,bounds.x+bounds.width,bounds.x+left+width)-2
    const y1=Math.min(a.y+a.height,bounds.y+bounds.height,bounds.y+top+height)-2
    if (x1<=x0 || y1<=y0) continue
    const px=Math.round(Math.max(x0,Math.min(tx,x1)))
    const py=Math.round(Math.max(y0,Math.min(ty,y1)))
    const d=Math.hypot(tx-px,ty-py)
    if (d<distance) {closest={x:px,y:py};distance=d}
  }
  return closest
}
