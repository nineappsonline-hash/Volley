const assert=require('node:assert/strict');
const fs=require('node:fs');
const ts=require('typescript');
const path='src/lib/cloudflare/match-receipt-client.ts';
const api={};new Function('exports',ts.transpileModule(fs.readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText)(api);
const file=new File([new Uint8Array([255,216,255,1])],'receipt.jpg',{type:'image/jpeg'});
let url,body,instances=0;
class UploadXHR{
 constructor(){instances++;this.upload={};this.status=201;this.responseText='{"key":"fixture-only"}';}
 open(method,endpoint){assert.equal(method,'PUT');url=endpoint;}
 setRequestHeader(key,value){assert.equal(key,'content-type');assert.equal(value,'image/jpeg');}
 send(data){body=data;this.upload.onprogress({loaded:2,total:4,lengthComputable:true});this.upload.onload();this.onload();}
}
(async()=>{
 global.XMLHttpRequest=UploadXHR;
 const events=[];
 assert.equal(await api.uploadNativeMatchReceipt(file,'/api/cloudflare/account/match-receipt',e=>events.push(e)),'fixture-only');
 assert.equal(url,'/api/cloudflare/account/match-receipt');assert.equal(body,file);assert.equal(instances,1);
 assert.deepEqual(events,[{phase:'preparing'},{phase:'uploading',percent:0},{phase:'uploading',percent:50},{phase:'processing',percent:100}]);
 // No progress observer: keep the existing same-origin fetch path, including subscriptions.
 global.fetch=async(endpoint,opts)=>{assert.equal(endpoint,'/api/cloudflare/subscriptions');assert.equal(opts.credentials,'same-origin');assert.equal(opts.method,'PUT');assert.equal(opts.body,file);return new Response('{"key":"subscription-fixture"}',{status:201});};
 assert.equal(await api.uploadNativeSubscriptionReceipt(file),'subscription-fixture');
 assert.equal(instances,1);
 class FailedXHR extends UploadXHR{send(){this.onerror();}}
 global.XMLHttpRequest=FailedXHR;
 await assert.rejects(()=>api.uploadNativeMatchReceipt(file,'/api/cloudflare/account/match-receipt',()=>{}),/Retry without making another transfer/);
 assert.equal(instances,2);
 const ui=fs.readFileSync('src/components/games/game-share-payment.tsx','utf8');
 assert.equal((ui.match(/format\(amount\)/g)||[]).length,1);
 assert.ok(!ui.includes('game_fee_desc')&&!ui.includes('game_fee_pay'),'No duplicated amount copy, no claim that submitting receipt charges a customer.');
 assert.ok(ui.includes('aria-pressed')&&ui.includes('aria-describedby')&&ui.includes('role={uploadFailed ? "alert" : "status"}'));
 assert.ok(ui.includes('!uploadFailed')&&ui.includes('selectedFile')&&ui.includes('Use previous receipt'),'Failed replacement retains earlier receipt without accidentally submitting it.');
 assert.ok(ui.includes('same day via the original method'),'Same-day original-method refund still visible.');
 console.log('PASS: actual upload byte progress, preserved subscription endpoint, explicit retry, one amount, accessible receipt states and refund policy.');
})().catch(e=>{console.error(e);process.exitCode=1});
