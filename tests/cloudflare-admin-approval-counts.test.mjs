import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {TestD1,seedAccount,seedGame} from './helpers/runtime-db.mjs';
import {issueSession} from '../cloudflare/runtime/auth.mjs';
import {requireSession} from '../cloudflare/runtime/security.mjs';
import {adminApprovalCounts} from '../cloudflare/runtime/admin-approval-counts.mjs';

const now='2026-01-01T00:00:00Z';
const empty={payments:0,subscriptions:0,venues:0,owners:0,academies:0,training:0,shop:0,reports:0,refunds:0,payouts:0};
const read=async(db,session)=>(await adminApprovalCounts(db,session)).counts;
async function login(db,overrides={}){
 const account=await seedAccount(db,overrides);
 const issued=await issueSession(db,{userId:account.id,verifiedHash:account.encrypted_password});
 return {account,session:await requireSession(db,issued.token)};
}
function testDB(){
 const db=new TestD1();
 db.sqlite.exec('CREATE UNIQUE INDEX IF NOT EXISTS qa_payout_game_unique ON court_owner_payouts(game_id)');
 db.sqlite.exec(readFileSync(new URL('../cloudflare/migrations/0012_native_organizer_rent.sql',import.meta.url),'utf8'));
 return db;
}
async function insert(db,table,fields){
 const keys=Object.keys(fields);
 await db.prepare(`INSERT INTO ${table}(${keys.join(',')}) VALUES(${keys.map(()=>'?').join(',')})`).bind(...Object.values(fields)).run();
}
const id=()=>crypto.randomUUID();

test('approval counts refuse members and role-forged metadata; data is an aggregate only',async()=>{
 const db=testDB();try{
  const member=await login(db),forged=await login(db,{raw_user_meta_data:{role:'super_admin'},raw_app_meta_data:{role:'super_admin'}});
  await assert.rejects(adminApprovalCounts(db,member.session),/ADMIN_REQUIRED/);
  await assert.rejects(adminApprovalCounts(db,forged.session),/ADMIN_REQUIRED/);
  const admin=await login(db,{email:'mo.dowaik@gmail.com'});
  const result=await read(db,admin.session);
  assert.deepEqual(result,empty);
  assert.ok(!JSON.stringify(result).includes(admin.account.email));
 }finally{db.close()}
});

