import {applicationPreviewEnabled} from '@/lib/cloudflare/application-mode';
import {migratedAuthFetch} from '@/lib/cloudflare/migrated-auth';
import {courtDraft,COURT_DRAFT_COOKIE} from '@/lib/cloudflare/court-draft';
import {requireSameOrigin,runtimeFailure,RuntimeError} from '@/lib/cloudflare/server';
import {boundedBytes} from '../../../../../cloudflare/runtime/security.mjs';
import { createHmac, randomUUID } from "node:crypto";
import { NextRequest,NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";

const MAX_BYTES = 4 * 1024 * 1024;
export async function GET(request:NextRequest){try{
 if(!applicationPreviewEnabled())throw new RuntimeError(404,'NOT_FOUND');
 const {hash}=courtDraft(request);if(!hash)throw new RuntimeError(404,'NOT_FOUND');
 const r=await migratedAuthFetch('/public/venue-draft-photo',{method:'POST',body:{draftHash:hash,id:request.nextUrl.searchParams.get('id')}});
 return new NextResponse(r.body,{status:r.status,headers:{'content-type':r.headers.get('content-type')??'application/json','cache-control':'private, no-store','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'"}});
}catch(e){return runtimeFailure(e)}}
export async function POST(request: NextRequest) {
 if(applicationPreviewEnabled()){try{
  requireSameOrigin(request);const type=request.headers.get('content-type')??'';if(!type.startsWith('multipart/form-data;'))throw new RuntimeError(415,'FORM_REQUIRED');
  const bytes=await boundedBytes(request,MAX_BYTES+16384),form=await new Response(bytes,{headers:{'content-type':type}}).formData(),file=form.get('file');
  if(!file||typeof file==='string'||file.size<=0||file.size>MAX_BYTES)throw new RuntimeError(400,'IMAGE_REQUIRED');
  const d=courtDraft(request,true),r=await migratedAuthFetch('/public/venue-draft-photo',{method:'PUT',binary:new Uint8Array(await file.arrayBuffer()),contentType:'application/octet-stream',draftHash:d.hash!,uploadIp:d.ip});
  const result=await r.json();if(!r.ok)return NextResponse.json(result,{status:r.status});
  const url=new URL('/api/court-signup/photos',request.url);url.searchParams.set('id',result.id);
  const response=NextResponse.json({url:url.toString()},{headers:{'cache-control':'no-store'}});
  response.cookies.set(COURT_DRAFT_COOKIE,d.token!,{httpOnly:true,secure:true,sameSite:'lax',path:'/',maxAge:86400});return response;
 }catch(e){return runtimeFailure(e);}}

  if (request.headers.get("origin") !== new URL(request.url).origin) return NextResponse.json({ error: "Invalid upload origin" }, { status: 403 });
  if (!request.headers.get("content-type")?.startsWith("multipart/form-data;") || Number(request.headers.get("content-length") || 0) > MAX_BYTES + 16384) return NextResponse.json({ error: "Choose an image under 4 MB" }, { status: 413 });
  try {
    const reader = request.body?.getReader(); if (!reader) return NextResponse.json({ error: "An image is required" }, { status: 400 });
    const chunks: Uint8Array[] = []; let total = 0;
    while (true) { const { done, value } = await reader.read(); if (done) break; total += value.byteLength;
      if (total > MAX_BYTES + 16384) { await reader.cancel(); return NextResponse.json({ error: "Choose an image under 4 MB" }, { status: 413 }); }
      chunks.push(value);
    }
    const bytes = Buffer.concat(chunks);
    const form = await new Response(bytes, { headers: { "content-type": request.headers.get("content-type")! } }).formData();
    const file = form.get("file");
    if (!file || typeof file === "string" || file.size === 0 || file.size > MAX_BYTES) return NextResponse.json({ error: "Choose an image under 4 MB" }, { status: 400 });
    const data = Buffer.from(await file.arrayBuffer());
    const type = data.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) ? { mime: "image/png", ext: "png" }
      : data[0] === 255 && data[1] === 216 && data[2] === 255 ? { mime: "image/jpeg", ext: "jpg" }
      : data.subarray(0,4).toString() === "RIFF" && data.subarray(8,12).toString() === "WEBP" ? { mime: "image/webp", ext: "webp" } : null;
    if (!type) return NextResponse.json({ error: "Choose a JPG, PNG or WebP image" }, { status: 400 });
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY; if (!key) throw new Error("Upload configuration missing");
    const fingerprint = createHmac("sha256", key).update(request.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown").digest("hex");
    const client = createAdminClient();
    const reservation = await client.rpc("reserve_court_signup_photo", { p_fingerprint: fingerprint });
    if (reservation.error) return NextResponse.json({ error: "Upload limit reached. Please try again later." }, { status: 429 });
    const path = `venues/signup/${randomUUID()}.${type.ext}`;
    const { error } = await client.storage.from("venue-photos").upload(path, data, { contentType: type.mime, upsert: false });
    if (error) throw error;
    return NextResponse.json({ url: client.storage.from("venue-photos").getPublicUrl(path).data.publicUrl });
  } catch { return NextResponse.json({ error: "Could not upload the court photo. Please try again." }, { status: 500 }); }
}
