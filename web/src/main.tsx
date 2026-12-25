import {useEffect,useState,useRef,FormEvent,ReactNode} from 'react'
import {createRoot} from 'react-dom/client'
import {api,call,Account,Detail,Session,Row,cash,utc,short,label,Failure} from './client'
import './style.css'

const workspaces=['Statement','Payments','Journal','Reconciliation','Audit','Operations']
const stages=['INITIATED','RESERVED','CAPTURED','PENDING','SETTLED']
const message=(e:unknown)=>e instanceof Failure?e.message:'Connection interrupted. Retry when the service is available.'
function Table({columns,children}:{columns:string[];children:ReactNode}) {
  return <div className={'scroll cols'+columns.length} tabIndex={0} role="region" aria-label={columns.join(', ')}>
    <table><thead><tr>{columns.map(c=><th key={c} className={["Debit","Credit","Balance after","Amount"].includes(c)?"amount":""} scope="col">{c}</th>)}</tr></thead><tbody>{children}</tbody></table>
  </div>
}
function Status({value}:{value:string|number}) {
  return <span className={'state '+value}>{label(value)}</span>
}
function Login({onLogin}:{onLogin:()=>void}) {
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form=new FormData(event.currentTarget)
    setBusy(true)
    try {
      await call('/login',new URLSearchParams({username:String(form.get('username')),password:String(form.get('password'))}))
      onLogin()
    } catch(e) {setError(message(e));setBusy(false)}
  }
  return <main className="login"><small>Distributed Financial Ledger</small><h1>Sign in</h1>
    <form onSubmit={submit}>
      <label>Username<input name="username" autoComplete="username" required/></label>
      <label>Password<input name="password" autoComplete="current-password" type="password" required/></label>
      <button disabled={busy} className="primary">{busy?'Signing in…':'Sign in'}</button>
    </form><p role="alert">{error}</p><p>Local simulation · Synthetic funds only</p></main>
}

