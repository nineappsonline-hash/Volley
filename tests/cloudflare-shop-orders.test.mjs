import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import worker from '../cloudflare/auth-preview-worker.mjs';
import {TestD1,TestR2,TEST_KEY,seedAccount} from './helpers/runtime-db.mjs';
import {issueSession} from '../cloudflare/runtime/auth.mjs';
const id=()=>crypto.randomUUID(),png=Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a76sAAAAASUVORK5CYII=','base64'));
const pdf=new TextEncoder().encode('%PDF-1.4\n% synthetic payment fixture');
test('native shop member and guest reservation, exact price/stock, receipt ownership, approve and expiry',async()=>{
 const db=new TestD1(),bucket=new TestR2(),env={PLAYZA_DB:db,PLAYZA_FILES:bucket,RUNTIME_SERVICE_KEY:TEST_KEY};
 try{
 for(const file of ['0014_native_training.sql','0015_native_training_ledger.sql','0016_native_training_media.sql','0017_native_shop.sql'])db.sqlite.exec(readFileSync(new URL('../cloudflare/migrations/'+file,import.meta.url),'utf8'));
 const [a,b,admin]=await Promise.all([seedAccount(db),seedAccount(db),seedAccount(db,{email:'mo.dowaik@gmail.com'})]);
 const [aa,bb,adm]=await Promise.all([a,b,admin].map(x=>issueSession(db,{userId:x.id,verifiedHash:x.encrypted_password})));
 const product=id(),variant=id();
 await db.prepare("INSERT INTO shop_products(id,name,price,published,size_chart) VALUES(?, 'Fixture tee',100,1,'[]')").bind(product).run();
 await db.prepare("INSERT INTO shop_variants(id,product_id,color,size,images,stock,active) VALUES(?,?,'Black','M','[]',4,1)").bind(variant,product).run();
 const req=(token,input,path='/account/shop',method='POST')=>worker.fetch(new Request('https://test.invalid'+path,{method,headers:{'x-playza-service-key':TEST_KEY,...(token?{'x-playza-session':token}:{}),...(input instanceof FormData?{}:{'content-type':'application/json'})},body:input instanceof FormData?input:JSON.stringify(input)}),env);
 const check=async(r,status=200)=>{assert.equal(r.status,status,await r.clone().text());return r.json()};
 const stock=async()=>(await db.prepare('SELECT stock FROM shop_variants WHERE id=?').bind(variant).first()).stock;
 const create={action:'create',variant,quantity:2,fulfillment:'delivery',name:'QA fixture',phone:'00000000000',address:'Synthetic address only',requestId:id(),expectedTotalPiastres:29000};
 await check(await req(aa.token,{...create,expectedTotalPiastres:20000}),409);assert.equal(await stock(),4);
 const x=await check(await req(aa.token,create));assert.equal(x.order.total,290);assert.equal(await stock(),2);assert.equal((await check(await req(aa.token,create))).order.id,x.order.id);assert.equal(await stock(),2);
 const guest='d'.repeat(64),other='e'.repeat(64);
 const g=await check(await req(null,{...create,guestHash:guest,rateKey:other,quantity:1,fulfillment:'collection',expectedTotalPiastres:10000,requestId:id()},'/guest/shop'));
 assert.equal(await stock(),1);assert.equal((await check(await req(null,{action:'orders',guestHash:other},'/guest/shop'))).orders.length,0);
 assert.equal((await check(await req(bb.token,{action:'orders'}))).orders.length,0);
 const form=(order,bytes,type,hash,amount)=>{const f=new FormData();f.set('orderId',order);f.set('method','instapay');f.set('expectedTotalPiastres',String(amount));if(hash)f.set('guestHash',hash);f.set('receipt',new Blob([bytes],{type}),'receipt');return f};
 await check(await req(bb.token,form(x.order.id,png,'image/png',null,29000),'/account/shop-receipt','PUT'),404);
 await check(await req(aa.token,form(x.order.id,png,'image/png',null,29000),'/account/shop-receipt','PUT'));await check(await req(aa.token,form(x.order.id,png,'image/png',null,29000),'/account/shop-receipt','PUT'));
 await check(await req(null,form(g.order.id,png,'image/png',guest,10000),'/guest/shop-receipt','PUT'),409);
 await check(await req(null,form(g.order.id,pdf,'application/pdf',other,10000),'/guest/shop-receipt','PUT'),404);
 await check(await req(null,form(g.order.id,pdf,'application/pdf',guest,10000),'/guest/shop-receipt','PUT'));
 const adminOrders=await check(await req(adm.token,{action:'admin-orders'}));assert.equal(adminOrders.orders.length,2);assert.ok(adminOrders.orders.every(o=>o.receipt_url.startsWith('/api/cloudflare/shop-receipt?')));assert.ok(!JSON.stringify(adminOrders).includes(guest));
 const read=await req(adm.token,{action:'receipt',orderId:g.order.id});assert.equal(read.status,200);assert.deepEqual(new Uint8Array(await read.arrayBuffer()),pdf);
 await check(await req(aa.token,{action:'receipt',orderId:x.order.id}),404);
 const approve={action:'review',operation:'approve',orderId:x.order.id,paymentReference:'qa-shop-reference',expectedTotalPiastres:29000};
 await check(await req(aa.token,approve),403);await check(await req(adm.token,{...approve,paymentReference:''}),400);await check(await req(adm.token,approve));await check(await req(adm.token,approve));
 await check(await req(adm.token,{...approve,orderId:g.order.id,expectedTotalPiastres:10000}),409);
 await check(await req(adm.token,{action:'review',operation:'reject',orderId:g.order.id,note:'Synthetic test decline'}));await check(await req(adm.token,{action:'review',operation:'reject',orderId:g.order.id,note:'Synthetic test decline'}));assert.equal(await stock(),2);
 await check(await req(adm.token,{action:'review',operation:'fulfill',orderId:x.order.id}));
 const exp=await check(await req(bb.token,{...create,quantity:1,fulfillment:'collection',requestId:id(),expectedTotalPiastres:10000}));assert.equal(await stock(),1);
 // Fixture inserts an expired source row instead of changing immutable deadline.
 db.sqlite.exec('DROP TRIGGER native_shop_order_guard');await db.prepare("UPDATE shop_orders SET hold_until='2000-01-01T00:00:00Z' WHERE id=?").bind(exp.order.id).run();
 db.sqlite.exec(readFileSync(new URL('../cloudflare/migrations/0017_native_shop.sql',import.meta.url),'utf8'));
 await check(await req(bb.token,{action:'orders'}));assert.equal(await stock(),2);await check(await req(bb.token,{action:'orders'}));assert.equal(await stock(),2);
 }finally{db.close()}
});
