import {createClient} from '@supabase/supabase-js';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';

const sourceURL='https://uhmcrsplprswkfbguguz.supabase.co';
const targetURL='https://hunnsvaodzptrvvdnrva.supabase.co';
const oldKey=process.env.PLAYZA_SOURCE_SERVICE_ROLE_KEY;
const newKey=process.env.PLAYZA_TARGET_SERVICE_ROLE_KEY;
if(!oldKey||!newKey||oldKey===newKey)throw new Error('MISSING_OR_INVALID_STORAGE_KEYS');
const source=createClient(sourceURL,oldKey,{auth:{persistSession:false,autoRefreshToken:false}});
const target=createClient(targetURL,newKey,{auth:{persistSession:false,autoRefreshToken:false}});
const items=JSON.parse(readFileSync(process.env.PLAYZA_STORAGE_MANIFEST,'utf8'));
if(!Array.isArray(items)||items.length!==115||items.some(o=>!o.bucket_id||!o.name))throw new Error('UNEXPECTED_STORAGE_MANIFEST');
const expected=new Map([['game-fee-receipts',114],['avatars',1]]);
for(const bucket of new Set(items.map(x=>x.bucket_id))){
 if(!expected.has(bucket))throw new Error('UNEXPECTED_BUCKET');
 if(items.filter(x=>x.bucket_id===bucket).length!==expected.get(bucket))throw new Error('UNEXPECTED_BUCKET_COUNT');
}
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const download=async(client,object)=>{
 const {data,error}=await client.storage.from(object.bucket_id).download(object.name);
 if(error||!data)throw new Error('STORAGE_DOWNLOAD_FAILED: '+String(error?.status||error?.message||'unknown').slice(0,100));
 return Buffer.from(await data.arrayBuffer());
};
let moved=0,verified=0,skipped=0;
for(const [idx,object] of items.entries()){
 const original=await download(source,object);
 // Non-destructive: validate any pre-existing target blob first.
 let existing=null;try{existing=await download(target,object)}catch{ /* target not yet populated */ }
 if(existing&&digest(existing)===digest(original)){skipped++;verified++;continue;}
 if(existing)throw new Error('DIFFERENT_DESTINATION_FILE_AT_INDEX_'+idx);
 const metadata=typeof object.metadata==='string'?JSON.parse(object.metadata):object.metadata||{};
 const mime=metadata.mimetype||'application/octet-stream';
 const {error}=await target.storage.from(object.bucket_id).upload(object.name,original,{upsert:true,contentType:mime,cacheControl:'3600'});
 if(error)throw new Error('STORAGE_UPLOAD_FAILED_AT_INDEX_'+idx+':'+String(error.status||error.message).slice(0,100));
 moved++;
 const after=await download(target,object);
 if(digest(after)!==digest(original))throw new Error('STORAGE_CHECKSUM_MISMATCH_AT_INDEX_'+idx);
 verified++;
 if((idx+1)%20===0)console.log('Verified '+(idx+1)+' files');
}
if(verified!==items.length)throw new Error('NOT_ALL_FILES_VERIFIED');
console.log('STORAGE_COMPLETE: '+JSON.stringify({total:items.length,verified,moved,alreadyCorrect:skipped}));
