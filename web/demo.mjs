import {chromium} from 'playwright'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {writeFileSync,mkdirSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
const scenes=[
  ['statement-1440','The statement shows the spendable balance and every posting in UTC.'],
  ['payment-form','Reserve 123.45 USD from operating cash for supplier payments.'],
  ['reservation','The reservation debits the source and credits the reserved liability.'],
  ['settlement','Capture moves funds to clearing. The signed receipt releases them to the recipient.'],
  ['reversal','The controller posts a compensating entry. The original journal remains visible.'],
  ['exceptions','A one-cent mismatch stays pending. The batch preserves the observed amount.'],
  ['operations','The worker tracks each aggregate version in a durable inbox.'],
  ['interrupted','A failed refresh identifies stale data and keeps the last confirmed values visible.'],
  ['recovery','After recovery, the operator can refresh delivery diagnostics.']
]
const captions=scenes.map(([,text],i)=>({text,startMs:i*5000,endMs:(i+1)*5000,timestampMs:null,confidence:null}))
writeFileSync('docs/captions.json',JSON.stringify(captions,null,2))
mkdirSync('target/frames',{recursive:true})
const browser=await chromium.launch({channel:'chrome'})
const page=await browser.newPage({viewport:{width:1440,height:1000}})
for(const [index,[name,text]] of scenes.entries()){
  const frame='<style>body{margin:0;background:#492440;color:white;font:28px Calibri,Arial}img{display:block;width:1440px;height:900px}p{margin:0;text-align:center;padding:31px}</style><img src="../../docs/screens/'+name+'.png"><p>'+text+'</p>'
  writeFileSync('target/frames/frame.html',frame)
  await page.goto(pathToFileURL(resolve('target/frames/frame.html')).href)
  await page.screenshot({path:'target/frames/'+index+'.png'})
}
await browser.close()
writeFileSync('target/frames/sequence.txt',scenes.map((_,i)=>"file '"+i+".png'\nduration 5\n").join('')+"file '8.png'\n")
execFileSync(process.env.FFMPEG||'ffmpeg',['-y','-loglevel','error','-f','concat','-safe','0','-i','target/frames/sequence.txt','-r','24','-pix_fmt','yuv420p','-c:v','libx264','-threads','3','-crf','20','-movflags','+faststart','docs/demo.mp4'],{stdio:'inherit'})
