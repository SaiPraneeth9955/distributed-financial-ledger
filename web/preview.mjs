import {chromium} from 'playwright'
import {pathToFileURL} from 'node:url'
import {resolve} from 'node:path'
const browser=await chromium.launch({channel:'chrome'})
try {
  const page=await browser.newPage({viewport:{width:1200,height:1000}})
  for(const name of process.argv.slice(2)) {
    const source=name==='portfolio'?'target/portfolio.html':'web/study.html'
    await page.goto(pathToFileURL(resolve(source)).href+'?mode='+name)
    for(const width of name==='portfolio'?[1200]:[1440,390]) {
      await page.setViewportSize({width,height:width===390?844:900})
      await page.screenshot({path:name==='portfolio'?'target/portfolio.png':'docs/design/'+name+'-'+width+'.png',fullPage:true})
    }
  }
} finally {await browser.close()}
