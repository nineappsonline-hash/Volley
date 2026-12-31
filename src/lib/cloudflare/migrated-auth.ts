import 'server-only';
import { RuntimeError, runtimeEnabled } from './server';
export const MIGRATED_GOOGLE_STATE_COOKIE='__Host-playza-migrated-google-state';
export const MIGRATED_AUTH_COOKIE='__Host-playza-auth-preview';
export function migratedAuthEnabled(){return runtimeEnabled() && process.env.PLAYZA_MIGRATED_AUTH_ENABLED==='true';}
export async function migratedAuthFetch(path:string,options:{method?:string;body?:unknown;token?:string;binary?:Uint8Array;contentType?:string;query?:string}={}) {
  if(!migratedAuthEnabled())throw new RuntimeError(404,'NOT_FOUND');
  const raw=process.env.PLAYZA_MIGRATED_AUTH_URL,key=process.env.PLAYZA_MIGRATED_AUTH_SERVICE_KEY;
  if(!raw||!key||!/^[0-9a-f]{64,}$/.test(key))throw new RuntimeError(503,'RUNTIME_NOT_CONFIGURED');
  const base=new URL(raw);
  if(base.protocol!=='https:'||!base.hostname.endsWith('.workers.dev')||base.pathname!=='/'||base.search||base.hash||base.username||base.password)throw new RuntimeError(503,'RUNTIME_NOT_CONFIGURED');
  if(!['/internal/payments/settle','/internal/auth/register','/internal/auth/reset-request','/internal/auth/reset-confirm','/internal/auth/password-account','/internal/auth/session','/internal/auth/google-session','/session','/logout','/account/complete','/account/context','/account/games','/account/my-games','/account/profile','/account/username','/account/notifications','/account/notifications-read','/account/game-alerts','/account/academy','/account/venues','/account/admin-stats','/account/admin-orders','/account/games/join','/account/games/leave','/account/checkout','/account/wallet','/account/wallet-book','/account/wallet-cancel-request','/account/wallet-refunds','/account/wallet-refund-claim','/account/wallet-refund','/account/match-create','/account/match-quote','/account/match-rent-quote','/account/match-rent','/account/match-book','/account/match-pay','/account/match-leave','/account/match-receipt','/account/match-review','/account/match-admin','/account/match-admin-remove','/account/match-admin-add','/account/match-cancel','/account/member-roster','/account/member-session-costs','/account/history','/catalog/academies','/catalog/sports','/catalog/public-sports','/catalog/sport-settings','/catalog/venues','/public/details','/catalog/shop','/account/game-chat','/account/moderation','/account/academy-member','/account/training-media','/public/training-media','/account/shop','/account/owner-rentals','/account/owner-payouts','/public/shop-photo','/account/shop-photo','/guest/shop','/account/shop-receipt','/guest/shop-receipt','/account/community','/account/community-avatar','/public/games','/public/media','/public/roster-avatar','/account/roster','/account/avatar-read','/account/avatar'].includes(path))throw new RuntimeError(404,'NOT_FOUND');
  if(options.binary&&(!['/account/avatar','/account/match-receipt','/account/game-chat','/account/training-media','/account/shop-receipt','/guest/shop-receipt','/account/shop-photo'].includes(path)||options.method!=='PUT'))throw new RuntimeError(400,'INVALID_UPLOAD');
  if(options.query&&!((path==='/account/match-receipt'&&options.query.startsWith('?key='))||(path==='/account/training-media'&&/^\?academyId=[a-f0-9-]{36}$/i.test(options.query))||(path==='/account/shop-photo'&&/^\?productId=[a-f0-9-]{36}$/i.test(options.query))))throw new RuntimeError(400,'INVALID_QUERY');
  try{return await fetch(new URL(path+(options.query??''),base),{method:options.method??'GET',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000),headers:{'x-playza-service-key':key,...(options.token?{'x-playza-session':options.token}:{}),...(options.binary?{'content-type':options.contentType??'application/octet-stream'}:options.body?{'content-type':'application/json'}:{})},...(options.binary?{body:Buffer.from(options.binary)}:options.body?{body:JSON.stringify(options.body)}:{})});}
  catch{throw new RuntimeError(503,'RUNTIME_UNAVAILABLE');}
}
export async function migratedAuthCall(path:string,body:unknown){
  const response=await migratedAuthFetch(path,{method:'POST',body});const data=await response.json();
  if(!response.ok)throw new RuntimeError(response.status,data.error??'RUNTIME_UNAVAILABLE');return data;
}
