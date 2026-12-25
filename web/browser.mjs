import {chromium} from 'playwright'
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import assert from 'node:assert/strict'
const password=readFileSync('.env','utf8').match(/^DEMO_PASSWORD=(.+)$/m)[1]
const browser=await chromium.launch({channel:'chrome'})
const results=[]
const failures=[]
const url=(process.env.LEDGER_URL||'http://localhost:8080')+'/'
mkdirSync('docs/screens',{recursive:true})
async function signIn(page,login='north.controller'){
  await page.goto(url)
  await page.getByLabel('Username').fill(login)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button',{name:'Sign in'}).click()
  await page.getByRole('heading',{name:'Operating cash'}).waitFor()
  await page.locator('tbody tr').first().waitFor()
}
try {
  const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'})
  page.setDefaultTimeout(10000)
  page.on('pageerror',error=>failures.push(error.stack))
  await page.addInitScript(()=>{
    window.metrics={cls:0,lcp:0,events:[],shifts:[]}
    let windowStart=0,last=0,score=0
    new PerformanceObserver(list=>{for(const e of list.getEntries()) {
      if(e.hadRecentInput)continue
      if(e.startTime-last>1000||e.startTime-windowStart>5000){windowStart=e.startTime;score=0}
      last=e.startTime
      score+=e.value
      window.metrics.cls=Math.max(score,window.metrics.cls)
      window.metrics.shifts.push([Math.round(e.startTime),e.value,e.sources.map(s=>s.node?.nodeName)])
    }}).observe({type:'layout-shift',buffered:true})
    new PerformanceObserver(list=>{window.metrics.lcp=list.getEntries().at(-1).startTime}).observe({type:'largest-contentful-paint',buffered:true})
    new PerformanceObserver(list=>{for(const e of list.getEntries()) if(e.interactionId)window.metrics.events.push(e.duration)}).observe({type:'event',durationThreshold:16,buffered:true})
  })
  await signIn(page)
  await page.evaluate(readFileSync('web/node_modules/axe-core/axe.min.js','utf8'))
  async function capture(name) {
    await page.waitForTimeout(250)
    const result=await page.evaluate(async()=>{
      const report=await window.axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa','wcag22aa']}})
      return {width:innerWidth,overflow:document.documentElement.scrollWidth-innerWidth,
        violations:report.violations.map(v=>({id:v.id,nodes:v.nodes.map(n=>n.target)})),heap:performance.memory?.usedJSHeapSize}
    })
    results.push({name,...result})
    assert.equal(result.overflow,0,name)
    await page.screenshot({path:'docs/screens/'+name+'.png'})
  }
  const view=async name=>{
    await page.getByRole('combobox',{name:'Workspace'}).selectOption(name)
    await page.getByRole('heading',{name,exact:true}).waitFor()
    await page.locator('[role=status]').filter({hasText:/Loading/}).waitFor({state:'hidden'})
  }
  for(const width of [360,390,768,1024,1440,1920]) {
    await page.setViewportSize({width,height:width<700?844:900})
    await capture('statement-'+width)
  }
  await page.setViewportSize({width:1440,height:900})
  if(!process.env.SKIP_POST) {
  await page.getByRole('button',{name:'New payment'}).click()
  await page.getByLabel('Destination').selectOption({label:'Supplier payments · USD'})
  await page.getByLabel('Amount',{exact:true}).fill('123.45')
  await capture('payment-form')
  await page.getByRole('button',{name:'Reserve funds'}).click()
  await page.getByRole('button',{name:'Capture funds'}).waitFor()
  await capture('reservation')
  await page.getByRole('button',{name:'Capture funds'}).click()
  await page.getByRole('button',{name:'Reverse payment'}).waitFor({timeout:20000})
  await capture('settlement')
  await page.setViewportSize({width:390,height:844})
  await capture('settlement-mobile')
  await page.setViewportSize({width:1440,height:900})
  await page.getByRole('button',{name:'Reverse payment'}).click()
  await page.getByLabel('Reason').fill('Browser verification')
  await page.locator('dialog button.primary').click()
  await page.getByText('Reversed',{exact:true}).first().waitFor()
  await capture('reversal')
  }
  await view('Payments')
  await capture('payments')
  await view('Journal')
  await capture('journal')
  await view('Reconciliation')
  await page.locator('tbody button').first().click()
  await page.getByText('Mismatch',{exact:true}).first().waitFor()
  await capture('exceptions')
  await view('Audit')
  await capture('audit')
  await view('Operations')
  await capture('operations')
  await page.route('**/api/v1/health',route=>route.abort())
  await page.getByRole('button',{name:'Refresh'}).click()
  await page.getByRole('alert').waitFor()
  await capture('interrupted')
  await page.unroute('**/api/v1/health')
  await page.getByRole('button',{name:'Refresh'}).click()
  await page.getByRole('alert').waitFor({state:'hidden'})
  await capture('recovery')
  const other=await browser.newPage()
  await signIn(other,'south.auditor')
  assert.equal(await other.getByRole('button',{name:'New payment'}).count(),0)
  await other.reload()
  await other.getByRole('heading',{name:'Operating cash'}).waitFor()
  console.log('Independent auditor session and reload passed')
  results.push({metrics:await page.evaluate(()=>window.metrics),browser:browser.version()})
  assert.deepEqual(failures,[])
} finally {
  writeFileSync('evidence/browser.json',JSON.stringify({results,failures},null,2))
  console.log(results.map(r=>[r.name,r.violations?.map(v=>v.id)]))
  await browser.close()
}
