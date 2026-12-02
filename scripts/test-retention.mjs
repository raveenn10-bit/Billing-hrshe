// Requires PGlite: npm i --prefix /tmp/pg @electric-sql/pglite && PGLITE_PATH=/tmp/pg/node_modules/@electric-sql/pglite/dist/index.js node scripts/test-retention.mjs
// Runs ALL Supabase migrations in an in-memory Postgres (PGlite) and tests retention with synthetic records.
// Run: node scripts/test-retention.mjs   (needs: npm i @electric-sql/pglite in a temp dir; set PGLITE_PATH)
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
const { PGlite } = await import(process.env.PGLITE_PATH || "@electric-sql/pglite");
const db = new PGlite();
await db.exec(`create schema auth; create table auth.users(id uuid primary key);
  create function auth.uid() returns uuid language sql as $$ select null::uuid $$;
  create role authenticated; create role anon; create role service_role;
  create table public.customers(id uuid primary key default gen_random_uuid(), user_id uuid, name text, business_name text, phone text, email text, website text, address text, notes text, unique(user_id,name));`);
const dir = new URL("../supabase/migrations/", import.meta.url);
// pgcrypto is built into Postgres ≥13 (gen_random_uuid); PGlite lacks the extension wrapper.
const runAll = async () => { for (const f of readdirSync(dir).sort()) { try { await db.exec(readFileSync(new URL(f, dir), "utf8").replace(/create extension if not exists pgcrypto;/g, "")); } catch (e) { console.error("✗ migration", f, e.message); process.exit(1); } } };
await runAll(); await runAll(); // idempotency: every migration runs twice
async function main() {
const U1 = "11111111-1111-1111-1111-111111111111", U2 = "22222222-2222-2222-2222-222222222222";
await db.exec(`insert into auth.users values ('${U1}'),('${U2}'); insert into ai_settings(user_id) values ('${U1}'),('${U2}');`);
const old = "now() - interval '20 days'", fresh = "now() - interval '2 days'";
async function seed(u, phone, when, profile) {
  const c = (await db.query(`insert into conversations(user_id, wa_id, customer_name, last_message_at, analysis, summary) values ($1,$2,'X',${when},'{"summary":"ai"}','ai') returning id`, [u, phone])).rows[0].id;
  await db.query(`insert into messages(user_id, conversation_id, external_message_id, direction, body, created_at, attachment) values ($1,$2,$3,'inbound','hello',${when},'QUJD')`, [u, c, "m" + u + phone]);
  if (!profile) return { c };
  const p = (await db.query(`insert into crm_profiles(user_id, phone, conversation_id, stage, is_won, retention_protected, payments, summary, fields, price_mentions) values ($1,$2,$3,$4,$5,$6,$7,'ai summary',$8,'[{"raw_text":"30k"}]') returning id`,
    [u, phone, c, profile.stage || "New inquiry", !!profile.won, !!profile.protect, JSON.stringify(profile.payments || []), JSON.stringify({ name: { value: "N" + phone }, email: { value: phone + "@x.lk" }, address: { value: "Galle" }, website: { value: phone + ".lk" }, budget: { value: "LKR 40,000" }, agreed_price: { value: "LKR 30,000" } })])).rows[0].id;
  await db.query(`insert into whatsapp_leads(owner_id, phone, status) values ($1,$2,'new')`, [u, phone]);
  for (const st of profile.quotes || []) await db.query(`insert into quotation_drafts(user_id, profile_id, conversation_id, status, data) values ($1,$2,$3,$4,'{"total":30000}')`, [u, p, c, st]);
  if (profile.followUp) await db.query(`insert into follow_ups(user_id, conversation_id, profile_id, due_at, status) values ($1,$2,$3,now() + interval '1 day','pending')`, [u, c, p]);
  return { c, p };
}
const S = {
  lost: await seed(U1, "9401", old, { stage: "Lost" }),
  personal: await seed(U1, "9402", old, null),
  wonOld: await seed(U1, "9403", old, { won: true, stage: "Completed", quotes: ["sent", "superseded"], payments: [{ amount: 15000, verified: true }] }),
  negotiating: await seed(U1, "9404", old, { stage: "Negotiating" }),
  pendingQuote: await seed(U1, "9405", old, { stage: "New inquiry", quotes: ["draft"] }),
  unpaid: await seed(U1, "9406", old, { stage: "New inquiry", payments: [{ amount: 5000, verified: false }] }),
  protectedLead: await seed(U1, "9407", old, { protect: true }),
  recent: await seed(U1, "9408", fresh, { stage: "New inquiry" }),
  quotationOnly: await seed(U1, "9409", old, { stage: "Lost", quotes: ["rejected"] }), // quotation generated ≠ won
  followUp: await seed(U1, "9410", old, { stage: "New inquiry", followUp: true }),
  confirmedNotWon: await seed(U1, "9411", old, { stage: "Advance paid" }),
  otherTenant: await seed(U2, "9401", old, { stage: "Lost" }),
};
const q = async (sql, p) => (await db.query(sql, p)).rows;
const count = async (t, w = "true", p = []) => Number((await q(`select count(*)::int n from ${t} where ${w}`, p))[0].n);
let pass = 0; const ok = (n, f) => { f(); pass++; console.log("✓", n); };
const docBefore = await count("quotation_drafts");

// 1. disabled by default → scheduled run does nothing
const r0 = (await q(`select crm_run_retention(null, false) r`))[0].r;
const n0 = await count("conversations");
ok("cleanup is OFF by default (nothing deleted before admin review)", () => { assert.equal(r0.length, 0); assert.equal(n0, 12); });
// 2. preview (dry run) for U1 only
const prev = (await q(`select crm_run_retention($1, true) r`, [U1]))[0].r[0];
const act = Object.fromEntries(prev.plan.map(x => [x.phone, x.action === "keep" ? "keep:" + x.reason : x.action]));
ok("preview: lost lead + personal chat deleted, won client archived", () => { assert.equal(act["9401"], "delete lead + chat"); assert.equal(act["9402"], "delete chat"); assert.match(act["9403"], /^archive/); });
ok("preview: negotiation / pending quotation / unpaid / protected / follow-up / confirmed-not-won kept", () => {
  assert.match(act["9404"], /active negotiation/); assert.match(act["9405"], /pending quotation/); assert.match(act["9406"], /unresolved payment/);
  assert.match(act["9407"], /protected by admin/); assert.match(act["9410"], /follow-up/); assert.match(act["9411"], /not marked Won/); assert.equal(act["9408"], undefined);
});
ok("quotation generated ≠ won: archived (quotation kept), not treated as client", () => assert.match(act["9409"], /^archive/));
const n1 = await count("conversations"), m1 = await count("messages");
ok("preview (dry run) changed nothing", () => { assert.equal(n1, 12); assert.equal(m1, 12); });

// 3. enable + run for U1 (cron path: user=null)
await db.exec(`update ai_settings set retention_enabled = true where user_id = '${U1}'`);
const res = (await q(`select crm_run_retention(null, false) r`))[0].r;
ok("only enabled tenant processed (tenant isolation)", () => { assert.equal(res.length, 1); assert.equal(res[0].user_id, U1); });
const t2 = [await count("conversations", "user_id=$1", [U2]), await count("crm_profiles", "user_id=$1", [U2])];
ok("other tenant's identical-number data untouched", () => assert.deepEqual(t2, [1, 1]));
const lost = [await count("conversations", "id=$1", [S.lost.c]), await count("messages", "conversation_id=$1", [S.lost.c]), await count("crm_profiles", "id=$1", [S.lost.p]), await count("whatsapp_leads", "owner_id=$1 and phone='9401'", [U1]), await count("conversations", "id=$1", [S.personal.c])];
ok("lost lead + personal chat: conversation, messages, profile, lead row deleted", () => assert.deepEqual(lost, [0, 0, 0, 0, 0]));
const won = (await q(`select * from crm_profiles where id=$1`, [S.wonOld.p]))[0];
ok("won client: contact + agreed details + verified payments kept, chat & AI data removed", () => {
  assert.deepEqual(Object.keys(won.fields).sort(), ["address", "agreed_price", "email", "name", "website"]);
  assert.equal(won.summary, null); assert.deepEqual(won.price_mentions, []); assert.equal(won.payments.length, 1); assert.ok(won.archived_at); assert.equal(won.conversation_id, null);
});
const wm = await count("messages", "conversation_id=$1", [S.wonOld.c]), cust = await count("customers", "phone='+9403'");
ok("won client chat deleted and contact copied to Billing customers", () => { assert.equal(wm, 0); assert.equal(cust, 1); });
const qAll = await count("quotation_drafts"), qWon = await count("quotation_drafts", "profile_id=$1 and conversation_id is null", [S.wonOld.p]), qLost = await count("crm_profiles", "id=$1", [S.quotationOnly.p]);
ok("ALL quotations kept (FK set null, no cascade); profile with quotation not deleted", () => { assert.equal(qAll, docBefore); assert.equal(qWon, 2); assert.equal(qLost, 1); });
const kept = []; for (const k of ["negotiating", "pendingQuote", "unpaid", "protectedLead", "recent", "followUp", "confirmedNotWon"]) kept.push(await count("conversations", "id=$1", [S[k].c]));
ok("protected / active / unpaid / recent conversations still present", () => assert.deepEqual(kept, [1, 1, 1, 1, 1, 1, 1]));
const set = (await q(`select last_cleanup, last_cleanup_at from ai_settings where user_id=$1`, [U1]))[0];
ok("last cleanup summary recorded", () => { assert.equal(set.last_cleanup.conversations_deleted, 4); assert.equal(set.last_cleanup.clients_archived, 2); assert.equal(set.last_cleanup.kept_protected, 6); });
// 4. idempotent second run
const res2 = (await q(`select crm_run_retention($1, false) r`, [U1]))[0].r[0];
ok("second run is idempotent (nothing more deleted)", () => assert.equal(res2.summary.conversations, 0));
const usage = (await q(`select crm_storage_usage($1) u`, [U1]))[0].u;
ok("storage usage reported", () => { assert.equal(usage.conversations, 7); assert.equal(usage.won_clients, 1); });
// Auto Reply persistence: mode saved in ai_settings survives re-running every migration.
await db.exec(`update ai_settings set mode = 'auto' where user_id = '${U1}'`);
await runAll();
const mode = (await q(`select mode from ai_settings where user_id=$1`, [U1]))[0].mode;
ok("AI Auto Reply mode 'auto' persists (migrations never reset it)", () => assert.equal(mode, "auto"));
let bad = null; try { await db.exec(`update ai_settings set mode = 'yes' where user_id = '${U1}'`); } catch (e) { bad = e.message; }
ok("invalid mode rejected by DB constraint", () => assert.ok(bad));
console.log(`\n${pass} retention checks passed`);
}
main().catch(e => { console.error("✗ FAILED", e.message || e); process.exit(1); });
