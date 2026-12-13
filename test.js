import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {Duplex} from 'node:stream'
import {database} from './db.js'
import {client} from './fixture.js'
import {makeServer} from './server.js'

const postgresUrl = process.env.SLB_TEST_DATABASE_URL
const engine = postgresUrl ? 'PostgreSQL' : 'SQLite'
let openDatabase, cleanup, db, call

test.before(async () => {
  if (postgresUrl) {
    const {Client} = await import('pg')
    const schema = 'slb_test_' + randomUUID().replaceAll('-', '')
    const url = new URL(postgresUrl)
    const options = url.searchParams.get('options') ?? ''
    url.searchParams.set('options', (options + ' -c search_path=' + schema).trim())

    const control = new Client({connectionString:postgresUrl, connectionTimeoutMillis:5000})
    cleanup = () => control.end()
    await control.connect()
    await control.query('CREATE SCHEMA ' + schema)
    cleanup = async () => {
      try {
        await control.query('DROP SCHEMA ' + schema + ' CASCADE')
      } finally {
        await control.end()
      }
    }
    openDatabase = () => database(url.toString())
  } else {
    const dir = mkdtempSync(join(tmpdir(), 'slb-test-'))
    cleanup = () => rmSync(dir, {recursive:true})
    openDatabase = () => database(null, join(dir, 'test.db'))
  }
  db = await openDatabase()
  call = client(db)
})

test.after(async () => {
  try {
    await db?.close()
  } finally {
    await cleanup?.()
  }
})

const user={email:'a@example.com',password:'twelve-or-more'}
const path='/collections/produk/records'
const post=(p,d,t)=>call(p,'POST',d,t)
const get=(p,t)=>call(p,'GET',undefined,t)
let a,b,id
test('signup, duplicate, bad credentials and login',async()=>{
  assert.equal((await get(path)).status,401)
  assert.equal((await post('/auth/signup',user)).status,200)
  assert.equal((await post('/auth/signup',user)).status,409)
  assert.equal((await post('/auth/login',{...user,password:'different-password'})).status,401)
  a=(await post('/auth/login',user)).body.token
  b=(await post('/auth/signup',{...user,email:'b@example.com'})).body.token
  assert.ok(a&&b&&a!==b)
})
test('collection validation, size and JSON object checks',async()=>{
  for(const token of [a,b]){
    assert.equal((await post('/collections',{name:'bad/name'},token)).status,400)
    assert.equal((await post('/collections',{name:'produk'},token)).status,201)
    assert.equal((await post('/collections',{name:'produk'},token)).status,409)
  }
  assert.equal((await post(path,[],a)).status,400)
  assert.equal((await post(path,{x:'x'.repeat(65536)},a)).status,413)
})
test('create, read and update',async()=>{
  const data={price:15,name:"Kopi O'Brien"}
  id=path+'/'+(await post(path,data,a)).body.id
  assert.deepEqual((await get(id,a)).body.data,data)
  assert.equal((await call(id,'PUT',{stock:12},a)).status,200)
  assert.equal((await get(id,a)).body.data.stock,12)
})
test('isolation with identical collection names',async()=>{
  assert.equal((await get(path,b)).body.items.length,0)
  for(const method of ['GET','PUT','DELETE'])
    assert.equal((await call(id,method,method==='PUT'?{stock:1}:undefined,b)).status,404)
  assert.equal((await get(id,a)).body.data.stock,12)
})
test('restart, delete and pagination',async()=>{
  const previous = db
  db = undefined
  await previous.close()
  db = await openDatabase()
  call=client(db)
  assert.equal((await get(id,a)).body.data.stock,12)
  assert.equal((await call(id,'DELETE',undefined,a)).status,200)
  assert.equal((await get(id,a)).status,404)
  for(let i=0;i<51;i++)await post(path,{i},a)
  assert.equal((await get(path,a)).body.more,true)
  assert.equal((await get(path+'?offset=50',a)).body.items.length,1)
})
test('logout and session expiry',async()=>{
  await post('/auth/logout',{},a)
  assert.equal((await get(path,a)).status,401)
  await db.query('UPDATE slb_sessions SET expires=0')
  assert.equal((await get(path,b)).status,401)
})
test(`HTTP parser, Studio, health, origin checks and login using ${engine}`,async()=>{
  const server=makeServer(db)
  async function http(path,body='',origin='http://localhost:8080'){
    let output=''
    const socket=new Duplex({read(){},write(chunk,enc,done){output+=chunk.toString();done()}})
    server.emit('connection',socket)
    const finished=once(socket,'finish')
    socket.push([ (body?'POST':'GET')+' '+path+' HTTP/1.1','Host: localhost:8080','Origin: '+origin,'Connection: close','Content-Type: application/json','Content-Length: '+Buffer.byteLength(body),'',body].join('\r\n'))
    await finished
    socket.destroy()
    return output
  }
  assert.match(await http('/'),/Superlightbase Studio/)
  assert.match(await http('/app.js'),/text\/javascript/)
  assert.match(await http('/health'),new RegExp(engine))
  assert.match(await http('/health','','http://other.local'),/403 Forbidden/)
  assert.match(await http('/auth/login',JSON.stringify(user)),/"token"/)
})
