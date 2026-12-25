import {chromium} from 'playwright'
import {readFileSync,writeFileSync} from 'node:fs'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
const browser=await chromium.launch({channel:'chrome'})
const page=await browser.newPage({viewport:{width:1280,height:800},deviceScaleFactor:1})
const password=readFileSync('.env','utf8').match(/^DEMO_PASSWORD=(.+)$/m)[1]
const captions=[]
let recording=false,frames=0
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))
async function scene(text) {
  if(captions.length)captions.at(-1).endMs=frames*100
  captions.push({text,startMs:frames*100,endMs:0,timestampMs:null,confidence:null})
  await page.evaluate(text=>document.getElementById('caption').textContent=text,text)
}
const button=name=>page.getByRole('button',{name,exact:true})
const workspace=page.getByRole('combobox',{name:'Workspace'})
const encoder=spawn(process.env.FFMPEG||'ffmpeg',['-y','-loglevel','error','-f','image2pipe','-framerate','10','-vcodec','mjpeg','-i','pipe:0','-c:v','libx264','-threads','3','-pix_fmt','yuv420p','-crf','20','-movflags','+faststart','docs/demo.mp4'],{stdio:['pipe','ignore','inherit']})
const finished=once(encoder,'exit')
async function record(){
  while(recording){
    const start=performance.now()
    const image=await page.screenshot({type:'jpeg',quality:91})
    if(!encoder.stdin.write(image))await once(encoder.stdin,'drain')
    frames++
    await delay(Math.max(0,100-(performance.now()-start)))
  }
}
let capture
try{
  await page.goto('http://localhost:8080/')
  await page.getByLabel('Username').fill('north.controller')
  await page.getByLabel('Password').fill(password)
  await button('Sign in').click()
  await page.locator('tbody tr').first().waitFor()
  await page.evaluate(()=>{
    const caption=document.createElement('div')
    caption.id='caption'
    Object.assign(caption.style,{position:'fixed',bottom:'0',left:'0',width:'100%',zIndex:'999',
      background:'#492440',color:'white',font:'24px Calibri,Arial',textAlign:'center',padding:'18px',
      pointerEvents:'none'})
    document.body.appendChild(caption)
  })
  recording=true
  capture=record()
  await scene('The account statement shows the available balance and each confirmed posting.')
  await delay(3000)
  await button('New payment').click()
  await scene('Reserve 123.45 USD from operating cash for supplier payments.')
  await page.getByLabel('Destination').selectOption({label:'Supplier payments · USD'})
  await page.getByLabel('Amount',{exact:true}).pressSequentially('123.45',{delay:180})
  await delay(1800)
  await button('Reserve funds').click()
  await button('Capture funds').waitFor()
  await scene('The journal debits operating cash and credits the reserve account.')
  await delay(3500)
  await scene('Capture moves funds to clearing. The worker delivers a signed simulated receipt.')
  await button('Capture funds').click()
  await button('Reverse payment').waitFor({timeout:25000})
  await scene('The accepted receipt settles the payment. Each journal reference has two equal legs.')
  await delay(2400)
  await page.mouse.wheel(0,430)
  await delay(3200)
  await page.mouse.wheel(0,-430)
  await delay(1500)
  await scene('The controller reverses the transfer with a reason. The original entries remain.')
  await button('Reverse payment').click()
  await page.getByLabel('Reason').pressSequentially('Duplicate purchase order',{delay:70})
  await delay(800)
  await page.locator('dialog button.primary').click()
  await page.getByText('Reversed',{exact:true}).first().waitFor()
  await delay(3200)
  await workspace.selectOption('Reconciliation')
  await page.locator('tbody button').first().click()
  await page.getByText('Mismatch',{exact:true}).first().waitFor()
  await scene('The batch compares each capture with simulated receipts. A one-cent variance remains pending.')
  await delay(4000)
  await workspace.selectOption('Operations')
  await page.getByText('Delivery diagnostics').waitFor()
  await scene('The delivery counters distinguish queued events from unprocessed broker messages.')
  await delay(3000)
  await page.route('**/api/v1/health',route=>route.abort())
  await button('Refresh').click()
  await page.getByRole('alert').waitFor()
  await scene('A failed refresh marks the last confirmed values as stale.')
  await delay(3200)
  await page.unroute('**/api/v1/health')
  await button('Refresh').click()
  await page.getByRole('alert').waitFor({state:'hidden'})
  await scene('A successful refresh restores the current delivery state.')
  await delay(3000)
  const proof=readFileSync('evidence/isolation.txt','utf8').split(/\r?\n/).filter(s=>s.startsWith('isolation=READ_COMMITTED'))
  const fault=readFileSync('evidence/faults.txt','utf8').trim()
  await page.evaluate(({proof,fault})=>{
    const block=document.createElement('section')
    Object.assign(block.style,{position:'fixed',inset:'0',background:'#f6f3ee',padding:'50px',fontSize:'22px',overflow:'auto'})
    for(const [title,body] of [['Concurrent debit · test output',proof.join('\n')],['Interrupted settlement · test output',fault]]) {
      const h=document.createElement('h2')
      h.textContent=title
      const pre=document.createElement('pre')
      pre.textContent=body
      Object.assign(pre.style,{font:'17px/1.7 Consolas,monospace',whiteSpace:'pre-wrap',background:'white',padding:'22px'})
      block.append(h,pre)
    }
    document.body.appendChild(block)
  },{proof,fault})
  await scene('At one, eight and 32 clients, ten debits succeeded and 54 exceeded the balance.')
  await delay(5200)
  await scene('After the API and worker stopped, the original response returned with one receipt and six legs.')
  await delay(5200)
} finally {
  recording=false
  await capture
  encoder.stdin.end()
  const [status]=await finished
  await browser.close()
  if(status!==0)throw Error('Video encoding failed')
  if(captions.length)captions.at(-1).endMs=frames*100
  writeFileSync('docs/captions.json',JSON.stringify(captions,null,2))
  console.log(frames,'frames',captions.length,'captions')
}
