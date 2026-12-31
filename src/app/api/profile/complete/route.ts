import { cookies } from 'next/headers';
import { applicationPreviewEnabled } from '@/lib/cloudflare/application-mode';
import { MIGRATED_AUTH_COOKIE,migratedAuthFetch } from '@/lib/cloudflare/migrated-auth';
import { requireSameOrigin,runtimeFailure,RuntimeError } from '@/lib/cloudflare/server';
import { readJson } from '../../../../../cloudflare/runtime/security.mjs';
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export async function POST(request: Request) {
  try {
    if(applicationPreviewEnabled()) {
      try {
        requireSameOrigin(request);
        const token=cookies().get(MIGRATED_AUTH_COOKIE)?.value;
        if(!token)throw new RuntimeError(401,'NOT_AUTHENTICATED');
        const response=await migratedAuthFetch('/account/complete',{method:'POST',body:await readJson(request),token});
        return NextResponse.json(await response.json(),{status:response.status,headers:{'cache-control':'no-store'}});
      }catch(error){return runtimeFailure(error);}
    }
    const supabase = createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });

    const body = await request.json().catch(() => null);
    const phone = typeof body?.phone === "string" ? body.phone.trim() : "";
    const gender = body?.gender;
    const birthDate = body?.birth_date;
    if (!/^\+?[0-9\s()-]{8,20}$/.test(phone) || !["male", "female"].includes(gender) ||
        typeof birthDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) {
      return NextResponse.json({ error: "Please check your phone, gender and date of birth." }, { status: 400 });
    }
    const birth = new Date(birthDate + "T00:00:00Z");
    if (Number.isNaN(birth.getTime()) || birth.toISOString().slice(0, 10) !== birthDate ||
        birth.getTime() > Date.now() || birth.getUTCFullYear() < 1900) {
      return NextResponse.json({ error: "Please enter a valid date of birth." }, { status: 400 });
    }

    // The authenticated user ID comes from Supabase Auth, never from the request body.
    const admin = createAdminClient();
    const { data: profile, error: lookupError } = await admin.from("profiles")
      .select("id, role").eq("id", user.id).maybeSingle();
    if (lookupError) {
      console.error("Complete profile lookup failed", lookupError.code, lookupError.message);
      return NextResponse.json({ error: "Unable to load your profile." }, { status: 500 });
    }
    // OAuth accounts can exist in Auth without a matching public.profiles row.
    // Restore only genuine member accounts; never manufacture an admin profile.
    if (!profile) {
      if (user.app_metadata?.role && user.app_metadata.role !== "member") {
        return NextResponse.json({ error: "This account requires administrator support." }, { status: 403 });
      }
      const name = String(user.user_metadata?.name || user.user_metadata?.full_name || user.email?.split("@")[0] || "Player").slice(0, 100);
      const { error: createError } = await admin.from("profiles").insert({
        id: user.id, email: user.email, role: "member", name,
        phone, gender, birth_date: birthDate, join_date: new Date().toISOString().slice(0, 10),
        is_active: true,
      });
      if (createError && createError.code !== "23505") {
        console.error("Complete profile creation failed", createError.code, createError.message);
        return NextResponse.json({ error: "Couldn't create your profile. Please try again." }, { status: 500 });
      }
    } else if (profile.role !== "member") {
      return NextResponse.json({ error: "Profile completion is only for members." }, { status: 403 });
    }

    const { data: updated, error } = await admin.from("profiles")
      .update({ phone, gender, birth_date: birthDate })
      .eq("id", user.id).select("id, phone, gender, birth_date").maybeSingle();
    if (error || !updated?.phone || !updated.gender || !updated.birth_date) {
      console.error("Complete profile update failed", error?.code, error?.message);
      return NextResponse.json({ error: "Couldn't save your profile. Please try again." }, { status: 500 });
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Complete profile request failed", error);
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
}
