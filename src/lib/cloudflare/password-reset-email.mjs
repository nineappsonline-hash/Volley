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
export function resetEmailMessage(origin,token){
 if(!/^[0-9a-f]{64}$/.test(token))throw new Error('INVALID_RESET');
 const url=new URL('/cloudflare/reset-password',origin);url.searchParams.set('token',token);
 const link=url.toString(),subject='Reset your Playza password | استعادة كلمة السر';
 return {subject,text:'Use this one-time link to change your Playza password. It expires in 20 minutes. If you did not request this, ignore this email.\n'+link+'\n\nلإعادة تعيين كلمة السر، استخدم الرابط خلال 20 دقيقة. لو ما طلبتش التغيير، تجاهل الرسالة.',
 html:`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body style="margin:0;background:#f2f5f8;color:#101b2d;font:16px Arial,sans-serif"><table role="presentation" style="width:100%;background:#f2f5f8" cellpadding="16"><tr><td align="center"><table role="presentation" style="width:100%;max-width:540px;background:#fff;border-radius:18px;overflow:hidden" cellpadding="0"><tr><td style="background:#101b2d;color:#fff;padding:28px;font-weight:900;font-size:28px;letter-spacing:1px">PLAYZA<span style="display:block;font-weight:400;letter-spacing:0;font-size:13px;color:#bbd8ef;margin-top:6px">Account security</span></td></tr><tr><td style="padding:32px"><h1 style="font-size:24px;margin:0 0 16px">Reset your password</h1><p style="line-height:1.6;color:#465365">We received a request to reset your Playza password. For your security, this one-time link expires in 20 minutes.</p><p style="margin:30px 0"><a href="${link}" style="display:inline-block;background:#152e54;color:#fff;padding:16px 24px;border-radius:9px;text-decoration:none;font-weight:bold">Reset password</a></p><p style="color:#465365;font-size:14px">If you did not request this, you can safely ignore this email.</p><hr style="border:0;border-top:1px solid #e4e8ee;margin:28px 0"><div dir="rtl" style="text-align:right;line-height:1.7"><h2 style="font-size:20px">استعادة كلمة السر</h2><p style="color:#465365">اضغط على الزر لإعادة تعيين كلمة السر. الرابط صالح لمدة 20 دقيقة. لو ما طلبتش التغيير، تجاهل الرسالة.</p></div></td></tr><tr><td style="padding:20px 32px;background:#f8fafb;color:#465365;font-size:12px">Playza · Account security</td></tr></table></td></tr></table></body></html>`};
}