test('counts each outstanding payer/queue once, excludes historical and unpaid, reflects reviews',async()=>{
 const db=testDB();try{
  const admin=await login(db,{email:'mo.dowaik@gmail.com'}),payer=await login(db),other=await login(db);
  const game=await seedGame(db,{host_pays:0,max_players:6}),a=id(),venue=id(),report=id(),sub=id(),shop=id(),training=id(),refund=id(),otherRefund=id(),pay=id();
  await insert(db,'friendly_game_participants',{id:pay,game_id:game.id,member_id:payer.account.id,role:'player',is_waitlisted:0,share_amount:100,pay_status:'pending',pay_method:'instapay'});
  await insert(db,'friendly_game_participants',{id:id(),game_id:game.id,sponsor_participant_id:pay,role:'player',is_waitlisted:0,share_amount:100,pay_status:'pending',pay_method:'instapay'});
  await insert(db,'friendly_game_participants',{id:id(),game_id:game.id,member_id:other.account.id,role:'player',is_waitlisted:0,share_amount:100,pay_status:'pending',pay_method:'wallet'});
  await insert(db,'friendly_game_rent_payments',{id:id(),game_id:game.id,member_id:payer.account.id,amount:100,pay_status:'pending',pay_method:'instapay'});
  await insert(db,'academies',{id:a,name:'Synthetic academy'});
  await insert(db,'playza_native_academy_registrations',{academy_id:a,founder_id:other.account.id,status:'pending',created_at:now});
  await insert(db,'playground_owners',{id:id(),profile_id:payer.account.id,status:'pending'});
  await insert(db,'venues',{id:venue,approval_status:'pending'});
  await insert(db,'venues',{id:id(),approval_status:'approved'});
  await insert(db,'plan_subscriptions',{id:sub,user_id:payer.account.id,receipt_status:'pending'});
  await insert(db,'plan_subscriptions',{id:id(),user_id:payer.account.id,receipt_status:'verified'});
  await insert(db,'academy_training_bookings',{id:training,status:'submitted'});
  await insert(db,'academy_training_bookings',{id:id(),status:'awaiting_payment'});
  await insert(db,'shop_orders',{id:shop,status:'pending_review'});
  await insert(db,'shop_orders',{id:id(),status:'review_required'});
  await insert(db,'shop_orders',{id:id(),status:'paid'});
  await insert(db,'reports',{id:report,status:'open'});
  await insert(db,'reports',{id:id(),status:'resolved'});
  for(const pid of [refund,otherRefund])await insert(db,'playza_wallet_cancellation_requests',{participant_id:pid,user_id:payer.account.id,game_id:game.id,requested_at:now});
  assert.deepEqual(await read(db,admin.session),{payments:2,subscriptions:1,venues:1,owners:1,academies:1,training:1,shop:2,reports:1,refunds:2,payouts:0});
  // Real migration adds this state; verify both rollout paths without
  // requiring a future migration in the independently tested feature branch.
  if(!db.sqlite.prepare("PRAGMA table_info(playza_wallet_cancellation_requests)").all().some(c=>c.name==="status"))db.sqlite.exec("ALTER TABLE playza_wallet_cancellation_requests ADD COLUMN status TEXT NOT NULL DEFAULT 'pending'");
  await db.prepare("UPDATE playza_wallet_cancellation_requests SET status='approved' WHERE participant_id=?").bind(refund).run();
  await db.prepare("UPDATE playza_wallet_cancellation_requests SET status='rejected' WHERE participant_id=?").bind(otherRefund).run();
  await db.prepare("UPDATE reports SET status='resolved' WHERE id=?").bind(report).run();
  await db.prepare("UPDATE plan_subscriptions SET receipt_status='verified' WHERE id=?").bind(sub).run();
  await db.prepare("UPDATE academy_training_bookings SET status='approved' WHERE id=?").bind(training).run();
  await db.prepare("UPDATE shop_orders SET status='paid' WHERE id=?").bind(shop).run();
  const result=await read(db,admin.session);
  assert.equal(result.refunds,1);assert.equal(result.reports,0);assert.equal(result.subscriptions,0);assert.equal(result.training,0);assert.equal(result.shop,1);
  // Large counts remain exact on the server (the visual badge caps at 99+).
  for(let i=0;i<105;i++)await insert(db,'reports',{id:id(),status:'open'});
  assert.equal((await read(db,admin.session)).reports,105);
 }finally{db.close()}
});

test('native navigation routes point directly at action queues and share aggregate query',()=>{
 const source=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
 const sidebar=source('src/components/layout/sidebar.tsx'),topbar=source('src/components/layout/topbar.tsx'),tabs=source('src/components/super-admin/approvals-page.tsx'),hook=source('src/lib/admin-approval-counts.ts'),badge=source('src/components/super-admin/approval-count-badge.tsx'),client=source('src/lib/cloudflare/application-client.tsx');
 for(const route of ['/admin?tab=Approvals&section=payments','/admin?tab=Approvals&section=subscriptions','/admin?tab=Approvals&section=playgrounds','/admin?tab=Approvals&section=owners','/admin?tab=Approvals&section=payouts','/admin/refunds','/admin/shop?tab=orders','/admin?tab=Academies','/admin?tab=Training','/admin?tab=Reports'])assert.ok(sidebar.includes(route),route);
 assert.ok(tabs.includes('queryParams.get("section")'));
 assert.ok(topbar.includes('role==="super_admin"'));
 assert.ok(hook.includes('enabled:native&&admin'));
 assert.ok(hook.includes('refetchIntervalInBackground:false'));
 assert.ok(badge.includes('"99+"'));
 assert.ok(badge.includes('Count unavailable'));
 assert.ok(client.includes('changesApprovalCounts(path,options)'));
 assert.ok(!client.includes('["approval-counts"'));
});
