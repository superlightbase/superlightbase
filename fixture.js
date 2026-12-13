import {createApi} from './api.js'
export function client(db){
  const api=createApi(db)
  return async (path,method='GET',data,token)=>{
    const headers={'content-type':'application/json'}
    if(token)headers.authorization='Bearer '+token
    const r=await api(new Request('http://localhost'+path,{headers,method,body:JSON.stringify(data)}))
    return {status:r.status,body:await r.json()}
  }
}
