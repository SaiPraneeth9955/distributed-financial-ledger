import {chromium} from 'playwright'
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import assert from 'node:assert/strict'
const browser=await chromium.launch({channel:'chrome'})
const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'})
const url=process.env.LEDGER_URL||'http://localhost:8080'
const results=[],failures=[]
const path='target/acceptance'
mkdirSync(path,{recursive:true})
const btn=name=>page.getByRole('button',{name,exact:true})
const workspace=page.getByRole('combobox',{name:'Workspace'})
const heading=page.locator('h1')
page.setDefaultTimeout(12000)
page.on('pageerror',e=>failures.push(e.message))
await page.addInitScript(()=>{
  window.stats={lcp:0,cls:0,events:[]}
  let first=0,prev=0,total=0
  new PerformanceObserver(list=>{for(const e of list.getEntries()){
    if(e.hadRecentInput)continue
    if(e.startTime-prev>1000||e.startTime-first>5000){first=e.startTime;total=0}
    total+=e.value
    prev=e.startTime
    window.stats.cls=Math.max(window.stats.cls,total)
  }}).observe({type:'layout-shift',buffered:true})
  new PerformanceObserver(list=>{window.stats.lcp=list.getEntries().at(-1).startTime}).observe({type:'largest-contentful-paint',buffered:true})
  new PerformanceObserver(list=>{for(const e of list.getEntries())if(e.interactionId)window.stats.events.push(e.duration)}).observe({type:'event',durationThreshold:16,buffered:true})
})
try{
  await page.goto(url)
  await page.getByLabel('Username').fill('north.controller')
  await page.getByLabel('Password').fill(readFileSync('.env','utf8').match(/^DEMO_PASSWORD=(.+)$/m)[1])
  await btn('Sign in').click()
  await page.locator('tbody tr').first().waitFor()
  await page.reload()
  await page.locator('tbody tr').first().waitFor()
  const cdp=await page.context().newCDPSession(page)
  await cdp.send('Performance.enable')
  const trace=[]
  cdp.on('Tracing.dataCollected',data=>trace.push(...data.value.filter(v=>['FunctionCall','Layout','Paint','EvaluateScript','EventDispatch','RunTask'].includes(v.name)).map(v=>[v.name,v.ts,v.dur])))
  await cdp.send('Tracing.start',{categories:'devtools.timeline'})
  const axe=readFileSync('web/node_modules/axe-core/axe.min.js','utf8')
  await page.evaluate(axe)
  const latency=[]
  const capture=async name=>{
    const tree=(await cdp.send('Accessibility.getFullAXTree')).nodes.filter(n=>!n.ignored)
    const roles=Object.fromEntries(['table','columnheader','button','dialog','status','alert','combobox'].map(r=>[r,tree.filter(n=>n.role.value===r).length]))
    const errors=await page.evaluate(async()=> (await window.axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa','wcag22aa']}})).violations.map(v=>[v.id,v.nodes.map(n=>n.target)]))
    for(const width of [360,390,768,1024,1440,1920]){
      await page.setViewportSize({width,height:width<700?844:900})
      const dims=await page.evaluate(()=>({overflow:document.documentElement.scrollWidth-innerWidth,
        controls:[...document.querySelectorAll('button,input,select')].filter(el=>el.offsetWidth&&el.closest('.scroll')===null&&el.getBoundingClientRect().right>innerWidth+1).length,
        rows:document.querySelectorAll('tbody tr').length}))
      results.push({name,width,...dims,roles,errors})
      await page.screenshot({path:path+'/'+name+'-'+width+'.png'})
    }
    await page.setViewportSize({width:1440,height:900})
  }
  const go=async name=>{
    const start=performance.now()
    await workspace.selectOption(name)
    await page.getByRole('heading',{name,exact:true}).waitFor()
    await page.locator('[role=status]').filter({hasText:/Loading/}).waitFor({state:'hidden'})
    latency.push([name,performance.now()-start])
  }
  await capture('statement')
  await btn('New payment').focus()
  await page.keyboard.press('Enter')
  await page.getByRole('dialog').waitFor()
  assert(await page.evaluate(()=>document.activeElement.closest('dialog')!==null))
  await page.keyboard.press('Tab')
  assert(await page.evaluate(()=>document.activeElement.closest('dialog')!==null))
  await page.getByLabel('Destination').selectOption({label:'Supplier payments · USD'})
  await page.getByLabel('Amount',{exact:true}).fill('0')
  await btn('Reserve funds').click()
  await page.locator('dialog [role=alert]').filter({hasText:/Invalid/}).waitFor()
  await capture('form')
  await page.keyboard.press('Escape')
  await page.waitForFunction(()=>document.activeElement?.textContent==='New payment')
  await go('Payments')
  await page.locator('tbody tr').first().waitFor()
  await capture('payments')
  await page.locator('tbody button').first().focus()
  await page.keyboard.press('Enter')
  await page.getByText('Posted journal').waitFor()
  await capture('detail')
  await go('Journal')
  await page.locator('tbody tr').first().waitFor()
  await capture('journal')
  await go('Audit')
  await capture('audit')
  await go('Reconciliation')
  await capture('batches')
  await page.locator('tbody button').first().click()
  await page.locator('h1').filter({hasText:/Batch /}).waitFor()
  await page.locator('tbody tr').first().waitFor()
  await capture('exceptions')
  await go('Operations')
  await page.getByText('Delivery diagnostics').waitFor()
  await capture('operations')
  const done=new Promise(resolve=>cdp.once('Tracing.tracingComplete',resolve))
  await cdp.send('Tracing.end')
  await done
  const metrics=Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m=>[m.name,m.value]))
  const browserStats=await page.evaluate(()=>({stats:window.stats,reduced:matchMedia('(prefers-reduced-motion: reduce)').matches,
    requests:performance.getEntriesByType('resource').map(r=>[new URL(r.name).pathname,r.duration,r.transferSize])}))
  const report={browser:browser.version(),results,latency,metrics,browserStats,failures,keyboard:'Enter, Tab, Escape and focus return passed'}
  writeFileSync('evidence/authenticated.json',JSON.stringify(report,null,2))
  writeFileSync('evidence/trace.json',JSON.stringify(trace))
  console.log(results.length,'captures',trace.length,'trace events',results.filter(x=>x.overflow||x.controls||x.errors.length).map(x=>[x.name,x.width,x.errors]))
  assert.deepEqual(failures,[])
}finally{await browser.close()}
