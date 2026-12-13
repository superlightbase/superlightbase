import {createServer} from 'node:http'
import {readFileSync} from 'node:fs'
import {createApi,limit} from './api.js'
export function makeServer(db,port=8080){
const api=createApi(db)
const assets=new Map(['index.html','app.js','style.css'].map((f,i)=>[i?'/'+f:'/',[readFileSync(new URL('./studio/'+f,import.meta.url)),['text/html','text/javascript','text/css'][i]]]))
return createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store')
  res.setHeader('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'")
  res.setHeader('X-Content-Type-Options','nosniff')
  try{
    const host=req.headers.host
    if(!['localhost:'+port,'127.0.0.1:'+port].includes(host)||(req.headers.origin && req.headers.origin!=='http://'+host)) return res.writeHead(403).end()
    if(assets.has(req.url)&&req.method==='GET'){
      const [bytes,type]=assets.get(req.url)
      return res.writeHead(200,{'Content-Type':type+'; charset=utf-8'}).end(bytes)
    }
    if(!['GET','POST','PUT','DELETE'].includes(req.method)||!req.url.startsWith('/')) return res.writeHead(405).end()
    let size=0
    const chunks=[]
    for await(const chunk of req){
      size+=chunk.length
      if(size>limit) return res.writeHead(413,{'Content-Type':'application/json'}).end('{"error":"Maksimal 64 KiB"}')
      chunks.push(chunk)
    }
    const result=await api(new Request('http://'+host+req.url,{method:req.method,headers:req.headers,body:size?Buffer.concat(chunks):undefined}))
    res.writeHead(result.status,{'Content-Type':'application/json'}).end(await result.text())
  }catch(e){console.error(e.code||e.name);res.writeHead(500).end('{"error":"Kesalahan server"}')}
})
}
