import { redirect } from 'next/navigation';
import { requireSession } from '@/lib/session';
import {applicationPreviewEnabled} from '@/lib/cloudflare/application-mode';
import {MIGRATED_AUTH_COOKIE,migratedAuthFetch} from '@/lib/cloudflare/migrated-auth';
import {cookies} from 'next/headers';
import { createClient } from '@/lib/supabase/server';
import { AcademyWorkspace } from '@/components/academy-workspace/workspace';
export const metadata={title:'Academy workspace'};
export default async function Page(){
 const {profile}=await requireSession();
 if(!profile.academy_id||!profile.is_active)redirect('/dashboard');
 if(applicationPreviewEnabled()){const token=cookies().get(MIGRATED_AUTH_COOKIE)?.value;if(!token)redirect('/login');const r=await migratedAuthFetch('/account/academy-member',{method:'POST',token,body:{action:'access'}});if(r.status===403)redirect('/dashboard');if(!r.ok)throw new Error('Could not verify academy workspace access');return <AcademyWorkspace/>;}
 const {data,error}=await createClient().rpc('academy_can',{p_academy:profile.academy_id,p_capability:'read'});
 if(error)throw new Error('Could not verify academy workspace access');
 if(!data)redirect('/dashboard');
 return <AcademyWorkspace/>;
}
