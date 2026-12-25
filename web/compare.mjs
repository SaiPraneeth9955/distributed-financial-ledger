import {chromium} from 'playwright'
import {writeFileSync} from 'node:fs'
const browser=await chromium.launch({channel:'chrome'})
const page=await browser.newPage({viewport:{width:1440,height:900}})
const results=[]
for(const url of ["https://saipraneeth9955.github.io/agentledger-execution-governance/","https://saipraneeth9955.github.io/evalforge-ai-release-intelligence/","https://saipraneeth9955.github.io/nexusgraph-temporal-knowledge-engine/","https://saipraneeth9955.github.io/contextmatch-advertising-intelligence/"]){
  try {
    const response=await page.goto(url,{timeout:12000})
    await page.waitForTimeout(800)
    const title=await page.title()
    const text=await page.locator('body').innerText()
    const record={url,status:response.status(),title,heading:text.slice(0,100)}
    results.push(record)
    console.log(record)
    if(response.ok())await page.screenshot({path:'target/acceptance/'+url.split('/').at(-2)+'.png'})
  }catch(e){results.push({url,error:e.message.slice(0,160)})}
}
writeFileSync('evidence/portfolio.json',JSON.stringify(results,null,2))
await browser.close()
