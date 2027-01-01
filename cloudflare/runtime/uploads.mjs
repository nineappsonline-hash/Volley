import { ApiError, boundedBytes, isPlatformAdmin, sha256 } from './security.mjs';

function imageType(bytes) {
  if(bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff)return ['image/jpeg','jpg'];
  if(Buffer.from(bytes.slice(0,8)).equals(Buffer.from([137,80,78,71,13,10,26,10])))return ['image/png','png'];
  if(Buffer.from(bytes.slice(0,4)).toString()==='RIFF'&&Buffer.from(bytes.slice(8,12)).toString()==='WEBP')return ['image/webp','webp'];
  throw new ApiError(415,'IMAGE_REQUIRED');
}
export async function uploadReceipt(db,bucket,account,request,purpose="game-fee-receipts") {
  if(!["game-fee-receipts","subscription-receipts"].includes(purpose))throw new ApiError(400,"INVALID_RECEIPT_PURPOSE");
  const bytes=await boundedBytes(request,5*1024*1024),[type,extension]=imageType(bytes);
  const key=`runtime/${purpose}/${account.id}/${crypto.randomUUID()}.${extension}`;
  await bucket.put(key,bytes,{httpMetadata:{contentType:type,cacheControl:'private, no-store'},customMetadata:{ownerId:account.id}});
  try{
    await db.batch([db.prepare('INSERT INTO playza_runtime_uploads(object_key,owner_id,content_type,byte_length,created_at) VALUES (?,?,?,?,?)').bind(key,account.id,type,bytes.length,new Date().toISOString()),db.prepare('INSERT INTO playza_runtime_receipt_hashes(object_key,owner_id,sha256) VALUES (?,?,?)').bind(key,account.id,await sha256(bytes))]);
  }catch(error){await bucket.delete(key);throw error;}
  return {key,byteLength:bytes.length,contentType:type};
}
export async function downloadReceipt(db,bucket,account,key) {
  const metadata=await db.prepare('SELECT * FROM playza_runtime_uploads WHERE object_key=?').bind(key).first();
  if(!metadata||(metadata.owner_id!==account.id&&!isPlatformAdmin(account)))throw new ApiError(404,'NOT_FOUND');
  const object=await bucket.get(key);if(!object)throw new ApiError(404,'NOT_FOUND');
  return new Response(object.body,{headers:{'content-type':metadata.content_type,'cache-control':'private, no-store','x-content-type-options':'nosniff','content-disposition':'attachment; filename="receipt"'}});
}
