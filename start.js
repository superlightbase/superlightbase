import {database} from './db.js'
import {makeServer} from './server.js'
process.umask(0o077)
const port=Number(process.env.PORT||8080)
const db=await database(process.env.SLB_DATABASE_URL)
makeServer(db,port).listen(port,'127.0.0.1',()=>console.log('Superlightbase • '+db.engine+' • http://127.0.0.1:'+port))
