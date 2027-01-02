// RFC 8291/8292 single-record Web Push using P-256, HKDF-SHA256 and aes128gcm.
// Never follow redirects or send credentials to endpoints outside the registration allowlist.
import {validatePushEndpoint,expectedMobileProject,mobileProjectConfigured} from './push-registration.mjs';
const enc=new TextEncoder();
const bytes=x=>typeof x==='string'?enc.encode(x):x;
const join=(...parts)=>{const a=new Uint8Array(parts.reduce((n,v)=>n+v.length,0));let i=0;for(const p of parts){a.set(p,i);i+=p.length}return a};
export const b64url=a=>btoa(String.fromCharCode(...new Uint8Array(a))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
export const unb64=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(s.length/4)*4,'=')),c=>c.charCodeAt(0));
const derive=async(ikm,salt,info,size)=>new Uint8Array(await crypto.subtle.deriveBits({name:'HKDF',hash:'SHA-256',salt,info},await crypto.subtle.importKey('raw',ikm,'HKDF',false,['deriveBits']),size*8));
export async function encryptWebPush(payload,p256dh,auth){
 const ua=unb64(p256dh),secret=unb64(auth),message=bytes(payload);
 if(ua.length!==65||ua[0]!==4||secret.length!==16||message.length>3993)throw new Error('INVALID_PUSH_PAYLOAD');
 const kp=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']),pub=new Uint8Array(await crypto.subtle.exportKey('raw',kp.publicKey));
 const client=await crypto.subtle.importKey('raw',ua,{name:'ECDH',namedCurve:'P-256'},false,[]),shared=new Uint8Array(await crypto.subtle.deriveBits({name:'ECDH',public:client},kp.privateKey,256));
 const ikm=await derive(shared,secret,join(bytes('WebPush: info\0'),ua,pub),32),salt=crypto.getRandomValues(new Uint8Array(16));
 const cek=await derive(ikm,salt,bytes('Content-Encoding: aes128gcm\0'),16),nonce=await derive(ikm,salt,bytes('Content-Encoding: nonce\0'),12);
 const ciphertext=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv:nonce},await crypto.subtle.importKey('raw',cek,'AES-GCM',false,['encrypt']),join(message,Uint8Array.of(2))));
 const rs=new Uint8Array(4);new DataView(rs.buffer).setUint32(0,4096);
 return join(salt,rs,Uint8Array.of(pub.length),pub,ciphertext);
}
async function jwt(header,payload,key,algorithm){const body=b64url(bytes(JSON.stringify(header)))+'.'+b64url(bytes(JSON.stringify(payload)));return body+'.'+b64url(await crypto.subtle.sign(algorithm,key,bytes(body)))}
export async function vapidAuthorization(endpoint,env,now=Date.now()){
 const pub=unb64(env.PLAYZA_VAPID_PUBLIC_KEY),d=unb64(env.PLAYZA_VAPID_PRIVATE_KEY),sub=env.PLAYZA_VAPID_SUBJECT;
 if(pub.length!==65||pub[0]!==4||d.length!==32||typeof sub!=='string'||!(/^(mailto:[^\s@]+@[^\s@]+|https:\/\/[^\s]+)$/.test(sub)))throw new Error('VAPID_CONFIG_INVALID');
 const key=await crypto.subtle.importKey('jwk',{kty:'EC',crv:'P-256',x:b64url(pub.slice(1,33)),y:b64url(pub.slice(33)),d:b64url(d),ext:true},{name:'ECDSA',namedCurve:'P-256'},false,['sign']);
 const token=await jwt({typ:'JWT',alg:'ES256'},{aud:new URL(endpoint).origin,exp:Math.floor(now/1000)+3600,sub},key,{name:'ECDSA',hash:'SHA-256'});
 return 'vapid t='+token+', k='+b64url(pub);
}
export function payloadFor(event){
 const link=typeof event.link==='string'&&/^\/(?!\/)[^\\\s\u0000-\u001f]{0,400}$/.test(event.link)?event.link:'/community';
 return {title:String(event.title).slice(0,150),body:String(event.body).slice(0,500),icon:'/favicon.png',badge:'/favicon.png',data:{url:link,type:String(event.kind).slice(0,50),notification_id:event.id}};
}
const available=(kind,env)=>kind==='web'?Boolean(env.PLAYZA_VAPID_PUBLIC_KEY&&env.PLAYZA_VAPID_PRIVATE_KEY&&env.PLAYZA_VAPID_SUBJECT):mobileProjectConfigured(env);
export const configuredPushKinds=env=>['web','mobile'].filter(k=>available(k,env));
export function pushProvider(env,fetcher=fetch,now=()=>Date.now()){
 let fcmToken=null,fcmExpires=0,fcmProject=null;
 async function access(){
  if(fcmToken&&fcmExpires>now()+60000)return fcmToken;
  if(!mobileProjectConfigured(env))throw new Error('FCM_PROJECT_MISMATCH');
  const account=JSON.parse(env.PLAYZA_FCM_SERVICE_ACCOUNT);
  if(typeof account.project_id!=='string'||!(/^[a-z][a-z0-9-]{4,62}$/.test(account.project_id))||!(/^[^\s@]+@[^\s@]+\.iam\.gserviceaccount\.com$/.test(account.client_email))||typeof account.private_key!=='string')throw new Error('FCM_CONFIG_INVALID');
  const key=await crypto.subtle.importKey('pkcs8',unb64(account.private_key.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g,'')),{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['sign']);
  const iat=Math.floor(now()/1000),assertion=await jwt({typ:'JWT',alg:'RS256'},{iss:account.client_email,scope:'https://www.googleapis.com/auth/firebase.messaging',aud:'https://oauth2.googleapis.com/token',iat,exp:iat+3600},key,'RSASSA-PKCS1-v1_5');
  const r=await fetcher('https://oauth2.googleapis.com/token',{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion})});
  if(!r.ok)throw new Error('FCM_AUTH_FAILED');
  const data=await r.json();if(typeof data.access_token!=='string'||!Number.isFinite(data.expires_in))throw new Error('FCM_AUTH_FAILED');
  fcmToken=data.access_token;fcmExpires=now()+Math.min(data.expires_in,3600)*1000;fcmProject=account.project_id;return fcmToken;
 }
 return async(kind,device,event)=>{
  const payload=payloadFor(event);
  if(kind==='web'){
   const url=validatePushEndpoint(device.endpoint),body=await encryptWebPush(JSON.stringify(payload),device.p256dh,device.auth);
   const r=await fetcher(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),headers:{'Authorization':await vapidAuthorization(url,env,now()),'Content-Encoding':'aes128gcm','Content-Type':'application/octet-stream','TTL':'900','Urgency':'normal'},body});
   return r.ok?'sent':[404,410].includes(r.status)?'invalid':'failed';
  }
  if(!mobileProjectConfigured(env)||device.firebase_project!==expectedMobileProject(env))throw new Error('FCM_PROJECT_MISMATCH');
  const token=await access(),message={token:device.token,notification:{title:payload.title,body:payload.body},data:{url:new URL(payload.data.url,'https://playza.life').href,type:payload.data.type,notification_id:payload.data.notification_id},android:{priority:'HIGH',ttl:'900s',notification:{tag:event.id,sound:'default',channel_id:'playza_updates'}},apns:{headers:{'apns-priority':'10','apns-push-type':'alert','apns-expiration':String(Math.floor(now()/1000)+900)},payload:{aps:{sound:'default'}}}};
  const r=await fetcher('https://fcm.googleapis.com/v1/projects/'+encodeURIComponent(fcmProject)+'/messages:send',{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({message})});
  if(r.ok)return 'sent';let data=null;try{data=await r.json()}catch{}return data?.error?.details?.some(d=>d.errorCode==='UNREGISTERED')?'invalid':'failed';
 };
}
