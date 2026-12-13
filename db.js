import {mkdirSync} from 'node:fs'

const schema = [
  'CREATE TABLE IF NOT EXISTS slb_users(id TEXT PRIMARY KEY,email TEXT NOT NULL UNIQUE,hash TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS slb_sessions(token TEXT PRIMARY KEY,owner TEXT NOT NULL REFERENCES slb_users(id),expires BIGINT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS slb_collections(owner TEXT NOT NULL REFERENCES slb_users(id),name TEXT NOT NULL,PRIMARY KEY(owner,name))',
  'CREATE TABLE IF NOT EXISTS slb_records(id TEXT PRIMARY KEY,owner TEXT NOT NULL,bucket TEXT NOT NULL,body TEXT NOT NULL,created TEXT NOT NULL,FOREIGN KEY(owner,bucket) REFERENCES slb_collections(owner,name))',
  'CREATE INDEX IF NOT EXISTS slb_lookup ON slb_records(owner,bucket,created,id)'
]

export async function database(url, file='data/slb.db') {
  if (url) {
    const {default: pg} = await import('pg')
    const pool = new pg.Pool({connectionString:url, max:4, connectionTimeoutMillis:5000})
    pool.on('error', error => console.error('PostgreSQL idle connection:', error.code || error.name))
    try {
      const connection = await pool.connect()
      try {
        await connection.query('BEGIN')
        await connection.query("SELECT pg_advisory_xact_lock(hashtext(current_schema()), hashtext('superlightbase-schema'))")
        for (const statement of schema) await connection.query(statement)
        await connection.query('COMMIT')
      } finally {
        connection.release()
      }
    } catch (error) {
      await pool.end()
      throw error
    }
    return {engine:'PostgreSQL', close:()=>pool.end(),
      query:async (sql,...args)=>(await pool.query(sql,args)).rows}
  }

  const {DatabaseSync} = await import('node:sqlite')
  if (file==='data/slb.db') mkdirSync('data',{recursive:true,mode:0o700})
  const sqlite = new DatabaseSync(file)
  try {
    sqlite.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000')
    sqlite.exec(['BEGIN', ...schema, 'COMMIT'].join(';\n'))
  } catch (error) {
    sqlite.close()
    throw error
  }
  return {engine:'SQLite',close:()=>sqlite.close(),
    query:async (sql,...args)=>sqlite.prepare(sql.replace(/\$\d+/g,'?')).all(...args)}
}
