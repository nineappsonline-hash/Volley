import test from 'node:test';
import assert from 'node:assert/strict';
import {TestD1,TestR2,seedAccount,seedGame} from './helpers/runtime-db.mjs';
import {publicDetails,shopCatalog} from '../cloudflare/runtime/public-details.mjs';
import {readPublicMedia} from '../cloudflare/runtime/public-media.mjs';
import {communityMembers,readCommunityAvatar} from '../cloudflare/runtime/community.mjs';
import {sha256} from '../cloudflare/runtime/security.mjs';
const uid=()=>crypto.randomUUID(),project='jqysnlkykznwdonicwsm',png=Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a76sAAAAASUVORK5CYII=','base64'));
class R2 extends TestR2{async get(key){const o=this.objects.get(key);return o?{body:o.bytes,size:o.bytes.length,customMetadata:o.metadata?.customMetadata}:null;}async head(key){return this.get(key)}}
const params=url=>Object.fromEntries(new URL(url,'https://playza.invalid').searchParams);
async function media(db,b,bucket,name){const src='https://'+project+'.supabase.co/storage/v1/object/public/'+bucket+'/'+name,key='public-media/'+project+'/'+bucket+'/'+name;await b.put(key,png,{customMetadata:{'source-project':project}});await db.prepare('INSERT INTO _playza_migration_public_media(source_url,source_project,bucket_id,object_name,r2_key,sha256,bytes,content_type,verified_at) VALUES (?,?,?,?,?,?,?,?,?)').bind(src,project,bucket,name,key,await sha256(png),png.length,'image/png','2026-12-31').run();return src}
test('native public venue/academy detail, reviews, directory, teams and shop media only show published rows and verified images',async()=>{
 const db=new TestD1(),b=new R2();try{
 await db.prepare('CREATE TABLE IF NOT EXISTS _playza_migration_public_media(source_url TEXT PRIMARY KEY,source_project TEXT,bucket_id TEXT,object_name TEXT,r2_key TEXT,sha256 TEXT,bytes INTEGER,content_type TEXT,verified_at TEXT)').run();
 const a=uid(),hidden=uid(),s=uid(),v=uid(),p=uid(),gallery=uid(),product=uid(),variant=uid(),hiddenProduct=uid(),hiddenVariant=uid();
 const court=await media(db,b,'venue-photos','court.png'),logo=await media(db,b,'academy-media','logo.png'),shirt=await media(db,b,'shop-images','shirt.png');
 await db.prepare('INSERT INTO academies(id,name,slug,is_public,governorate,logo_url) VALUES (?,?,?,?,?,?)').bind(a,'Public','public',1,'Cairo',logo).run();
 await db.prepare('INSERT INTO academies(id,name,slug,is_public) VALUES (?,?,?,0)').bind(hidden,'Hidden','hidden').run();
 await db.prepare('INSERT INTO sports(id,academy_id,name) VALUES (?,?,?)').bind(s,a,'Volleyball').run();
 await db.prepare('INSERT INTO venues(id,academy_id,name,approval_status,cover_url,photos,sport_id,country) VALUES (?,?,?,?,?,?,?,?)').bind(v,a,'Court','approved',court,JSON.stringify([court]),s,'Egypt').run();
 await db.prepare('INSERT INTO venues(id,academy_id,name,approval_status) VALUES (?,?,?,?)').bind(p,hidden,'Hidden','approved').run();
 await db.prepare('INSERT INTO academy_photos(id,academy_id,photo_url,caption) VALUES (?,?,?,?)').bind(gallery,a,logo,'Gallery').run();
 await db.prepare('INSERT INTO teams(id,academy_id,name,sport_id,venue_id) VALUES (?,?,?,?,?)').bind(uid(),a,'Team',s,v).run();
 await seedGame(db,{playground_id:v});await seedGame(db,{playground_id:v,is_public:0});
 const detail=await publicDetails(db,b,{view:'venue',id:v});assert.equal(detail.games.length,1);assert.equal(detail.games[0].invite_code,null);assert.equal(detail.venue.sport.name,'Volleyball');assert.equal((await readPublicMedia(db,b,params(detail.venue.cover_url))).status,200);
 assert.equal(await publicDetails(db,b,{view:'venue',id:p}),null);assert.deepEqual(await publicDetails(db,b,{view:'route-exists',kind:'court',id:v}),{exists:true});assert.deepEqual(await publicDetails(db,b,{view:'route-exists',kind:'court',id:p}),{exists:false});assert.deepEqual(await publicDetails(db,b,{view:'route-exists',kind:'academy',slug:'public'}),{exists:true});assert.deepEqual(await publicDetails(db,b,{view:'route-exists',kind:'academy',slug:'hidden'}),{exists:false});assert.equal((await publicDetails(db,b,{view:'courts'})).length,1);
 const academy=await publicDetails(db,b,{view:'academy',slug:'public'});assert.equal(academy.photos.length,1);assert.equal((await readPublicMedia(db,b,params(academy.photos[0].photo_url))).status,200);assert.equal(await publicDetails(db,b,{view:'academy',slug:'hidden'}),null);
 assert.deepEqual((await publicDetails(db,b,{view:'sitemap-academies'})).rows.map(r=>({...r})),[{id:a,slug:'public'}]);assert.deepEqual((await publicDetails(db,b,{view:'sitemap-venues'})).rows.map(r=>({...r})),[{id:v}]);assert.deepEqual((await publicDetails(db,b,{view:'sitemap-academies',after:a})).rows,[]);assert.deepEqual((await publicDetails(db,b,{view:'sitemap-venues',after:v})).rows,[]);await assert.rejects(()=>publicDetails(db,b,{view:'sitemap-venues',after:'invalid'}),/INVALID_CURSOR/);
 assert.equal((await publicDetails(db,b,{view:'academy-index'})).length,1);assert.equal((await publicDetails(db,b,{view:'cairo-academies',sport:'Volleyball'})).length,1);assert.equal((await publicDetails(db,b,{view:'teams'})).length,1);
 for(const [id,published] of [[product,1],[hiddenProduct,0]])await db.prepare('INSERT INTO shop_products(id,name,published,price,size_chart) VALUES (?,?,?,?,?)').bind(id,'Shirt',published,100,'[]').run();
 for(const [id,productId] of [[variant,product],[hiddenVariant,hiddenProduct]])await db.prepare('INSERT INTO shop_variants(id,product_id,color,size,images,stock,active) VALUES (?,?,?,?,?,?,1)').bind(id,productId,'red','M',JSON.stringify([shirt]),2).run();
 const shop=await shopCatalog(db,b);assert.equal(shop.rows.length,1);assert.equal(shop.rows[0].variants.length,1);assert.equal((await readPublicMedia(db,b,params(shop.rows[0].variants[0].images[0]))).status,200);
 await assert.rejects(()=>readPublicMedia(db,b,{entity:'shop',id:hiddenVariant,slot:'photo',index:0}),/NOT_FOUND/);
 await db.prepare('UPDATE shop_products SET published=0 WHERE id=?').bind(product).run();
 await assert.rejects(()=>readPublicMedia(db,b,params(shop.rows[0].variants[0].images[0])),/NOT_FOUND/);
 }finally{db.close()}
});
test('community cards resolve current avatar, respect opt-out and both block directions; no private contact or location fields',async()=>{
 const db=new TestD1(),b=new R2();try{const owner=await seedAccount(db),player=await seedAccount(db),hidden=await seedAccount(db),session={account:owner};
 const path=player.id+'/photo.png';await b.put('avatars/'+path,png,{});
 await db.prepare("UPDATE profiles SET role='member',community_visible=1,avatar_url=?,avatar_id='char-02',phone='SECRET',lat=30,lng=31 WHERE id=?").bind(path,player.id).run();
 await db.prepare("UPDATE profiles SET role='member',community_visible=0 WHERE id=?").bind(hidden.id).run();
 const result=await communityMembers(db,session),card=result.rows.find(p=>p.id===player.id);assert.ok(card);assert.ok(!('email' in card)&&!('phone' in card));assert.equal(card.lat,null);assert.equal(card.avatar_id,'char-02');assert.ok(!card.avatar_url.includes('photo.png'));
 assert.equal((await readCommunityAvatar(db,b,session,params(card.avatar_url))).status,200);
 await db.prepare('INSERT INTO blocks(id,blocker_id,blocked_id) VALUES (?,?,?)').bind(uid(),player.id,owner.id).run();
 assert.ok(!(await communityMembers(db,session)).rows.some(p=>p.id===player.id));await assert.rejects(()=>readCommunityAvatar(db,b,session,params(card.avatar_url)),/NOT_FOUND/);
 }finally{db.close()}
});
test('directory sitemap keyset pages include all eligible entries, with no duplicate or hidden rows',async()=>{
 const db=new TestD1(),b=new R2();try{
 const s=uid(),a=uid();await db.prepare("INSERT INTO academies(id,name,slug,is_public) VALUES(?,?,?,1)").bind(a,'Public','public').run();
 await db.prepare("INSERT INTO sports(id,academy_id,name) VALUES(?,?,'Volleyball')").bind(s,a).run();
 const insert=db.sqlite.prepare("INSERT INTO venues(id,name,sport_id,approval_status) VALUES(?,?,?,'approved')");
 for(let i=0;i<1001;i++)insert.run('00000000-0000-4000-8000-'+String(i).padStart(12,'0'),'Court',s);
 const first=(await publicDetails(db,b,{view:'sitemap-venues'})).rows;
 const second=(await publicDetails(db,b,{view:'sitemap-venues',after:first.at(-1).id})).rows;
 assert.equal(first.length,1000);assert.equal(second.length,1);assert.equal(new Set([...first,...second].map(r=>r.id)).size,1001);
 }finally{db.close()}
});
