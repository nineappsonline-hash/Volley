import 'server-only';
import { cookies } from 'next/headers';
import { MIGRATED_AUTH_COOKIE,migratedAuthFetch } from './migrated-auth';
import { RuntimeError } from './server';
export async function applicationSession(){
 const token=cookies().get(MIGRATED_AUTH_COOKIE)?.value;if(!token)return null;
 const response=await migratedAuthFetch('/session',{token});
 if(response.status===401||response.status===403)return null;
 if(!response.ok)throw new RuntimeError(503,'RUNTIME_UNAVAILABLE');
 return response.json();
}
