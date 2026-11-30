import bcrypt from 'bcryptjs';

// Public dummy bcrypt vector; not an account credential. Unknown accounts still
// perform one password verification to avoid a cheap email-enumeration path.
const DUMMY_HASH='$2b$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy';
export async function passwordLogin(input,gateway) {
  if(typeof input.email!=='string'||typeof input.password!=='string'||
    input.email.length>254||input.password.length<1||Buffer.byteLength(input.password)>72)
    return {status:401,error:'INVALID_LOGIN'};
  const {account}=await gateway('/internal/auth/password-account',{email:input.email,ipHash:input.ipHash});
  const supported=typeof account?.password_hash==='string'&&/^\$2[aby]\$\d{2}\$/.test(account.password_hash);
  const matches=await bcrypt.compare(input.password,supported?account.password_hash:DUMMY_HASH);
  if(!account||!supported||!matches)return {status:401,error:'INVALID_LOGIN'};
  const session=await gateway('/internal/auth/session',{userId:account.id,verifiedHash:account.password_hash});
  return {status:200,session};
}
