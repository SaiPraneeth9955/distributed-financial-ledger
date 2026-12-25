# Financial operations interface

## Workflow rationale

The account statement shows the spendable balance and the entries that explain it. The payment timeline records decisions in chronological order. The journal keeps both sides of a posting together under one reference. A controller can distinguish a reserved amount from funds awaiting settlement and follow the original entry through a reversal.

A treasury operator needs the spendable balance before reserving funds. The ledger separates posted customer balances from holds and clearing. The statement gives each posting a reference and its running balance. [Modern Treasury balances](https://docs.moderntreasury.com/ledgers/docs/ledger-accounts-overview)

A reconciliation analyst needs a batch identifier, date, merchant reference and separate debit and credit values. The batch detail compares the frozen capture with observed receipts, with a link to the payment. [Adyen settlement details](https://docs.adyen.com/reporting/settlement-reconciliation/transaction-level/settlement-details-report)

A controller needs to see amount and currency discrepancies before acting. The exception list retains the original captured amount and evidence. Auditors follow the same identifier to the actor and correlation record. [Oracle Cash Management](https://docs.oracle.com/cd/B40089_10/current/acrobat/120ceug.pdf#page=38)

## Operational views

[Account statement](screens/statement-1440.png) · [Mobile](screens/statement-390.png) · [Payment form](screens/payment-form.png) · [Reservation](screens/reservation.png) · [Settlement](screens/settlement.png) · [Reversal](screens/reversal.png) · [Journal](screens/journal.png) · [Exceptions](screens/exceptions.png) · [Audit](screens/audit.png) · [Operations](screens/operations.png) · [Interrupted](screens/interrupted.png) · [Recovered](screens/recovery.png)

The workspace selector leaves the full document width available for financial records. Separate debit and credit columns align with the resulting balance. The payment detail brings the transaction history, posted journal and simulated partner receipts together. The reconciliation view pairs each frozen capture with its observed amount. The Operations view distinguishes unpublished events from published events waiting for an inbox record.

## Browser verification

The first mobile statement required scrolling to see amounts. The final statement displays a labeled debit, credit and balance in each row. Payment status now comes from the latest loaded record. An earlier settlement view showed a stale Pending notice beside a Settled heading. The browser run also found a workspace transition that rendered payment rows as journal records. The view now keys its data by request path.

Chrome 159 on Windows with reduced motion covered 18 states. At 360, 390, 768, 1024, 1440 and 1920 px, page overflow was zero. The tested axe WCAG A and AA rules returned no violations. Selenium used separate controller and auditor sessions. Manual screen-reader verification remains outstanding. The automated checks cover selected accessibility rules.

The initial browser run used a production bundle of 209.77 kB of JavaScript and 66.06 kB compressed. The sign-in page's Lighthouse mobile lab run scored 100 performance, 100 accessibility and 100 best practices, with 770 ms LCP and zero CLS. This test covered the sign-in route. The authenticated browser journey used a separate layout-shift observer. Fixed table widths reduced the observed maximum shift window from 0.182 to 0.034. The recorded event timings were too sparse to establish INP. Browser memory samples include axe and test overhead.

[Browser measurements](../evidence/browser.json) · [Lighthouse report](../evidence/lighthouse.json) · [Selenium](../evidence/selenium.txt)
## Authenticated measurements

[360](screens/contact-360.png) · [390](screens/contact-390.png) · [768](screens/contact-768.png) · [1024](screens/contact-1024.png) · [1440](screens/contact-1440.png) · [1920](screens/contact-1920.png)

The authenticated run covered nine views at six widths. The browser inspected its accessibility tree, ran axe on each view and measured page overflow and visible controls at all widths. The original invalid transfer path disabled the triggering button, so Escape lost focus. The dialog now restores focus after the error clears. Enter, Tab, Escape and focus return passed. The test operated with reduced motion enabled. Dense payment, audit and journal tables use localized horizontal scrolling.

The [authenticated report](../evidence/authenticated.json) includes request timing and AX role counts. The [Chrome trace](../evidence/trace.json) retains task, script, layout and paint timings. An authenticated reload had 76 ms LCP and the journey recorded a 0.00525 maximum CLS window. Navigation measured 116–223 ms from selection through loading resolution. The journal rendered 80 rows. The final heap sample was 37.7 MB with instrumentation. The separate [React profiling build](../evidence/react-profile.json) recorded 35 commits, 0.9 ms median and 15.8 ms maximum render duration. Eight event durations are insufficient for INP. These are local observations, including warm caches and the overhead of browser automation.


