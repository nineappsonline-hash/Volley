import {createClient} from '@supabase/supabase-js';
const url='https://hunnsvaodzptrvvdnrva.supabase.co';
const key=process.env.PLAYZA_TARGET_SERVICE_ROLE_KEY;
if(!key||key.length<40)throw Error('MISSING_TARGET_SERVICE_KEY');
const db=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
const result={};
const identities=await db.auth.admin.listUsers({page:1,perPage:1});
if(identities.error)throw Error('AUTH_ADMIN_UNAVAILABLE: '+String(identities.error.status||'unknown'));
result.authAdmin='ok';
for(const [label,table,expected] of [
 ['profiles','profiles',191],
 ['games','friendly_games',54],
 ['participants','friendly_game_participants',411],
 ['kashier','kashier_orders',58]
]){
 const {count,error}=await db.from(table).select('*',{head:true,count:'exact'});
 if(error)throw Error('DATA_API_'+label+'_FAILED: '+String(error.code||error.status||'unknown'));
 if(count!==expected)throw Error('UNEXPECTED_'+label.toUpperCase()+'_COUNT');
 result[label]=count;
}
const {data:buckets,error:bucketError}=await db.storage.listBuckets();
if(bucketError)throw Error('STORAGE_API_UNAVAILABLE: '+String(bucketError.status||'unknown'));
const names=new Set(buckets.map(b=>b.name));
if(!names.has('game-fee-receipts')||!names.has('avatars'))throw Error('REQUIRED_BUCKET_MISSING');
result.storageBuckets=buckets.length;
result.privateReceipts=!buckets.find(b=>b.name==='game-fee-receipts').public;
const settings=await fetch(url+'/auth/v1/settings',{headers:{apikey:key},signal:AbortSignal.timeout(15000)});
if(!settings.ok)throw Error('AUTH_SETTINGS_UNAVAILABLE: '+settings.status);
const auth=await settings.json();
const google=auth.external?.google??auth.external?.google_enabled??auth.google_enabled;
result.googleProvider=google===true?'enabled':google===false?'disabled':'unverified';
if(google!==true)console.log('::warning::Google provider is not verified as enabled. Configure it in new Supabase Auth settings.');
console.log('NEW_SUPABASE_SMOKE_PASS '+JSON.stringify(result));
