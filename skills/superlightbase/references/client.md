# Client recipes

Core 0.9.0 and SDK 0.8.2 baseline. Prefer the installed version's README and TypeScript declarations if different. Use ESM on Node.js 22.12+ or modern same-origin browsers. In a Core checkout, build the local package with `(cd packages/sdk && npm ci && npm test && npm pack)` and install the resulting archive into the consuming project.

## Database

```js
import { createClient } from "@superlightbase/sdk"
const app = createClient("http://127.0.0.1:8090", process.env.SLB_API_KEY)
const rows = await app.from("products").select("*").gte("stock", 1).order("name").limit(10)
```

This example runs on a trusted server with examples/pos.sql installed. Check table names and grants first. For GET /rest/v1/{table}, use eq, neq, gt, gte, lt, lte, like, ilike, isNull or notNull. Select returns whole rows. Default page size is 50, maximum 100. Core 0.9.7 with SDK 0.8.3 supports `.after({id: last.id})` for GET in ascending default key order. Supply all primary key fields from the last row, retain filters and omit offset and order. Raw REST accepts URL-encoded page.after JSON with string values. Keep offset for custom ordering and older clients. Include accepts one unambiguous parent. Use a fresh builder to repeat a query. Insert takes one object. Update and delete require eq on every primary key component. Never guess a write filter. RPC uses `app.rpc(name, args)` for a granted function with one jsonb argument. Return text for numbers outside JavaScript's safe integer range.

## Accounts

Use `createClient(location.origin)` without API key on the client. Registration via auth.signUp requires a trusted app key. Login via auth.login({email,password}) or an explicit click calling auth.signInWithOAuth("google") or ("github"). With MFA, catch the exported MFARequiredError and call error.verify(code) within five minutes. Ask for the code through the application's private input, never via the agent conversation. Show enrollment QR only to the owner. Reset of a password preserves MFA.

Use client.auth.manageSession(session) for automatic rotation. One owner per session. Optional sessionStorage is visible to scripts on that origin. Listen with user.auth.onAuthStateChange. On REFRESH_FAILED require login again. Never reuse an old refresh token. user.auth.logout revokes the session, user.dispose releases resources. For a single existing JWT use client.asUser(token). In examples/notes.sql test two accounts, check each sees only its own notes.

## Storage and Realtime

An application key with bucket access can call app.storage.from(name).list(), upload(filename, bytes), and download(id). Use a private admin operation for deletion. Default limit is 8 MiB per upload. Core selects the configured storage backend.

Subscribe with user.realtime(table).on("SNAPSHOT", handler).on("INSERT", insert).on("UPDATE", update).on("DELETE", remove).subscribe({snapshot:true,reconnect:true}). Await READY via the returned promise. Replace local state on each snapshot, upsert by the complete key and remove by event.key. Handle closed and unsubscribe on cleanup. Snapshots have a 500-row limit. Use database webhooks for committed outbound events.
