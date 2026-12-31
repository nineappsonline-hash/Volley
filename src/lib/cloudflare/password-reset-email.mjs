// Keep transport configuration separate from the reset token and never allow
// an arbitrary Host header, a foreign sender, or the provider onboarding sender.
export function resetEmailConfig(env=process.env) {
 const sender=env.PLAYZA_RESET_FROM_EMAIL||env.EMAIL_FROM;
 const key=env.RESEND_API_KEY;
 const url=new URL(env.NEXT_PUBLIC_SITE_URL||'https://playza.life');
 const validQa=env.PLAYZA_QA_WEB==='true'&&url.hostname==='playza-native-qa-web.zaitandfilter.workers.dev';
 if(!key||!sender||!/^(?:Playza\s*<)?[a-z0-9._%+-]+@(?:[a-z0-9-]+\.)*playza\.life>?$/i.test(sender)||sender.includes('<')!==sender.endsWith('>')||url.protocol!=='https:'||url.username||url.password||url.port||url.pathname!=='/'||url.search||url.hash||(env.PLAYZA_QA_WEB==='true'?!validQa:!['playza.life','www.playza.life'].includes(url.hostname)))throw new Error('EMAIL_NOT_CONFIGURED');
 return {key,sender,origin:url.origin};
}
export {resetEmailMessage} from '../../../cloudflare/runtime/password-reset-template.mjs';
