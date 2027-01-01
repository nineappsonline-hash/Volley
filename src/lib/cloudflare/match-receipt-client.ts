"use client";
const MAX=5*1024*1024;
const types=new Set(['image/jpeg','image/png','image/webp']);
export async function uploadNativeMatchReceipt(file:File,endpoint:"/api/cloudflare/account/match-receipt"|"/api/cloudflare/subscriptions"="/api/cloudflare/account/match-receipt"):Promise<string>{
 let blob:Blob=file;
 // Preserve ordinary images as supplied. For oversized or browser-decodable
 // other formats, convert locally; never upload a large opaque unsupported file.
 if(file.size>MAX||!types.has(file.type)){
  let bitmap:ImageBitmap;
  try{bitmap=await createImageBitmap(file);}catch{throw new Error("Choose JPEG, PNG or WebP receipt under 5 MB.");}
  try{
   const canvas=document.createElement('canvas'),scale=Math.min(1,1800/Math.max(bitmap.width,bitmap.height));canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
   const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Image conversion unavailable.');
   ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
   const converted=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/jpeg',.9));if(!converted)throw new Error('Image conversion unavailable.');blob=converted;
  }finally{bitmap.close();}
 }
 if(blob.size>MAX||!types.has(blob.type))throw new Error('Receipt must be a supported image under 5 MB.');
 const response=await fetch(endpoint,{method:'PUT',credentials:'same-origin',headers:{'content-type':blob.type},body:blob,cache:'no-store'});
 const result=await response.json().catch(()=>({}));if(!response.ok||typeof result.key!=='string')throw new Error(result.error??'Receipt upload failed. Retry without making another transfer.');
 return result.key;
}

export const uploadNativeSubscriptionReceipt=(file:File)=>uploadNativeMatchReceipt(file,"/api/cloudflare/subscriptions");
