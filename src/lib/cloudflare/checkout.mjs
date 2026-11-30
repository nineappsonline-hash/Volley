import { createHmac } from 'node:crypto';

// Dedicated TEST credentials only. Never reuse the production gateway's keys or
// callbacks while validating the replacement backend.
export function runtimePaymentConfig(env=process.env) {
  const apiKey=env.PLAYZA_RUNTIME_KASHIER_API_KEY,merchantId=env.PLAYZA_RUNTIME_KASHIER_MERCHANT_ID;
  if(env.PLAYZA_RUNTIME_KASHIER_MODE!=='test'||!apiKey||!merchantId)throw new Error('RUNTIME_TEST_PAYMENTS_NOT_CONFIGURED');
  return {apiKey,merchantId,mode:'test'};
}
export function runtimeCheckoutUrl(order,origin,config) {
  if(config.mode!=='test'||order.mode!=='test'||order.currency!=='EGP'||order.status!=='pending'||!Number.isFinite(order.amount)||order.amount<=0)throw new Error('INVALID_TEST_CHECKOUT');
  const site=new URL(origin);if(site.protocol!=='https:')throw new Error('HTTPS_REQUIRED');
  const amount=Number(order.amount).toFixed(2),url=new URL('https://payments.kashier.io/');
  const values={merchantId:config.merchantId,orderId:order.id,mode:'test',amount,currency:'EGP',
    hash:createHmac('sha256',config.apiKey).update(`/?payment=${config.merchantId}.${order.id}.${amount}.EGP`).digest('hex'),
    merchantRedirect:new URL('/migration-preview?order='+encodeURIComponent(order.id),site).toString(),
    serverWebhook:new URL('/api/cloudflare/payments/webhook',site).toString(),allowedMethods:'card',display:'en',failureRedirect:'true'};
  for(const [key,value] of Object.entries(values))url.searchParams.set(key,value);
  return url.toString();
}
