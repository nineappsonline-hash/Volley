import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import worker from '../cloudflare/auth-preview-worker.mjs';
import {TestD1,TestR2,TEST_KEY,seedAccount} from './helpers/runtime-db.mjs';
import {issueSession} from '../cloudflare/runtime/auth.mjs';
const id=()=>crypto.randomUUID(),png=Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a76sAAAAASUVORK5CYII=','base64'));
class R2 extends TestR2{async head(key){const o=this.objects.get(key);return o?{size:o.bytes.length}:null}}
test('shop admin create and soft-delete, verified product photo, stock compare and public/private separation',async()=>{
 const db=new TestD1(),bucket=new R2(),env={PLAYZA_DB:db,PLAYZA_FILES:bucket,RUNTIME_SERVICE_KEY:TEST_KEY};
 try{
 for(const file of ['0014_native_training.sql','0015_native_training_ledger.sql','0016_native_training_media.sql','0017_native_shop.sql'])db.sqlite.exec(readFileSync(new URL('../cloudflare/migrations/'+file,import.meta.url),'utf8'));
 const [a,admin]=await Promise.all([seedAccount(db),seedAccount(db,{email:'mo.dowaik@gmail.com'})]);
 const [aa,adm]=await Promise.all([a,admin].map(x=>issueSession(db,{userId:x.id,verifiedHash:x.encrypted_password})));
 const product=id(),variant=id(),other=id();
 const req=(token,input,path='/account/shop',method='POST')=>worker.fetch(new Request('https://test.invalid'+path,{method,headers:{'x-playza-service-key':TEST_KEY,...(token?{'x-playza-session':token}:{}),'content-type':input instanceof Uint8Array?'image/png':'application/json'},body:input instanceof Uint8Array?input:JSON.stringify(input)}),env);
 const check=async(r,status=200)=>{assert.equal(r.status,status,await r.clone().text());return r.json()};
 await check(await req(aa.token,png,'/account/shop-photo?productId='+product,'PUT'),403);
 const image=await check(await req(adm.token,png,'/account/shop-photo?productId='+product,'PUT'),201),mid=image.url.slice(-36);
 await check(await req(null,{id:mid},'/public/shop-photo'),404);
 const draft=await req(adm.token,{id:mid},'/account/shop-photo');assert.equal(draft.status,200);assert.deepEqual(new Uint8Array(await draft.arrayBuffer()),png);
 const p={id:product,name:'Fixture tee',name_ar:'',description:'',description_ar:'',price:100,published:true,gender:'unisex',size_chart:[{size:'M',chest:50,length:60}]};
 const v={id:variant,product_id:product,color:'Black',color_ar:'',color_hex:'#000000',size:'M',images:[image.url],stock:3,active:true,original_stock:null};
 const save={action:'save-product',product:p,variants:[v]};
 await check(await req(aa.token,save),403);
 await check(await req(adm.token,{...save,product:{...p,id:other},variants:[{...v,id:id(),product_id:other}]}),409);
 await check(await req(adm.token,save));
 const published=await req(null,{id:mid},'/public/shop-photo');assert.equal(published.status,200);assert.deepEqual(new Uint8Array(await published.arrayBuffer()),png);
 const list=await check(await worker.fetch(new Request('https://test.invalid/catalog/shop',{headers:{'x-playza-service-key':TEST_KEY}}),env));assert.equal(list.rows[0].variants[0].images[0],image.url);
 const order=await check(await req(aa.token,{action:'create',variant,quantity:1,fulfillment:'collection',name:'QA',phone:'00000000000',address:'',requestId:id(),expectedTotalPiastres:10000}));assert.ok(order.order.product_image.startsWith('/api/cloudflare/shop-order-photo?'));
 await check(await req(adm.token,{...save,variants:[{...v,original_stock:3}]}),409);
 await check(await req(adm.token,{action:'delete-product',productId:product}));
 await check(await req(null,{id:mid},'/public/shop-photo'),404);
 await check(await req(adm.token,{...save,variants:[{...v,original_stock:2}]}),409);
 const history=await check(await req(aa.token,{action:'orders'}));assert.equal(history.orders[0].product_name,'Fixture tee');assert.equal(history.orders[0].total,100);
 const photo=await req(aa.token,{action:'order-photo',orderId:order.order.id});assert.equal(photo.status,200);assert.deepEqual(new Uint8Array(await photo.arrayBuffer()),png);
 }finally{db.close()}
});
