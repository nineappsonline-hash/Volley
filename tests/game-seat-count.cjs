const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),ts=require('typescript'),React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');let lang='en';
const styles=new Proxy({}, {get:(_,key)=>String(key)}),cache=new Map();
const mocks={'next/link':{default:({children,...p})=>React.createElement('a',p,children)},'next/image':{default:()=>null},'@/lib/i18n':{useI18n:()=>({lang,t:k=>k})},'@/lib/constants':{formatMoney:n=>'EGP '+n,formatTime12h:v=>v},'@/lib/game-costs':{gameBookingPayment:()=>null},'@/lib/analytics/events':{trackView(){}},'./game-share-actions':{GameShareActions:({game})=>React.createElement('span',{'data-share-confirmed':game.joined})},'./game-card-background':{GameCardBackground:()=>null}};
function load(file){file=path.resolve(file);if(cache.has(file))return cache.get(file);if(file.endsWith('.css'))return {default:styles};const exports={};cache.set(file,exports);new Function('require','exports',ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,jsx:ts.JsxEmit.ReactJSX}}).outputText)(id=>{if(id in mocks)return mocks[id];const b=id.startsWith('@/')?path.resolve('src',id.slice(2)):id.startsWith('.')?path.resolve(path.dirname(file),id):null;if(b){const f=['','.tsx','.ts','.css'].map(x=>b+x).find(x=>fs.existsSync(x)&&fs.statSync(x).isFile());if(f)return load(f)}return require(id)},exports);return exports}
const {GameCardShell}=load('src/components/games/game-card-shell.tsx'),{gameSeatCount}=load('src/lib/game-seat-count.ts');
const game={id:'qa',title:'Friday Volleyball mix game',sport:'Volleyball',game_date:'2027-01-01',start_time:'20:00',duration_hours:2,status:'open',max_players:18,participants_count:0,reserved_count:1,share_price:100,is_public:true,creation_payment_approved:false,participants:[],confirmed_roster:[]};
assert.equal(gameSeatCount(game),1);assert.equal(gameSeatCount({...game,reserved_count:0}),0);assert.equal(gameSeatCount({...game,status:'cancelled'}),0);assert.equal(gameSeatCount({participants_count:3}),3);
for(lang of ['en','ar'])for(const layout of ['list','card','cinematic']){
 const html=renderToStaticMarkup(React.createElement(GameCardShell,{layout,game,joined:true}));
 assert.ok(html.includes('1/18'),layout+lang);assert.ok(html.includes(lang==='ar'?'17 أماكن متاحة':'17 spots left'),layout+lang);assert.ok(!html.includes('0/18'));assert.ok(html.includes('data-share-confirmed="0"'));assert.ok(!html.includes('Booking confirmed'));
}
console.log('PASS: EN/AR card, list and cinematic display one reserved organizer, 17 spots left, zero confirmed; sharing count remains confirmed');
const {isConfirmedParticipant,splitGameParticipants}=load('src/lib/games/participants.ts');
const roster=[{id:'trusted',role:'organizer',pay_status:'unpaid',organizer_auto_confirmed:true,share_amount:100,is_waitlisted:false},
 {id:'paid',role:'player',pay_status:'approved',share_amount:100,is_waitlisted:false},
 {id:'pending',role:'player',pay_status:'pending',share_amount:100,is_waitlisted:false},
 {id:'waitlist',pay_status:'unpaid',organizer_auto_confirmed:true,is_waitlisted:true}];
const groups=splitGameParticipants(roster);
assert.deepEqual(groups.confirmed.map(p=>p.id),['trusted','paid']);assert.deepEqual(groups.awaitingPayment.map(p=>p.id),['pending']);assert.equal(groups.waitlisted.length,1);assert.equal(roster[0].pay_status,'unpaid');assert.equal(isConfirmedParticipant({...roster[0],pay_status:'rejected'}),false);
const admin=fs.readFileSync('src/components/super-admin/platform-records.tsx','utf8');
assert.match(admin,/approved = participants\.filter\(isConfirmedParticipant\)/);assert.match(admin,/pending = participants\.filter\(p => !isConfirmedParticipant\(p\)/);assert.match(admin,/Confirmed organizer/);assert.match(admin,/Payment unpaid/);
for(lang of ['en','ar']){
 const html=renderToStaticMarkup(React.createElement(GameCardShell,{game:{...game,creation_payment_approved:true,participants_count:2,reserved_count:3},joined:true,paymentPending:!isConfirmedParticipant(roster[0])}));
 assert.ok(html.includes('3/18'));assert.ok(html.includes('data-share-confirmed="2"'));assert.ok(!html.includes('Awaiting payment approval'));assert.ok(!html.includes('بانتظار اعتماد الدفع'));
}
console.log('PASS: trusted organizer in confirmed roster and sharing count, payment untouched, pending member remains pending');
