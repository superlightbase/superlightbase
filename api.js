import {createHash, randomBytes, randomUUID, scrypt, timingSafeEqual} from 'node:crypto'
import {promisify} from 'node:util'
const derive=promisify(scrypt)
const digest=t=>createHash('sha256').update(t).digest('hex')
const key=()=>randomBytes(32).toString('hex')
const json=(value,status=200)=>Response.json(value,{status})
const error=(msg,status=400)=>json({error:msg},status)
const missing=()=>error('Tidak ditemukan',404)
const record=r=>({id:r.id,created:r.created,data:JSON.parse(r.body)})
export const limit=65536

export function createApi({query:q,engine}) {
  return async function api(req){
    const {pathname:path,searchParams:params}=new URL(req.url)
    const verb=req.method
    if(path==='/health' && verb==='GET'){
      await q('SELECT 1')
      return json({engine,version:'0.0.1'})
    }
    let data
    if(['POST','PUT'].includes(verb)){
      if(req.headers.get('content-type')?.split(';')[0]!=='application/json') return error('Gunakan JSON',415)
      const raw=await req.text()
      if(Buffer.byteLength(raw)>limit) return error('Maksimal 64 KiB',413)
      try{data=JSON.parse(raw)}catch{return error('JSON tidak valid')}
      if(!data || typeof data!=='object'||Array.isArray(data)) return error('Masukkan objek JSON')
    }
    if(verb==='POST' && ['/auth/signup','/auth/login'].includes(path)){
      const email=typeof data.email==='string'?data.email.trim().toLowerCase():''
      const pass=data.password
      if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)||email.length>254||typeof pass!=='string'||pass.length<12||pass.length>256)
        return error('Cek email dan gunakan kata sandi 12–256 karakter')
      let id
      if(path.endsWith('signup')){
        const salt=key()
        const hash=salt+':'+(await derive(pass,salt,64)).toString('hex')
        const [user]=await q('INSERT INTO slb_users VALUES($1,$2,$3) ON CONFLICT(email) DO NOTHING RETURNING id',randomUUID(),email,hash)
        if(!user) return error('Email sudah terdaftar',409)
        id=user.id
      }else{
        const [user]=await q('SELECT id,hash FROM slb_users WHERE email=$1',email)
        const [salt,hash]=user?user.hash.split(':'):[key(),'']
        const input=await derive(pass,salt,64)
        if(!user||!timingSafeEqual(input,Buffer.from(hash,'hex'))) return error('Login gagal',401)
        id=user.id
      }
      const token=key()
      await q('DELETE FROM slb_sessions WHERE expires<=$1',Date.now())
      await q('INSERT INTO slb_sessions VALUES($1,$2,$3)',digest(token),id,Date.now()+86400000)
      return json({token,email})
    }
    const token=req.headers.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1]
    const [user]=token?await q('SELECT owner FROM slb_sessions WHERE token=$1 AND expires>$2',digest(token),Date.now()):[]
    if(!user) return error('Silakan masuk kembali',401)
    const {owner}=user
    if(path==='/auth/logout'&&verb==='POST'){
      await q('DELETE FROM slb_sessions WHERE token=$1',digest(token))
      return json({ok:true})
    }
    if(path==='/collections'){
      if(verb==='GET') return json(await q('SELECT name FROM slb_collections WHERE owner=$1 ORDER BY name',owner))
      if(verb==='POST'){
        if(typeof data.name!=='string'||!/^([a-z][a-z0-9_]{0,47})$/.test(data.name)) return error('Gunakan huruf kecil, angka, dan garis bawah. Awali dengan huruf.')
        const [result]=await q('INSERT INTO slb_collections VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING name',owner,data.name)
        return result?json(result,201):error('Koleksi sudah ada',409)
      }
    }
    const match=path.match(/^\/collections\/([a-z][a-z0-9_]{0,47})\/records(?:\/([a-f0-9-]{36}))?$/)
    if(!match) return missing()
    const [,name,id]=match
    const scope=[owner,name]
    if(!(await q('SELECT 1 FROM slb_collections WHERE owner=$1 AND name=$2',...scope)).length) return missing()
    const where=' WHERE owner=$1 AND bucket=$2'
    if(!id && verb==='GET'){
      const offset=Number(params.get('offset')??0)
      if(!Number.isSafeInteger(offset)||offset<0) return error('Offset tidak valid')
      const rows=await q('SELECT * FROM slb_records'+where+' ORDER BY created DESC,id DESC LIMIT 51 OFFSET $3',...scope,offset)
      return json({items:rows.slice(0,50).map(record),more:rows.length>50})
    }
    if(!id && verb==='POST'){
      const [row]=await q('INSERT INTO slb_records VALUES($1,$2,$3,$4,$5) RETURNING *',randomUUID(),...scope,JSON.stringify(data),new Date().toISOString())
      return json(record(row),201)
    }
    if(!id) return missing()
    const target=where+' AND id=$3'
    let rows
    if(verb==='GET') rows=await q('SELECT * FROM slb_records'+target,...scope,id)
    else if(verb==='DELETE') rows=await q('DELETE FROM slb_records'+target+' RETURNING *',...scope,id)
    else if(verb==='PUT') rows=await q('UPDATE slb_records SET body=$1 WHERE owner=$2 AND bucket=$3 AND id=$4 RETURNING *',JSON.stringify(data),...scope,id)
    else return missing()
    return rows.length?json(record(rows[0])):missing()
  }
}
