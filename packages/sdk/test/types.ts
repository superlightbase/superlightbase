import { createClient, type Subscription } from "@superlightbase/sdk";
interface Product {
  id: number;
  name: string;
}
const client = createClient("http://localhost:8090", "app");
const products = client.from<Product>("products");
const rows: Product[] = await products.select("*").order("name");
const row: Product = await products.update({ name: "Teh" }).eq("id", 1);
// @ts-expect-error Core does not accept projection
products.select("name");
// @ts-expect-error wrong column type
products.insert({ name: 123 });
const handle: Subscription = await client
  .realtime<Product>("products")
  .on("INSERT", (e) => e.record.name.toUpperCase())
  .on("DELETE", (e) => {
    // @ts-expect-error deletion exposes only the key
    console.log(e.record);
  })
  .subscribe();
// @ts-expect-error JWT cannot use application storage
client.asUser("jwt").storage;
const managed = client.auth.restoreSession(sessionStorage);
if (managed) {
  const off = managed.auth.onAuthStateChange(
    (event, session) => session?.user.email,
  );
  const sub = await managed
    .realtime<Product>("products")
    .on("SNAPSHOT", (event) => {
      const items: Product[] = event.records;
    })
    .subscribe({ snapshot: true, reconnect: true });
  off();
  sub.unsubscribe();
  managed.dispose();
}
const login = await client.auth.signInWithOAuth("google");
const account = client.asUser(login.access_token);
const identities = await account.auth.identities();
await account.auth.linkIdentity("github");
await account.auth.unlinkIdentity("github");
// @ts-expect-error providers are restricted
client.auth.signInWithOAuth("other");
