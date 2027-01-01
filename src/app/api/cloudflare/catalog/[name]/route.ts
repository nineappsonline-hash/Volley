import { NextResponse } from 'next/server';
import { applicationPreviewEnabled } from '@/lib/cloudflare/application-mode';
import { migratedAuthFetch } from '@/lib/cloudflare/migrated-auth';
import { RuntimeError,runtimeFailure } from '@/lib/cloudflare/server';
export const runtime='nodejs';
const allowed=new Set(['academies','sports','court-sports','public-sports','sport-settings','venues','shop','monthly-leaders']);
export async function GET(_request:Request,{params}:{params:{name:string}}){
 try {
  if(!applicationPreviewEnabled()||!allowed.has(params.name))throw new RuntimeError(404,'NOT_FOUND');
  const response=await migratedAuthFetch('/catalog/'+params.name);
  return NextResponse.json(await response.json(),{status:response.status,headers:{'cache-control':params.name==='monthly-leaders'?'no-store':'public, max-age=15'}});
 }catch(error){return runtimeFailure(error);}
}
