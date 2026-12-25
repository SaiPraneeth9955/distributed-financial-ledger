import {chromium} from 'playwright'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {writeFileSync} from 'node:fs'
const browser=await chromium.launch({channel:'chrome'})
const page=await browser.newPage({viewport:{width:1000,height:1200}})
const css=`
@page{size:A4;margin:0}
*{box-sizing:border-box}
body{margin:0;font:15px/1.42 Calibri,Arial;color:#332634}
section{padding:46px 50px;width:210mm;height:297mm;break-after:page;position:relative}
header{color:#762844;font-weight:bold;letter-spacing:1.5px;border-bottom:2px solid #762844;padding-bottom:10px}
h1,h2{font-family:Georgia;font-weight:400;color:#492440}
h1{font-size:36px;line-height:1.1;margin:25px 0 18px}
h2{font-size:23px;margin:20px 0 6px}
p{margin:6px 0 13px}
img{width:100%;border:1px solid #cebdc2}
section:nth-of-type(3) img,section:nth-of-type(6) img{width:70%;margin:auto;display:block}
section:nth-of-type(5) td{padding:4px 9px}
section:nth-of-type(5) aside{padding:10px 16px;margin-top:8px}
section:nth-of-type(3) td{padding:6px 9px}
aside{background:#f6f3ee;padding:16px 22px;margin-top:20px}
footer{position:absolute;bottom:36px;color:#735461}
table{width:100%;border-collapse:collapse;font-size:15px}
th,td{padding:9px;text-align:left;border-bottom:1px solid #cebdc2}
th{background:#eee4df}
`
const runs=JSON.parse((await import('node:fs')).readFileSync('evidence/optimized.json')).results
const settlement=JSON.parse((await import('node:fs')).readFileSync('evidence/settlement-load.json'))
const pages=[
['System overview','Distributed Financial Ledger<br>and Settlement System',`
<p>How can an operator trust a balance when a payment request repeats, the broker stops or the settlement response disappears?</p>
<img src="../docs/screens/statement-1440.png">
<h2>One authoritative record</h2>
<p>PostgreSQL commits both sides of a transaction, the account projections and the payment state together. The React client reads the resulting statement. An independent worker processes simulated receipts and submits a signed command to the API.</p>
<aside><b>Verified on local synthetic data</b><br>55,972 measured reservations in nine runs. The independent accounting check found zero unbalanced journals or balance discrepancies after the workload.</aside>
<h2>Scope</h2><p>Java 21, Spring Boot, PostgreSQL, Kafka and Spring Batch. The demonstration runs locally with three currencies and a single development broker.</p>`],
['Architecture','A single posting authority',`
<p>The financial commit and external settlement have separate failure boundaries. The API can accept a reservation while Kafka is unavailable.</p>
<aside><b>Browser → REST → PostgreSQL</b><br>Session authentication, tenant membership and role checks precede the command. A unique request key protects retries. The database locks account rows in UUID order and checks funds before writing the journal.</aside>
<h2>In the same database transaction</h2>
<table><tr><th>Record</th><th>Purpose</th></tr>
<tr><td>Journal and projections</td><td>Append one debit and one credit, then expose the resulting balances.</td></tr>
<tr><td>Payment and audit</td><td>Persist the transition, actor, reason and correlation ID.</td></tr>
<tr><td>Outbox and request result</td><td>Retain the event and original response for later delivery.</td></tr></table>
<h2>Outside the transaction</h2>
<aside><b>Relay → Kafka → worker → signed receipt → API</b><br>Publish aggregate heads in order. Record processed event identities in the inbox. Retry delivery with the same receipt identity. Only the API can issue the posting command.</aside>
<h2>Authority and credentials</h2>
<p>A separate process runs Flyway and exits. The ordinary API uses ledger_app. The settlement worker can write its inbox, simulated receipts and quarantine records. The database function runs as a restricted role with no login.</p>
<h2>Why a modular monolith?</h2><p>The account, payment, audit and outbox writes share one database transaction. That makes the financial invariant local and testable. Asynchronous processing has a separate lifecycle and a bounded pool.</p>`],
['Accounting','Follow a payment through the journal',`
<p>A synthetic payment of 123.45 USD travels through a hold and clearing. Every posting carries 12,345 integer minor units on each side.</p>
<table><tr><th>Action</th><th>Debit</th><th>Credit</th></tr>
<tr><td>Reserve</td><td>Operating cash</td><td>USD reserved</td></tr>
<tr><td>Capture</td><td>USD reserved</td><td>USD clearing</td></tr>
<tr><td>Settle</td><td>USD clearing</td><td>Supplier payments</td></tr>
<tr><td>Reverse</td><td>Supplier payments</td><td>Operating cash</td></tr></table>
<h2>Evidence in the application</h2>
<img src="../docs/screens/settlement.png">
<h2>Concurrency</h2><p>Ten one-cent debits succeeded from 64 attempts against ten cents at each of 1, 8 and 32 clients. The sorted-lock strategy rejected all excess requests. The serializable comparison exhausted six retry budgets at eight clients.</p>
<aside>Reconstruction sums signed journal legs independently of the posting function. The seeded study checked 10,000 reservations across 100 accounts against an in-memory model.</aside>`],
['Recovery','Interrupt processing at the boundary',`
<p>Two trials per boundary use isolated services and a local marker. The JVM halts with exit code 86. The harness checks the durable state before restarting the affected process.</p>
<table><tr><th>Interruption</th><th>Recovery evidence</th></tr>
<tr><td>Before database commit</td><td>The reservation and request record roll back. Retrying creates one new payment.</td></tr>
<tr><td>After commit</td><td>The saved result survives a lost client response.</td></tr>
<tr><td>After broker acknowledgement</td><td>The unpublished outbox row is eligible for another send.</td></tr>
<tr><td>After inbox insertion</td><td>The durable version exists before the offset advances.</td></tr>
<tr><td>After partner persistence</td><td>The worker finds the original simulated receipt.</td></tr>
<tr><td>After receipt submission</td><td>The committed settlement survives. Retry exhaustion can require controlled replay.</td></tr>
<tr><td>During recovery</td><td>Interrupted replay rolls back. The controller requeues the original event.</td></tr></table>
<h2>Recovery is a measurable outcome</h2>
<p>For each payment, the harness checks three posting actions, five outbox and inbox versions, one receipt identity and exact account deltas. It runs the independent oracle after recovery.</p>
<aside><b>Operational limit</b><br>The first receipt-submission interruption exhausted the retry budget. Versions four and five required ordered replay. The settlement already existed, and replay preserved its original receipt and journal.</aside>
<h2>Delivery semantics</h2><p>Kafka can repeat messages. The ledger and worker deduplicate financial effects at their own transaction boundaries. There is no global transaction across the broker and the database.</p>`],
['Performance','Separate reservations from settlement',`
<p>Three 60-second reservation runs per client count followed a 30-second warmup. The original and optimized studies used identical request boundaries.</p>
<table><tr><th>Clients</th><th>Requests/s</th><th>p95 ms</th><th>Unpublished at end</th></tr>
${runs.map(r=>'<tr><td>'+r.clients+'</td><td>'+r.perSecond.toFixed(1)+'</td><td>'+r.p95+'</td><td>'+r.health.queued+'</td></tr>').join('')}</table>
<p>The baseline ended with 135,396 unpublished events. The optimized study ended with nine and drained to zero. Warmup requests failed under connection pressure. The measured intervals had zero request errors.</p>
<h2>Settlement workload</h2>
<table><tr><th>Offered/s</th><th>Settled</th><th>Completed/s</th><th>p95 ms</th><th>Client skips</th></tr>
${settlement.map(({summary:r})=>'<tr><td>'+r.rate+'</td><td>'+r.settled+'</td><td>'+r.completedPerSecond.toFixed(2)+'</td><td>'+r.endToEnd[1].toFixed(0)+'</td><td>'+r.errors+'</td></tr>').join('')}</table>
<p>At 15 per second, a latency spike filled the client’s 32 in-flight slots. At 30 per second, every offered payment settled. A single minute per level gives an observed operating range with limited evidence about long-term capacity.</p>
<aside>After the last settlement run, the oracle checked 73,804 journals and 33 accounts. No imbalance or projection drift was found.</aside>`],
['Operations','Investigate a one-cent discrepancy',`
<p>The statement shows the posted balance. A payment opens its chronological history. The batch compares the journal capture with the simulated partner receipt.</p>
<img src="../docs/screens/exceptions.png">
<h2>Why the mismatch stays pending</h2>
<p>A captured 12.50 USD payment and a 12.51 USD receipt disagree. The destination receives no settlement credit. The batch freezes both observations and links the discrepancy to the payment for review.</p>
<h2>Restartable comparison</h2>
<p>Spring Batch commits five items per chunk. An injected failure at item six preserved the first five exceptions. A new execution of the same job instance completed the snapshot without changing the journal.</p>
<aside><b>Interface verification</b><br>Nine views across six widths. Keyboard navigation, dialog focus restoration and selected axe checks passed. Local tables scroll independently on narrow screens.</aside>
<h2>Engineering trade-offs</h2><p>A single broker and shared synthetic demo password keep the fixture reproducible. A production deployment would require separate identities, protected transport and a tested availability plan.</p>`]]
const summary=pages.map(([label,title,body],i)=>'<section><header>FINANCIAL LEDGER &nbsp; / &nbsp; '+label.toUpperCase()+'</header><h1>'+title+'</h1>'+body+'<footer>0'+(i+1)+' &nbsp; / &nbsp; 06 &nbsp; · &nbsp; Distributed Financial Ledger and Settlement System</footer></section>').join('')
writeFileSync('target/briefing.html','<!doctype html><meta charset="utf-8"><style>'+css+'</style>'+summary)
await page.goto(pathToFileURL(resolve('target/briefing.html')).href)
const bounds=await page.evaluate(()=>[...document.querySelectorAll('section')].map(s=>s.querySelector('footer').getBoundingClientRect().top-s.querySelector('footer').previousElementSibling.getBoundingClientRect().bottom))
console.log('Footer clearance in pixels',bounds)
if(bounds.some(n=>n<12))throw Error('Page overflow')
await page.pdf({path:'docs/briefing.pdf',printBackground:true,preferCSSPageSize:true})
await browser.close()
