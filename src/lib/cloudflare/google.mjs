import { OAuth2Client,CodeChallengeMethod } from 'google-auth-library';
import { createHmac,randomBytes,timingSafeEqual,createHash } from 'node:crypto';

export const GOOGLE_STATE_COOKIE='__Host-playza-google-state';
export function googleConfig(origin,env=process.env) {
  const clientId=env.PLAYZA_RUNTIME_GOOGLE_CLIENT_ID,clientSecret=env.PLAYZA_RUNTIME_GOOGLE_CLIENT_SECRET,stateSecret=env.PLAYZA_RUNTIME_SERVICE_KEY;
  if(!clientId?.endsWith('.apps.googleusercontent.com')||!clientSecret||!stateSecret||stateSecret.length<32)throw new Error('GOOGLE_NOT_CONFIGURED');
  if(new URL(origin).protocol!=='https:')throw new Error('HTTPS_REQUIRED');
  return {clientId,clientSecret,stateSecret,redirectURI:new URL('/api/cloudflare/google/callback',origin).toString()};
}
export function signGoogleState(payload,secret) {
  const encoded=Buffer.from(JSON.stringify(payload)).toString('base64url');
  return encoded+'.'+createHmac('sha256',secret).update('playza-google-state:'+encoded).digest('base64url');
}
export function readGoogleState(cookie,state,secret) {
  if(typeof cookie!=='string'||cookie.length>4096||typeof state!=='string'||state.length>200)return null;
  const parts=cookie.split('.');if(parts.length!==2)return null;
  const expected=createHmac('sha256',secret).update('playza-google-state:'+parts[0]).digest(),received=Buffer.from(parts[1],'base64url');
  if(received.length!==expected.length||!timingSafeEqual(received,expected))return null;
  try{
    const value=JSON.parse(Buffer.from(parts[0],'base64url').toString());
    const a=createHash('sha256').update(String(value.state)).digest(),b=createHash('sha256').update(state).digest();
    if(!timingSafeEqual(a,b)||!Number.isFinite(value.expiresAt)||value.expiresAt<=Date.now()||value.expiresAt>Date.now()+600000||typeof value.verifier!=='string'||typeof value.nonce!=='string')return null;
    return value;
  }catch{return null;}
}
export async function googleAuthorization(config,{next}={}) {
  const client=new OAuth2Client(config.clientId,config.clientSecret,config.redirectURI);
  const {codeVerifier,codeChallenge}=await client.generateCodeVerifierAsync();
  const payload={state:randomBytes(32).toString('base64url'),nonce:randomBytes(32).toString('base64url'),verifier:codeVerifier,expiresAt:Date.now()+600000,...(typeof next==='string'?{next}:{})};
  const url=client.generateAuthUrl({scope:['openid','email','profile'],state:payload.state,nonce:payload.nonce,code_challenge:codeChallenge,code_challenge_method:CodeChallengeMethod.S256,prompt:'select_account'});
  return {url,cookie:signGoogleState(payload,config.stateSecret)};
}
export async function verifiedGoogleIdentity(idToken,clientId,nonce,client=new OAuth2Client()) {
  const ticket=await client.verifyIdToken({idToken,audience:clientId});
  const claims=ticket.getPayload();
  if(!claims||!['https://accounts.google.com','accounts.google.com'].includes(claims.iss)||claims.aud!==clientId||claims.email_verified!==true||
    typeof claims.email!=='string'||claims.email.length>254||typeof claims.sub!=='string'||!claims.sub||claims.sub.length>255||typeof claims.nonce!=='string')throw new Error('INVALID_GOOGLE_IDENTITY');
  if(!timingSafeEqual(createHash('sha256').update(claims.nonce).digest(),createHash('sha256').update(nonce).digest()))throw new Error('INVALID_GOOGLE_NONCE');
  return {subject:claims.sub,email:claims.email,emailVerified:true,...(typeof claims.name==='string'?{name:claims.name.slice(0,100)}:{})};
}
export async function exchangeGoogleCode(code,state,config) {
  const client=new OAuth2Client(config.clientId,config.clientSecret,config.redirectURI);
  const {tokens}=await client.getToken({code,codeVerifier:state.verifier});
  if(!tokens.id_token)throw new Error('INVALID_GOOGLE_IDENTITY');
  return verifiedGoogleIdentity(tokens.id_token,config.clientId,state.nonce,client);
}
