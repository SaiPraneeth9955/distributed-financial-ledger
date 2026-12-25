import {chromium} from 'playwright'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {writeFileSync} from 'node:fs'
const browser=await chromium.launch({channel:'chrome'})
const page=await browser.newPage({viewport:{width:1000,height:1200}})
const css=`
@page{size:A4;margin:0}
*{box-sizing:border-box}
body{margin:0;font:15px/1.52 Calibri,Arial;color:#332634}
section{padding:46px 50px;width:210mm;height:297mm;break-after:page;position:relative}
header{color:#762844;font-weight:bold;letter-spacing:1.5px;border-bottom:2px solid #762844;padding-bottom:10px}
h1,h2{font-family:Georgia;font-weight:400;color:#492440}
h1{font-size:36px;line-height:1.1;margin:25px 0 18px}
h2{font-size:23px;margin:20px 0 6px}
p{margin:6px 0 13px}
img{width:100%;border:1px solid #cebdc2}
section:nth-of-type(2) img{width:80%;margin:auto;display:block}
section:nth-of-type(2) td{padding:6px 9px}
aside{background:#f6f3ee;padding:16px 22px;margin-top:20px}
footer{position:absolute;bottom:36px;color:#735461}
table{width:100%;border-collapse:collapse;font-size:15px}
th,td{padding:9px;text-align:left;border-bottom:1px solid #cebdc2}
th{background:#eee4df}
`
const summary=`<section><header>ENGINEERING BRIEF &nbsp; / &nbsp; FINANCIAL SYSTEMS</header>
<h1>Distributed Financial Ledger<br>and Settlement System</h1>
<p>A synthetic payment can be delivered repeatedly. Its financial effect must occur once, even when the broker is unavailable or a confirmation is lost.</p>
<img src="../docs/screens/settlement.png">
<h2>One posting authority</h2>
<p>The Spring Boot API locks accounts in UUID order. A PostgreSQL function writes a balanced pair, updates the projection and refuses overdrafts. The payment transition, request result, audit trail and outbox commit together.</p>
<aside><b>React → REST → PostgreSQL → Kafka → worker</b><br>The worker persists a simulated receipt and sends a signed command back to the API. The worker database role cannot write a journal. A repeated delivery keeps the same receipt identity.</aside>
<h2>Accounting model</h2>
<p>Reservation moves value from the source to a reserved liability. Capture moves it to clearing. Acceptance credits the destination. Refusal returns the funds. A reversal adds a compensating pair.</p>
<footer>01 &nbsp; / &nbsp; Local simulation · USD, EUR and INR in minor units</footer></section>
<section><header>VERIFICATION &nbsp; / &nbsp; RECOVERY</header>
<h1>What survived interruption</h1>
<table><tr><th>Exercise</th><th>Observation</th></tr>
<tr><td>100 identical requests</td><td>One reservation and the same response for every caller.</td></tr>
<tr><td>Competing debits</td><td>Ten successes from 64 requests against ten cents.</td></tr>
<tr><td>Broker stopped, worker and API killed</td><td>Capture survived. The retry returned its original result. One receipt and six journal legs remained.</td></tr>
<tr><td>Spring Batch failure on item six</td><td>Five committed exceptions survived. Restart completed all 12 with no journal change.</td></tr>
<tr><td>Database restore</td><td>1.497 s for a local dump and restore, with matching aggregate checks.</td></tr></table>
<h2>Reconciling independent evidence</h2>
<p>The batch compares a captured journal amount with frozen partner observations. Missing receipts and mismatches remain visible for investigation.</p>
<img src="../docs/screens/exceptions.png">
<h2>Limits of the evidence</h2>
<p>The single-broker local deployment has no high availability. The original relay accumulated a queue under sustained load. The experiment measured local reservations, not external settlement capacity. The application uses synthetic money and a shared demo password.</p>
<footer>02 &nbsp; / &nbsp; Reproduce with the scripts and evidence in the repository</footer></section>`
writeFileSync('target/briefing.html','<!doctype html><meta charset="utf-8"><style>'+css+'</style>'+summary)
await page.goto(pathToFileURL(resolve('target/briefing.html')).href)
await page.pdf({path:'docs/briefing.pdf',printBackground:true,preferCSSPageSize:true})
await browser.close()
