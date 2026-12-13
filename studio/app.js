const $=id=>document.getElementById(id)
let token='',current='',offset=0,editing='',revision=0
async function request(path,method='GET',data){
  const headers={'Content-Type':'application/json'}
  if(token) headers.Authorization='Bearer '+token
  const res=await fetch(path,{method,headers,body:JSON.stringify(data)})
  if(res.status===401&&token) location.reload()
  const result=await res.json()
  if(!res.ok) throw Error(result.error)
  return result
}
function action(fn){
  return async e=>{
    e.preventDefault()
    $('notice').textContent=$('invalid').textContent=''
    try{await fn(e)}catch(err){$($('modal').open?'invalid':'notice').textContent=err.message}
  }
}
function button(label,fn,active=false){
  const b=document.createElement('button')
  b.textContent=label
  b.className=active?'':'plain'
  b.onclick=action(fn)
  return b
}
const records=()=>'/collections/'+current+'/records'
async function show(name,page=0){
  const version=++revision
  const result=await request('/collections/'+name+'/records?offset='+page)
  if(version!==revision)return
  if(!result.items.length&&page>0)return show(name,page-50)
  current=name
  offset=page
  for(const b of $('names').children)b.className=b.textContent===name?'':'plain'
  $('title').textContent=name
  $('hint').textContent=result.items.length?'Data '+(page+1)+'–'+(page+result.items.length):'Koleksi kosong. Tambahkan objek JSON pertama.'
  $('prev').hidden=!offset
  $('next').hidden=!result.more
  $('create').hidden=false
  $('rows').replaceChildren()
  for(const item of result.items){
    const row=document.createElement('div')
    row.className='row'
    const code=document.createElement('code')
    code.textContent=JSON.stringify(item.data)
    code.title=item.id
    row.append(code,button('Edit',()=>edit(item)),button('Hapus',async()=>{
      if(!confirm('Hapus data '+item.id+'?'))return
      await request(records()+'/'+item.id,'DELETE')
      if(current===name)await show(name,page)
    }))
    $('rows').append(row)
  }
}
async function list(name){
  const names=await request('/collections')
  $('names').replaceChildren(...names.map(c=>button(c.name,()=>show(c.name))))
  if(names.length)await show(name||names[0].name)
}
$('login').onsubmit=action(async e=>{
  const user=await request('/auth/'+e.submitter.value,'POST',{email:$('email').value,password:$('password').value})
  token=user.token
  $('password').value=''
  $('account').textContent=user.email
  $('login').hidden=true
  $('workspace').hidden=false
  await list()
})
$('logout').onclick=action(async()=>{await request('/auth/logout','POST',{}); location.reload()})
$('add').onsubmit=action(async()=>{
  const {name}=await request('/collections','POST',{name:$('name').value.trim()})
  $('name').value=''
  await list(name)
})
function edit(item){
  editing=item?.id||''
  $('invalid').textContent=''
  $('heading').textContent=editing?'Edit data':'Tambah data'
  $('body').value=JSON.stringify(item?.data??{nama:'Kopi susu',harga:15000,stok:10},null,2)
  $('modal').showModal()
}
$('cancel').onclick=()=>$('modal').close()
$('create').onclick=()=>edit()
$('editor').onsubmit=action(async()=>{
  await request(records()+(editing?'/'+editing:''),editing?'PUT':'POST',JSON.parse($('body').value))
  $('modal').close()
  await show(current,editing?offset:0)
})
$('prev').onclick=action(()=>show(current,offset-50))
$('next').onclick=action(()=>show(current,offset+50))
request('/health').then(r=>$('engine').textContent=r.engine).catch(()=>$('engine').textContent='Offline')
