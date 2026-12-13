import {database} from './db.js'
import {client} from './fixture.js'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
const dir=mkdtempSync(join(tmpdir(),'slb-bench-'))
const db=await database(null,join(dir,'bench.db'))
try{
  const call=client(db)
  const {body:{token}}=await call('/auth/signup','POST',{email:'bench@example.com',password:'local-benchmark'})
  await call('/collections','POST',{name:'produk'},token)
  const path='/collections/produk/records'
  const times={POST:[],GET:[],PUT:[],DELETE:[]}
  for(let i=0;i<1050;i++){
    let target=path
    for(const method of Object.keys(times)){
      const data=['POST','PUT'].includes(method)?{nama:'Kopi',stok:i}:undefined
      const start=performance.now()
      const result=await call(target,method,data,token)
      if(result.status>=300)throw Error(method+' '+result.status)
      if(i>=50)times[method].push(performance.now()-start)
      if(method==='POST')target=path+'/'+result.body.id
    }
  }
  console.log(process.platform,process.arch,process.version,'SQLite WAL • in-process • ms • 1000 per method')
  for(const [name,samples] of Object.entries(times)){
    samples.sort((a,b)=>a-b)
    console.log(name,...[50,95,99].map(n=>'p'+n+'='+samples[n*10-1].toFixed(3)))
  }
  console.log('Peak RSS MiB',(process.resourceUsage().maxRSS/1024).toFixed(1))
}finally{await db.close();rmSync(dir,{recursive:true})}
