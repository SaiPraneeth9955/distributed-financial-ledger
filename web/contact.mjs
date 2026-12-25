import {chromium} from 'playwright'
import {pathToFileURL} from 'node:url'
import {resolve} from 'node:path'
import {writeFileSync} from 'node:fs'
const browser=await chromium.launch({channel:'chrome'})
const names=['statement','form','payments','detail','journal','audit','batches','exceptions','operations']
const page=await browser.newPage({viewport:{width:1200,height:1000}})
for(const width of [360,390,768,1024,1440,1920]){
  const html='<style>body{margin:0;display:grid;grid-template-columns:repeat(3,1fr);font:14px Arial;gap:4px}img{display:block;width:100%;height:306px;object-fit:contain;background:#eee}</style>'+names.map(n=>'<div>'+n+'<img src="acceptance/'+n+'-'+width+'.png"></div>').join('')
  writeFileSync('target/contact.html',html)
  await page.goto(pathToFileURL(resolve('target/contact.html')).href)
  await page.screenshot({path:'target/contact-'+width+'.png'})
}
await browser.close()