function App() {
  const [user,setUser]=useState<Session|null>()
  const [accounts,setAccounts]=useState<Account[]>([])
  const [account,setAccount]=useState('')
  const [view,setView]=useState('Statement')
  const [detail,setDetail]=useState('')
  const [batch,setBatch]=useState('')
  const [pageData,setPageData]=useState<{path:string;rows:Row[]}>()
  const [payment,setPayment]=useState<Detail>()
  const [health,setHealth]=useState<Row>()
  const [cursor,setCursor]=useState<string[]>([])
  const [search,setSearch]=useState('')
  const [state,setState]=useState('')
  const [sort,setSort]=useState(false)
  const [form,setForm]=useState('')
  const [busy,setBusy]=useState(false)
  const [loading,setLoading]=useState(true)
  const [notice,setNotice]=useState('')
  const [error,setError]=useState('')
  const [revision,refresh]=useState(0)
  const [updated,setUpdated]=useState('')
  const dialog=useRef<HTMLDialogElement>(null)
  const returnFocus=useRef<HTMLElement|null>(null)
  const title=useRef<HTMLHeadingElement>(null)
  const retry=useRef<{payload:string;key:string}|null>(null)
  const selected=accounts.find(a=>a.id===account)
  const customer=accounts.filter(a=>a.kind==='CUSTOMER')
  const before=cursor.at(-1)||''
  const page=detail?'payments/'+detail:view==='Statement'?'accounts/'+account+'/statement':
    view==='Payments'?'payments':view==='Reconciliation'?(batch?'batches/'+batch+'/exceptions':'batches'):
    view==='Operations'?'health':view.toLowerCase()
  const query=new URLSearchParams()
  if(before&&!detail)query.set('before',before)
  if(view==='Payments'&&!detail){query.set('state',state);query.set('search',search)}
  const path=page+(query.size?'?'+query:'')
  const rows=pageData?.path===path?pageData.rows:[]
  const stale=error!==''||loading
  const reload=()=>refresh(v=>v+1)
  function fail(e:unknown) {
    if(e instanceof Failure&&e.status===401){setUser(null);setAccounts([]);setPayment(undefined);setPageData(undefined)}
    setError(message(e))
  }
  useEffect(()=>{
    if(user!==undefined)return
    const abort=new AbortController()
    call<Session>(api+'session',undefined,undefined,abort.signal).then(s=>{setUser(s.login?s:null);setError('')})
      .catch(e=>{if(!abort.signal.aborted)fail(e)})
    return ()=>abort.abort()
  },[user,revision])
  useEffect(()=>{
    if(!user)return
    const abort=new AbortController()
    const signal=abort.signal
    setLoading(true)
    setError('')
    const request=<T,>(url:string)=>call<T>(api+url,undefined,undefined,signal)
    async function fetchPage(){
      const list=await request<Account[]>('accounts')
      if(list.length===100) {
        for(let pageNo=1;pageNo<10;pageNo++) {
          const more=await request<Account[]>('accounts?page='+pageNo)
          list.push(...more)
          if(more.length<100) break
        }
      }
      setAccounts(list)
      if(!account&&list.length){setAccount(list.find(a=>a.name==='Operating cash')?.id||list[0].id);return}
      if(detail) {
        const data=await request<Detail>(path)
        setPayment(data)
        setNotice('')
      }
      else if(view==='Operations') {
        setHealth(await request<Row>('health'))
        setPageData({path,rows:user?.controller?await request<Row[]>('recovery'):[]})
      } else setPageData({path,rows:await request<Row[]>(path)})
      setUpdated(new Date().toLocaleTimeString('en-GB',{timeZone:'UTC'}))
      setLoading(false)
    }
    fetchPage().catch(e=>{if(!signal.aborted){fail(e);setLoading(false)}})
    return ()=>abort.abort()
  },[user,path,revision,view,detail,account])
  useEffect(()=>{
    if(!detail||payment?.payment.state!=='PENDING'||error||busy)return
    const timer=setTimeout(reload,4500)
    return ()=>clearTimeout(timer)
  },[detail,payment,error,busy])
  useEffect(()=>{if(form)dialog.current?.showModal()},[form])
  function navigate(next:string) {
    setView(next);setBatch('');setDetail('');setPayment(undefined);setCursor([]);setPageData(undefined)
    setNotice('');setLoading(true);setSearch('');setState('');setSort(false)
    title.current?.focus()
    reload()
  }
  function inspect(id:string) {
    setDetail(id);setPayment(undefined);setNotice('');setLoading(true);title.current?.focus()
  }
  function open(name:string){
    returnFocus.current=document.activeElement as HTMLElement
    setError('')
    setForm(name)
  }
  async function send(url:string,body:object) {
    setBusy(true);setError('');setNotice('')
    const payload=url+JSON.stringify(body)
    if(retry.current?.payload!==payload)retry.current={payload,key:crypto.randomUUID()}
    try {
      const result=await call<{id:string;state:string;status:string}>(api+url,body,retry.current.key)
      retry.current=null
      dialog.current?.close()
      if(url==='payments') inspect(result.id)
      if(url==='accounts'){setAccount(result.id);navigate('Statement')}
      if(url==='batches')setBatch(result.id)
      setNotice(result?label(result.state||result.status)+' · '+short(result.id):'Delivery queued')
      reload()
    } catch(e){fail(e)} finally {setBusy(false)}
  }
  function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields=new FormData(event.currentTarget)
    const get=(name:string)=>String(fields.get(name))
    if(form==='Reverse payment'){void send('payments/'+detail+'/reverse',{reason:get('reason')});return}
    const [whole,minor='']=get('amount').split('.')
    const amount=Number(BigInt(whole)*100n+BigInt(minor.padEnd(2,'0')))
    if(amount>1e12){setError('Maximum amount is 10,000,000,000.00');return}
    if(form==='Open account')void send('accounts',{name:get('name'),currency:get('currency'),amount})
    else void send('payments',{source:get('source'),destination:get('destination'),amount,scenario:get('scenario')})
  }
  if(user===null)return <Login onLogin={()=>setUser(undefined)}/>
  if(!user)return <main><p role="status">{error||'Checking session…'}</p>{error&&<button onClick={reload}>Retry</button>}</main>
  const p=payment?.payment
  const active=detail?'Payment detail':batch?'Batch exceptions':view
  const report=rows.length>0?rows[rows.length-1]:null
  const journal=detail?payment?.journal||[]:['Statement','Journal'].includes(view)?rows:[]
  const back=()=>{setDetail('');setPayment(undefined);setNotice('');setLoading(true);reload()}
  const pageSize=view==='Journal'?80:40
  const showPaging=!detail&&!batch&&!['Reconciliation','Operations'].includes(view)
  const ordered=sort?[...rows].reverse():rows
  const listing=(id:string|number)=><button className="link" title={String(id)} onClick={()=>inspect(String(id))}>{short(id)}</button>
  const statement=!detail&&view==='Statement'
  const postingTable=<div className={statement?'statement':''}><Table columns={['Journal','Posted · UTC','Action','Account','Debit','Credit','Balance after']}>
    {journal.map(r=><tr key={r.id+String(r.side)}>
      <th scope="row">{r.payment&&!detail?<button className="link" onClick={()=>inspect(String(r.payment))}>#{r.id}</button>:'#'+r.id}</th>
      <td>{utc(r.occurred)}</td><td>{label(r.action)}</td><td>{r.name}</td>
      <td className="number" data-label="Debit">{r.side==='D'?cash(r.amount,r.currency):'—'}</td>
      <td className="number" data-label="Credit">{r.side==='C'?cash(r.amount,r.currency):'—'}</td>
      <td className="number" data-label="Balance">{cash(r.balance_after,r.currency)}</td>
    </tr>)}</Table></div>
  return <>
    <header><div><strong>Financial ledger</strong><span>{user.login}</span></div>
      <nav aria-label="Workspace"><select aria-label="Workspace" value={view} onChange={e=>navigate(e.target.value)}>
        {workspaces.filter(w=>w!=='Audit'||user.controller||!user.write).map(w=><option key={w}>{w}</option>)}
      </select><button onClick={()=>call('/logout',{}).then(()=>location.reload()).catch(fail)}>Sign out</button></nav>
    </header>
    <main>
      <div className="toolbar">
        <div><small>{active} · {updated?updated+' UTC':'Local simulation'}</small>
          <h1 ref={title} tabIndex={-1}>{detail&&p?p.sender+' → '+p.recipient:batch?'Batch '+short(batch):view==='Statement'?selected?.name||'Statement':view}</h1>
        </div>
        {detail&&<button onClick={back}>Back to {view.toLowerCase()}</button>}
        {!detail&&batch&&<button onClick={()=>navigate('Reconciliation')}>Back to batches</button>}
        {!detail&&!batch&&view==='Statement'&&<div className="balance"><small>{selected?.kind==='CUSTOMER'?'Available balance':'Ledger balance'}</small>
          <strong>{selected&&cash(selected.balance,selected.currency)}</strong></div>}
        {p&&detail&&<div className="balance"><Status value={p.state}/><strong>{cash(p.amount,p.currency)}</strong></div>}
      </div>
      <div className="actions">
        {!detail&&view==='Statement'&&<select aria-label="Account" value={account} onChange={e=>{setAccount(e.target.value);setCursor([]);setPageData(undefined);setLoading(true)}}>
          {accounts.map(a=><option key={a.id} value={a.id}>{a.name} · {a.currency}</option>)}</select>}
        {!detail&&view==='Payments'&&<>
          <input type="search" aria-label="Search payments" placeholder="Account or payment ID" value={search} maxLength={80}
            onChange={e=>{setSearch(e.target.value);setCursor([])}}/>
          <select aria-label="Payment status" value={state} onChange={e=>{setState(e.target.value);setCursor([])}}>
            <option value="">All states</option>{[...stages,'FAILED','REVERSED'].map(s=><option key={s} value={s}>{label(s)}</option>)}</select>
          <button onClick={()=>setSort(!sort)}>{sort?'Newest on page':'Oldest on page'}</button></>}
        {!detail&&['Statement','Payments'].includes(view)&&user.write&&<button className="primary" disabled={busy||stale} onClick={()=>open('New payment')}>New payment</button>}
        {!detail&&view==='Statement'&&user.controller&&<button onClick={()=>open('Open account')}>Open account</button>}
        {!detail&&!batch&&view==='Reconciliation'&&user.controller&&<button className="primary" disabled={busy||stale} onClick={()=>send('batches',{})}>Reconcile captures</button>}
        {batch&&!detail&&<a href={api+'batches/'+batch+'/export'} download="exceptions.csv">Export CSV</a>}
        {detail&&p?.state==='RESERVED'&&user.write&&<button className="primary" disabled={busy||stale} onClick={()=>send('payments/'+detail+'/capture',{})}>Capture funds</button>}
        {detail&&p?.state==='SETTLED'&&user.controller&&<button disabled={busy||stale} onClick={()=>open('Reverse payment')}>Reverse payment</button>}
        <button onClick={reload} disabled={busy}>Refresh</button>
      </div>
      <div role="status">{busy?'Awaiting confirmation…':loading?'Loading records…':notice}</div>
      {error&&!form&&<p role="alert">{error} {updated&&'Last confirmed data may be stale.'}</p>}
      {detail&&payment&&p&&<>
        <p className="reference">Payment {detail} · Simulation {label(p.scenario)}</p>
        <ol className="history">{payment.history.map(r=><li key={r.id}><time>{utc(r.occurred)}</time><b>{label(r.action)}</b><span>{r.reason}</span></li>)}</ol>
        <h2>Posted journal</h2>{postingTable}
        <h2>Simulated partner receipts</h2>
        {payment.receipts.length?<Table columns={['Received · UTC','Receipt','Status','Amount']}>
          {payment.receipts.map(r=><tr key={r.receipt}><td>{utc(r.received)}</td><td>{r.receipt}</td><td>{label(r.status)}</td><td>{cash(r.amount,r.currency)}</td></tr>)}
        </Table>:<p>Awaiting a partner receipt.</p>}
      </>}
      {!detail&&['Statement','Journal'].includes(view)&&postingTable}
      {!detail&&view==='Payments'&&<Table columns={['Payment','Created · UTC','Source','Destination','Amount','State']}>
        {ordered.map(r=><tr key={r.id}><th scope="row">{listing(r.id)}</th><td>{utc(r.created)}</td><td>{r.sender}</td><td>{r.recipient}</td>
          <td className="number">{cash(r.amount,r.currency)}</td><td><Status value={r.state}/></td></tr>)}</Table>}
      {!detail&&view==='Audit'&&<Table columns={['Recorded · UTC','Actor','Action','Reason','Subject','Correlation']}>
        {rows.map(r=><tr key={r.id}><td>{utc(r.occurred)}</td><td>{r.actor}</td><td>{label(r.action)}</td><td>{r.reason}</td><td>{r.subject}</td><td>{r.correlation}</td></tr>)}</Table>}
      {!detail&&view==='Reconciliation'&&!batch&&<Table columns={['Batch','Cutoff · UTC','Captures','Exceptions','Status']}>
        {rows.map(r=><tr key={r.id}><th scope="row"><button className="link" onClick={()=>setBatch(String(r.id))}>{short(r.id)}</button></th>
          <td>{utc(r.cutoff)}</td><td>{r.items}</td><td>{r.issues}</td><td><Status value={r.status}/>
            {r.status==='FAILED'&&user.controller&&<button onClick={()=>send('batches/'+r.id+'/restart',{})}>Restart</button>}</td></tr>)}</Table>}
      {!detail&&view==='Reconciliation'&&batch&&<Table columns={['Payment','Exception','Capture','Simulated receipt']}>
        {rows.map(r=><tr key={r.payment+String(r.classification)}><th scope="row">{listing(r.payment)}</th><td>{label(r.classification)}</td>
          <td>{cash(r.expected,r.currency)}</td><td>{JSON.parse(String(r.observed)).map((o:Row)=>label(o.status)+' '+cash(o.amount,o.currency)).join(', ')||'Missing'}</td></tr>)}</Table>}
      {!detail&&view==='Operations'&&health&&<>
        <h2>Delivery diagnostics</h2><dl>{Object.entries(health).map(([key,val])=><div key={key}><dt>{label(key)}</dt><dd>{val}</dd></div>)}</dl>
        {user.controller&&<><h2>Failed deliveries</h2>{rows.length===0?<p>No failed deliveries.</p>:rows.map(r=><p key={r.id}>{short(r.aggregate)} · Version {r.version} <button onClick={()=>send('recovery/'+r.id,{})}>Replay</button></p>)}</>}
      </>}
      {!detail&&!loading&&!error&&!rows.length&&view!=='Operations'&&<p>{batch?'No exceptions in this snapshot.':'No matching records.'}</p>}
      {showPaging&&<footer>{cursor.length>0&&<button onClick={()=>setCursor(cursor.slice(0,-1))}>Previous</button>}
        {report&&rows.length===pageSize&&<button onClick={()=>setCursor([...cursor,String(report.cursor||report.id)])}>Older records</button>}</footer>}
    </main>
    <dialog ref={dialog} onClose={()=>{
      setForm('')
      setError('')
      requestAnimationFrame(()=>{
        const opener=returnFocus.current
        if(opener?.isConnected&&!opener.matches(':disabled'))opener.focus()
        else title.current?.focus()
      })
    }} aria-labelledby="dialog-title">
      <h2 id="dialog-title">{form}</h2>
      <form onSubmit={submit} key={form}>
        {form==='Reverse payment'?<><p>Return {p&&cash(p.amount,p.currency)} to {p?.sender} through a compensating entry.</p>
          <label>Reason<input name="reason" maxLength={200} required/></label></>:<>
          {form==='Open account'?<><label>Account name<input name="name" maxLength={80} required/></label>
            <label>Currency<select name="currency"><option>USD</option><option>EUR</option><option>INR</option></select></label></>:<>
            <label>Source<select name="source" required defaultValue={selected?.kind==='CUSTOMER'?account:''}>
              <option value="">Select source</option>{customer.map(a=><option key={a.id} value={a.id}>{a.name} · {a.currency}</option>)}</select></label>
            <label>Destination<select name="destination" required><option value="">Select destination</option>
              {customer.map(a=><option key={a.id} value={a.id}>{a.name} · {a.currency}</option>)}</select></label>
            <label>Settlement simulation<select name="scenario">{['SUCCESS','DUPLICATE','MISSING','MISMATCH','OUT_OF_ORDER','LOST','TIMEOUT','TEMPORARY','REFUSED'].map(s=><option key={s} value={s}>{label(s)}</option>)}</select></label></>}
          <label>{form==='Open account'?'Opening balance':'Amount'}<input name="amount" required inputMode="decimal" pattern="[0-9]{1,11}([.][0-9]{1,2})?" placeholder="0.00"/></label></>}
        <p role="alert">{error}</p><div className="actions"><button type="button" onClick={()=>dialog.current?.close()} disabled={busy}>Cancel</button>
          <button className="primary" disabled={busy}>{busy?'Submitting…':form==='New payment'?'Reserve funds':form}</button></div>
      </form>
    </dialog>
  </>
}
createRoot(document.getElementById('root')!).render(<App/>)
