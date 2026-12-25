import {readFileSync,readdirSync,existsSync} from 'node:fs'
import {resolve,dirname} from 'node:path'
import assert from 'node:assert/strict'
const files=['README.md',...readdirSync('docs').filter(f=>f.endsWith('.md')).map(f=>'docs/'+f)]
let count=0
for(const file of files){
  const md=readFileSync(file,'utf8')
  const headings=md.split(/\r?\n/).filter(l=>l.startsWith('#')).map(l=>l.replace(/^#+ /,'').toLowerCase().replace(/[^a-z0-9 -]/g,'').replaceAll(' ','-'))
  for(const match of md.matchAll(/\]\(([^)]+)\)/g)){
    const target=match[1]
    if(/^https?:/.test(target))continue
    if(target.startsWith('#'))assert(headings.includes(target.slice(1)),file+' '+target)
    else assert(existsSync(resolve(dirname(file),target.split('#')[0])),file+' '+target)
    count++
  }
}
console.log(count,'local links in',files.length,'documents verified')
