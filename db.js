import {mkdirSync} from 'node:fs'

export async function database(url, file='data/slb.db') {
  let db
  if (url) {
    const {default: pg} = await import('pg')
    const pool = new pg.Pool({connectionString:url, max:4})
    db = {engine:'PostgreSQL', close:()=>pool.end(),
      query:async (sql,...args)=>(await pool.query(sql,args)).rows}
  } else {
    const {DatabaseSync} = await import('node:sqlite')
    if(file==='data/slb.db') mkdirSync('data',{recursive:true,mode:0o700})
    const sqlite = new DatabaseSync(file)
    sqlite.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000')
    db = {engine:'SQLite',close:()=>sqlite.close(),
      query:async (sql,...args)=>sqlite.prepare(sql.replace(/\$\d+/g,'?')).all(...args)}
  }
  const ddl=[
    'users(id TEXT PRIMARY KEY,email TEXT NOT NULL UNIQUE,hash TEXT NOT NULL)',
    'sessions(token TEXT PRIMARY KEY,owner TEXT NOT NULL REFERENCES slb_users(id),expires BIGINT NOT NULL)',
    'collections(owner TEXT NOT NULL REFERENCES slb_users(id),name TEXT NOT NULL,PRIMARY KEY(owner,name))',
    'records(id TEXT PRIMARY KEY,owner TEXT NOT NULL,bucket TEXT NOT NULL,body TEXT NOT NULL,created TEXT NOT NULL,FOREIGN KEY(owner,bucket) REFERENCES slb_collections(owner,name))'
  ]
  for(const table of ddl) await db.query('CREATE TABLE IF NOT EXISTS slb_'+table)
  await db.query('CREATE INDEX IF NOT EXISTS slb_lookup ON slb_records(owner,bucket,created,id)')
  return db
}
