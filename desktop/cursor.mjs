import koffi from 'koffi'

// Bind once in the main process. The sandboxed renderer only sends a
// position relative to its own playfield, never an arbitrary desktop point.
export function pointerDriver(screen) {
  if (process.platform==='win32') {
    const user=koffi.load('user32.dll')
    const set=user.func('int __stdcall SetCursorPos(int x, int y)')
    return point=>{
      const {x,y}=screen.dipToScreenPoint(point)
      return !!set(x,y)
    }
  }
  if (process.platform==='darwin') {
    const core=koffi.load('/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics')
    const point=koffi.struct('TandemPoint',{x:'double',y:'double'})
    const warp=core.func('CGWarpMouseCursorPosition','int',[point])
    const resume=core.func('CGAssociateMouseAndMouseCursorPosition','int',['uint32_t'])
    return p=>warp(p)===0 && resume(1)===0
  }
  throw new Error('Tandem supports macOS and Windows.')
}
