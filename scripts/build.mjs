import { packager } from '@electron/packager'
import { execFileSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, readdir, rm, access } from 'node:fs/promises'
import { createWriteStream } from 'node:fs'
import { join, resolve } from 'node:path'
import { finished } from 'node:stream/promises'
import yazl from 'yazl'

const base=resolve(import.meta.dirname,'..')
const out=join(base,'dist')
const read=async file=>JSON.parse(await readFile(join(base,file),'utf8'))
const metadata=await read('package.json')
const checksums=await read('node_modules/electron/checksums.json')
const platform=process.argv[2] || process.platform
if (!['win32','darwin'].includes(platform)) throw Error('Specify win32 or darwin')
const mac=platform==='darwin'
if (mac && process.platform!=='darwin') throw Error('Run the macOS build on a Mac.')
const arch=mac?'arm64':'x64'
await mkdir(out,{recursive:true})
const dir=await mkdtemp(join(out,'stage-'))
try {
  for (const file of ['desktop','public','server.mjs','lan.mjs','dev','package.json','package-lock.json']) {
    await cp(join(base,file),join(dir,file),{recursive:true})
  }
  // Install the target native bindings, even when cross-building on macOS.
  execFileSync(process.execPath,[process.env.npm_execpath,'ci','--omit=dev','--ignore-scripts','--no-audit','--no-fund',
    '--os='+platform,'--cpu='+arch],{cwd:dir,stdio:'inherit'})
  await access(join(dir,'node_modules','@koromix','koffi-'+platform+'-'+arch))
  const [folder]=await packager({
    dir,out,name:'Tandem',platform,arch,overwrite:true,prune:false,asar:false,
    electronVersion:metadata.devDependencies.electron,appVersion:metadata.version,
    download:{checksums,cacheRoot:process.env.electron_config_cache},
    icon:join(base,mac?'mac/Tandem.icns':'desktop/Tandem.ico'),
    appBundleId:'local.tandem.cursorplay',osxSign:false,
    win32metadata:{CompanyName:'Tandem'},
    extendInfo:{NSLocalNetworkUsageDescription:'Tandem connects players on your local network.'},
    protocols:[{name:'Tandem invitations',schemes:['tandem']}],
  })
  if (mac) {
    const bundle=join(folder,'Tandem.app')
    execFileSync('codesign',['--force','--deep','--sign','-',bundle])
    execFileSync('codesign',['--verify','--deep','--strict',bundle])
    execFileSync(join(bundle,'Contents/MacOS/Tandem'),['--check-startup'],{stdio:'inherit',timeout:45000})
  } else {
    const zip=new yazl.ZipFile()
    const file=createWriteStream(join(out,'Tandem-Windows-x64.zip'))
    zip.outputStream.pipe(file)
    for (const entry of await readdir(folder,{recursive:true,withFileTypes:true})) {
      if (!entry.isFile()) continue
      const path=join(entry.parentPath,entry.name)
      zip.addFile(path,'Tandem/'+path.slice(folder.length+1).replaceAll('\\','/'),{compress:true})
    }
    zip.end()
    await finished(file)
  }
  console.log('Built',folder)
} finally {
  await rm(dir,{recursive:true,force:true})
}
