// Loaded ahead of main so a syntax error can be fixed by the next save.
(() => {
  let app, pending=false, scheduled, revision=0
  window.tandemDev={attach(api){app=api}}
  const events=new EventSource('/api/dev-events')
  const replaceable=new Set(['render','session','game','art','editor','sync','physics','bounds','walls'])
  function refreshWhenSafe() {
    clearTimeout(scheduled)
    if (app?.busy()) {
      scheduled=setTimeout(refreshWhenSafe,300)
      return
    }
    location.reload()
  }
  function styles(files) {
    for (const old of document.querySelectorAll('link[rel=stylesheet]')) {
      const url=new URL(old.href)
      if (!files.includes(url.pathname.slice(1))) continue
      const next=old.cloneNode()
      url.searchParams.set('v',revision)
      next.href=url
      next.onload=()=>old.remove()
      next.onerror=()=>next.remove()
      old.after(next)
    }
  }
  events.onmessage=async ({data})=>{
    const change=JSON.parse(data)
    revision=change.revision
    styles(change.files)
    const code=change.files.filter(name=>!name.endsWith('.css'))
    if (!code.length && app) return
    if (!app || pending || app.editing() || !code.every(name=>name.endsWith('.mjs') && replaceable.has(name.slice(0,-4)))) {
      pending=true
      if (app?.busy()) app.notice('Update ready · Applies at the main menu')
      refreshWhenSafe()
      return
    }
    const version=revision
    try {
      const modules=await Promise.all(['render','session','game','art','editor','sync'].map(async name=>
        [name,await import('/__dev/'+version+'/'+name+'.mjs')]))
      if (!pending && !app.editing()) app.replace(Object.fromEntries(modules))
    } catch {
      app.notice('Update failed · Fix the code and save again')
    }
  }
})()
