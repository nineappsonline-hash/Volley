const assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript'),React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
const path='src/components/super-admin/native-payment-approvals.tsx';
let lang='en',query;
const mockButton=({children,...p})=>React.createElement('button',p,children);
const passthrough=({children})=>React.createElement('div',null,children);
const applicationRequest=()=>{throw Error('SSR must not send requests')};
const mocks={'@/lib/cloudflare/application-client':{applicationRequest},'@/lib/i18n':{useI18n:()=>({lang})},'@tanstack/react-query':{useQuery:o=>{assert.deepEqual(o.queryKey,['native-payment-approvals']);return query}},'@/components/ui/button':{Button:mockButton},'@/components/ui/dialog':{Dialog:({open,children})=>open?React.createElement('div',null,children):null,DialogContent:passthrough,DialogDescription:passthrough,DialogTitle:passthrough}};
const out={};new Function('require','exports',ts.transpileModule(fs.readFileSync(path,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText)(id=>mocks[id]??require(id),out);
const render=()=>renderToStaticMarkup(React.createElement(out.NativePaymentApprovals));
const p={participantId:'payer',title:'QA Match',playerName:'QA Player',kind:'organizer',method:'instapay',receiptKey:'qa/private',amountPiastres:10000,players:1,reviewable:true};
for(lang of ['en','ar']){
 query={isSuccess:true,data:{payments:[p,{...p,participantId:'blocked',playerName:'Blocked Player',receiptKey:null,reviewable:false,blocker:'OWN_RECEIPT_REQUIRED'}],history:[]},refetch(){}};
 const html=render();assert.ok(html.includes('QA Player'));assert.ok(html.includes('QA Match'));assert.ok(html.includes('OWN_RECEIPT_REQUIRED'));assert.ok(!html.includes('qa/private'));assert.equal((html.match(/<button[^>]*>.*?<\/button>/g)||[]).filter(x=>x.includes(lang==='ar'?'اعتماد':'Approve')).length,1);
 query={isSuccess:true,data:{payments:[],history:[]}};assert.ok(render().includes(lang==='ar'?'مفيش مدفوعات قيد المراجعة':'No payments awaiting review'));
 query={isError:true};assert.ok(render().includes('role="alert"'));assert.ok(!render().includes(lang==='ar'?'مفيش مدفوعات قيد المراجعة':'No payments awaiting review'));
}
assert.match(fs.readFileSync('src/components/super-admin/approvals-page.tsx','utf8'),/cloudflare \? <NativePaymentApprovals \/> : <PaymentApprovals \/>/);
console.log('PASS: native approvals routing, pending and blocked rows, bilingual empty/error states; no legacy requests');
