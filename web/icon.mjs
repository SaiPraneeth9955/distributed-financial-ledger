import {chromium} from 'playwright'
import {mkdirSync} from 'node:fs'
const browser=await chromium.launch({channel:'chrome'})
const page=await browser.newPage({viewport:{width:64,height:64}})
await page.setContent('<style>body{margin:0;background:#492440}div{margin:12px;border:3px solid white;height:34px;background:linear-gradient(90deg,transparent 46%,white 46% 54%,transparent 54%)}p{margin:9px 0;border-bottom:3px solid white}</style><div><p></p><p></p></div>')
mkdirSync('web/public/assets',{recursive:true})
await page.screenshot({path:'web/public/assets/ledger.png'})
await browser.close()
