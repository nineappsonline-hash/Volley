import 'server-only';
import {createHmac,randomBytes} from 'node:crypto';
import {NextRequest} from 'next/server';
import {RuntimeError} from './server';
export const COURT_DRAFT_COOKIE='__Host-playza-court-draft';
export function courtDraft(request:NextRequest,create=false){
 const key=process.env.PLAYZA_MIGRATED_AUTH_SERVICE_KEY;if(!key||key.length<32)throw new RuntimeError(503,'RUNTIME_NOT_CONFIGURED');
 const old=request.cookies.get(COURT_DRAFT_COOKIE)?.value;
 const token=old&&/^[0-9a-f]{64}$/.test(old)?old:create?randomBytes(32).toString('hex'):null;
 return {token,hash:token?createHmac('sha256',key).update('court-draft:'+token).digest('hex'):null,ip:createHmac('sha256',key).update('court-photo:'+ (request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()||'unknown')).digest('hex')};
}
