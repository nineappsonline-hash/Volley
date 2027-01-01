const fs=require('node:fs');
const assert=require('node:assert/strict');
const ts=require('typescript');
const modules={};
function load(file,mocks={}){
 const exports={};const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
 new Function('exports','require',code)(exports,name=>mocks[name]??modules[name]??require(name));
 return exports;
}
const approved='54588752-5394-473e-8951-9b050282dc07';
const pending='4f91cb40-f79f-4338-9a00-1626fb4f6006';
const privateId='aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const site='https://playza.life';
modules['@/lib/game-short-link']=load('src/lib/game-short-link.ts');
const {gameShortCode}=modules['@/lib/game-short-link'];
modules['@/lib/game-share']=load('src/lib/game-share.ts');
const {gameSharingTarget,gameOgImageUrl}=modules['@/lib/game-share'];
const notFound=()=>{throw new Error('404 Not Found')};
const game={id:approved,title:'QA approved match',sport:'Volleyball',game_date:'2099-01-01',start_time:'20:00:00',status:'open',max_players:12,joined:6,share_price:120,is_public:true,place:'QA venue',creation_payment_approved:true};
const checkPublic=id=>{if(id!==approved)notFound()};
const fakePublic={
 async generateMetadata({params}){
  const {id}=await params;checkPublic(id);
  return {title:game.title,alternates:{canonical:site+'/games/'+id},openGraph:{url:site+'/games/'+id,images:[{url:gameOgImageUrl(site,id),width:1200,height:630,type:'image/png'}]}};
 },
 async default({params}){const {id}=await params;checkPublic(id);return {publicId:id}},
};
fakePublic.__esModule=true;
const short=load('src/app/g/[code]/page.tsx',{'../../games/[id]/page':fakePublic,'next/navigation':{notFound}});
const png=fs.readFileSync('public/og-playza-v2.png');
const shared={...game,map_label:game.place};
const route=load('src/app/og/game/route.tsx',{
 '@/lib/public-games':{getPublicGame:async id=>id===approved?shared:null,getGameByInviteCode:async code=>code==='QA-APPROVED-INVITE'?{...shared,is_public:false}:null},
 '@/lib/game-discovery':{gamePlace:g=>g.place},
 '@/lib/social-image':{createSocialImage:async g=>{assert.ok(g.title===game.title);return new Response(png,{headers:{'content-type':'image/png'}})}}
});
(async()=>{
 const target=gameSharingTarget(game,site);
 assert.equal(target.url,site+'/g/'+gameShortCode(approved));
 const metadata=await short.generateMetadata({params:Promise.resolve({code:gameShortCode(approved)})});
 assert.equal(metadata.alternates.canonical,site+'/games/'+approved);
 assert.equal(metadata.openGraph.url,site+'/games/'+approved);
 assert.equal(metadata.openGraph.images[0].url,gameOgImageUrl(site,approved));
 assert.deepEqual(metadata.robots,{index:false,follow:true});
 assert.deepEqual(await short.default({params:Promise.resolve({code:gameShortCode(approved)})}),{publicId:approved});
 for(const code of [gameShortCode(pending),gameShortCode(privateId),'invalid']) {
  await assert.rejects(short.generateMetadata({params:Promise.resolve({code})}),/404 Not Found/);
  await assert.rejects(short.default({params:Promise.resolve({code})}),/404 Not Found/);
 }
 for(const id of [approved,'QA-APPROVED-INVITE']){
  const r=await route.GET(new Request(gameOgImageUrl(site,id)));
  assert.equal(r.status,200);
  assert.equal(r.headers.get('content-type'),'image/png');
  assert.equal(r.headers.get('content-length'),String(png.length));
  assert.equal(r.headers.get('cache-control'),'public, max-age=300, s-maxage=300');
  const bytes=Buffer.from(await r.arrayBuffer());assert.equal(bytes.readUInt32BE(16),1200);assert.equal(bytes.readUInt32BE(20),630);
 }
 for(const id of [pending,privateId,'QA-UNKNOWN-INVITE']){
  const r=await route.GET(new Request(gameOgImageUrl(site,id)));
  assert.equal(r.status,307);
  assert.equal(r.headers.get('location'),site+'/og-playza-v2.png');
 }
 assert.equal(gameSharingTarget({...game,creation_payment_approved:false},site),null);
 assert.equal(gameSharingTarget({...game,creation_payment_approved:0},site),null);
 assert.ok(gameSharingTarget({...game,creation_payment_approved:undefined},site));
 assert.equal(gameSharingTarget({...game,is_public:false,invite_code:'QA-APPROVED-INVITE',creation_payment_approved:false},site),null);
 assert.equal(gameSharingTarget({...game,is_public:false,invite_code:'QA-APPROVED-INVITE'},site).url,site+'/games?join=QA-APPROVED-INVITE');
 assert.ok(fs.readFileSync('src/components/games/game-share-actions.tsx','utf8').includes('المشاركة هتتاح بعد اعتماد الماتش'));
 assert.ok(fs.readFileSync('src/app/games/[id]/page.tsx','utf8').includes('secureUrl: preview, type: "image/png"'));
 for(const p of ['src/components/games/create-game-dialog.tsx','src/components/community/create-game-dialog.tsx']){const source=fs.readFileSync(p,'utf8');assert.ok(source.includes('pendingApproval'));assert.ok(!source.includes('shareLink={createdGame?.inviteCode'));}
 assert.ok(fs.readFileSync('src/components/games/court-rent-info-dialog.tsx','utf8').includes('pendingApproval ? null : shareLink'));
 console.log('PASS: actual generated short URL uses shared canonical and original PNG metadata; pending, private and invalid routes are denied; matching invite still works');
})().catch(e=>{console.error(e);process.exitCode=1});
