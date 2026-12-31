import {applicationPreviewEnabled} from '@/lib/cloudflare/application-mode';
import {migratedAuthFetch,MIGRATED_AUTH_COOKIE} from '@/lib/cloudflare/migrated-auth';
import {RuntimeError,runtimeFailure} from '@/lib/cloudflare/server';
import {NextRequest} from 'next/server';
import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const querySchema = z.string().uuid();
const noCache = { "Cache-Control": "no-store, private" };
function json(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers: noCache });
}

// Never trust a storage path supplied by the browser. Read it from the verified
// participant record after checking the logged-in user's super-admin privileges.
export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const id = querySchema.safeParse(url.searchParams.get("participantId"));
  if (!id.success) return json("Invalid participant", 400);
  if(applicationPreviewEnabled()){try{
   const token=request.cookies.get(MIGRATED_AUTH_COOKIE)?.value;if(!token)throw new RuntimeError(401,'NOT_AUTHENTICATED');
   const r=await migratedAuthFetch('/account/platform-records',{method:'POST',token,body:{action:'participant-receipt',id:id.data}});
   if(!r.ok)return NextResponse.json(await r.json(),{status:r.status,headers:noCache});
   if(url.searchParams.get('file')==='1')return new NextResponse(r.body,{status:200,headers:{...noCache,'content-type':r.headers.get('content-type')??'application/octet-stream','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'",'content-disposition':'inline'}});
   await r.body?.cancel();
   return NextResponse.json({url:'/api/platform-admin/participant-receipt?participantId='+encodeURIComponent(id.data)+'&file=1'},{headers:noCache});
  }catch(e){return runtimeFailure(e);}}


  const client = createClient();
  const { data: { user }, error: authError } = await client.auth.getUser();
  if (authError || !user) return json("Sign in again to view receipts", 401);
  const { data: permitted, error: permissionError } = await client.rpc("is_super_admin");
  if (permissionError || permitted !== true) return json("Admin access required", 403);

  try {
    const admin = createAdminClient();
    const { data: participant, error: lookupError } = await admin
      .from("friendly_game_participants")
      .select("id, pay_receipt_url, sponsor_participant_id, game_id")
      .eq("id", id.data)
      .maybeSingle();
    if (lookupError) throw lookupError;
    if (!participant) return json("Participant not found", 404);

    let path = participant.pay_receipt_url;
    if (!path && participant.sponsor_participant_id) {
      const { data: sponsor, error: sponsorError } = await admin
        .from("friendly_game_participants")
        .select("pay_receipt_url, game_id")
        .eq("id", participant.sponsor_participant_id)
        .maybeSingle();
      if (sponsorError) throw sponsorError;
      if (sponsor && sponsor.game_id === participant.game_id) path = sponsor.pay_receipt_url;
    }

    if (!path) return json("No payment receipt was uploaded for this player", 404);

    // Storage is private. Service-role access is server-side only, and the signed
    // URL is short-lived. Avoid returning the raw storage path or credentials.
    const { data, error } = await admin.storage.from("game-fee-receipts").createSignedUrl(path, 300);
    if (error || !data?.signedUrl) {
      console.warn("[admin receipt] storage signed URL failed", { participantId: id.data, code: error?.name ?? "missing_url" });
      return json("Receipt unavailable in storage. Check that the uploaded file exists in the current Supabase project.", 404);
    }
    return NextResponse.json({ url: data.signedUrl }, { headers: noCache });
  } catch (error) {
    console.error("[admin receipt] failed", { participantId: id.data, code: error instanceof Error ? error.name : "unknown" });
    return json("Could not access the receipt storage. Try again or contact the administrator.", 503);
  }
}
