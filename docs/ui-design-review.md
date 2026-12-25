# Interface review

## Workflow research

A treasury operator needs the spendable balance before reserving funds. The ledger separates posted customer balances from holds and clearing. The statement gives each posting a reference and its running balance. [Modern Treasury balances](https://docs.moderntreasury.com/ledgers/docs/ledger-accounts-overview)

A reconciliation analyst needs a batch identifier, date, merchant reference and separate debit and credit values. The batch detail compares the frozen capture with observed receipts, with a link to the payment. [Adyen settlement details](https://docs.adyen.com/reporting/settlement-reconciliation/transaction-level/settlement-details-report)

A controller needs to see amount and currency discrepancies before acting. The exception list retains the original captured amount and evidence. Auditors follow the same identifier to the actor and correlation record. [Oracle Cash Management](https://docs.oracle.com/cd/B40089_10/current/acrobat/120ceug.pdf#page=38)

## Portfolio duplication audit

Reviewed local screenshots and CSS for ten projects. The local copies supplied actual design evidence. Live deployments and remote revisions were unavailable for comparison.

| Project | Observed | Design constraint |
|---|---|---|
| AgentLedger | Dark horizontal workspace tabs, run list, active blue selection | Replace permanent navigation strip with a single workspace chooser |
| EvalForge | Cream release center, left rail, decision banner, metric tiles | Use a financial statement as the first screen |
| NexusGraph | Graph beside a persistent evidence panel | Expand evidence in the document flow |
| ContextMatch | Green header, navigation column, campaign summary | Avoid a hero and supporting tiles |
| CodeAtlas | Dark editor with file tree and inspector | Preserve full width for monetary columns |
| QueryPilot | Green rail, query editor, chart and result table | Show postings directly |
| Concord | Green sidebar and four summary cards | Use one account balance in context |
| Manifest | Blue rail, several separate reconciliation tables | Link journal evidence to a single comparison |
| Strata | Sidebar, telemetry totals, topology, event list | Separate operational diagnostics from accounting |
| Interlude | Dark olive, pale green controls and serif headline | Use serif only for financial figures and account title, with a light plum and paper palette |

AgentLedger condensed the run table on mobile. EvalForge and ContextMatch moved navigation above the main content. The new statement uses a compact selector and localized horizontal scroll with row labels. Avoid internal animations that reorder postings during investigation. The CSS and captures establish visual layout, with limited evidence for motion or keyboard behaviors.

## Design judgment

All screenshots in this study use illustrative values. Scores are internal design judgments on a 100-point scale. Columns follow the override weights in order.

| Direction | Professional 20 | Original 20 | Workflow 20 | Hierarchy 15 | Accessibility 10 | Interaction 10 | Responsive 5 | Total |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| A Statement | 19 | 18 | 20 | 14 | 9 | 9 | 5 | 94 |
| B Exception queue | 18 | 15 | 18 | 13 | 8 | 9 | 4 | 85 |
| C Payment timeline | 18 | 19 | 16 | 12 | 9 | 8 | 5 | 87 |

[A desktop](design/a-1440.png) · [A mobile](design/a-390.png) · [B desktop](design/b-1440.png) · [B mobile](design/b-390.png) · [C desktop](design/c-1440.png) · [C mobile](design/c-390.png)

A starts with the account, its available balance and a chronological statement. The account selector controls the statement, and the journal reference opens its debit and credit legs. This gives operators a direct path from balance to payment. The study's mobile balances need explicit labels. B prioritizes comparing evidence with a two-column queue. The persistent detail region resembles earlier inspectors and pushes evidence below the queue on mobile. C presents a single transfer's history in chronological order. Its timeline clarifies state changes but makes comparing payments expensive.

Selected A, with C's chronological history for individual payments. Use a native workspace selector, explicit column headings, a single document and a reversible detail route. The statement needs a stable amount column and a way back to the same account and cursor after inspection.
## Final browser review

[Account statement](screens/statement-1440.png) · [Mobile](screens/statement-390.png) · [Payment form](screens/payment-form.png) · [Reservation](screens/reservation.png) · [Settlement](screens/settlement.png) · [Reversal](screens/reversal.png) · [Journal](screens/journal.png) · [Exceptions](screens/exceptions.png) · [Audit](screens/audit.png) · [Operations](screens/operations.png) · [Interrupted](screens/interrupted.png) · [Recovered](screens/recovery.png)

The implemented view retains A's account header and single balance. C's chronological evidence appears below the payment summary. The actual application uses a full-width detail route and returns to the selected page. A single native selector replaces the persistent navigation of earlier projects. The exception table compares the two amounts directly. The receipt column keeps simulated responses visibly separate from posted values.

The first mobile statement required scrolling to see amounts. The final statement displays a labeled debit, credit and balance in each row. Payment status now comes from the latest loaded record. An earlier settlement view showed a stale Pending notice beside a Settled heading. The browser run also found a workspace transition that rendered payment rows as journal records. The view now keys its data by request path.

Chrome 159 on Windows with reduced motion covered 18 states. At 360, 390, 768, 1024, 1440 and 1920 px, page overflow was zero. The tested axe WCAG A and AA rules returned no violations. Selenium used separate controller and auditor sessions. The review does not establish full WCAG conformance or screen reader behavior.

The production bundle was 209.77 kB of JavaScript and 66.06 kB compressed. The sign-in page's Lighthouse mobile lab run scored 100 performance, 100 accessibility and 100 best practices, with 770 ms LCP and zero CLS. This test covered the sign-in route. The authenticated browser journey used a separate layout-shift observer. Fixed table widths reduced the observed maximum shift window from 0.182 to 0.034. The recorded event timings were too sparse to establish INP. Browser memory samples include axe and test overhead.

[Browser measurements](../evidence/browser.json) · [Lighthouse report](../evidence/lighthouse.json) · [Selenium](../evidence/selenium.txt)

