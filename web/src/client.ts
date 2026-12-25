export type Account = {id:string; name:string; currency:string; balance:string; kind:string; status:string}
export type Session = {login:string; controller:boolean; write:boolean}
export type Row = Record<string,string|number>
export type Detail = {payment:Row; journal:Row[]; history:Row[]; receipts:Row[]}

export class Failure extends Error {
  constructor(public status:number, message:string) {super(message)}
}

export async function call<T>(url:string, body?:object, key?:string, signal?:AbortSignal):Promise<T> {
  const headers:Record<string,string>={}
  if (body!==undefined) {
    const csrf=await fetch('/csrf',{signal}).then(r=>r.json())
    headers['X-CSRF-TOKEN']=csrf.token
    headers['Content-Type']=body instanceof URLSearchParams?'application/x-www-form-urlencoded':'application/json'
    if(key) headers['Idempotency-Key']=key
  }
  const response=await fetch(url,{method:body===undefined?'GET':'POST',headers,signal,
    body:body instanceof URLSearchParams?body:JSON.stringify(body)})
  if(!response.ok) {
    const error=await response.json().catch(()=>null)
    const messages:Record<number,string>={400:'Check the input and try again.',401:'Sign in to continue.',
      403:'Your role or session does not permit this action.',404:'Record unavailable.',409:'The record has changed. Refresh before retrying.',
      422:'Check the amount and currency.',429:'Too many login attempts. Try again in a minute.',503:'Service unavailable. Retry with the same request.'}
    throw new Failure(response.status,error?.message||messages[response.status]||'Request failed.')
  }
  if(response.status===204||response.headers.get('content-length')==='0') return undefined as T
  const data=await response.text()
  return data?JSON.parse(data):undefined as T
}

export const api='/api/v1/'
export function cash(value:number|string,currency:string|number) {
  const units=BigInt(value)
  return (units/100n).toLocaleString('en-US')+'.'+String(units%100n).padStart(2,'0')+' '+currency
}
export const utc=(value:string|number)=>new Date(value).toISOString().slice(0,19).replace('T',' ')
export const short=(value:string|number)=>String(value).slice(0,8)
export const label=(value:string|number)=>String(value).toLowerCase().replaceAll('_',' ').replace(/^./,x=>x.toUpperCase())
