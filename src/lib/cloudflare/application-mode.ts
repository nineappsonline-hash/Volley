// Kept separate from server-only modules so Edge middleware can share the gate.
export function applicationPreviewEnabled(env=process.env){
  return env.VERCEL_ENV!=='production' && env.PLAYZA_RUNTIME_ENABLED==='true' && env.PLAYZA_MIGRATED_AUTH_ENABLED==='true' && env.PLAYZA_APPLICATION_PREVIEW_ENABLED==='true';
}

// Deliberately disabled outside a separately provisioned, isolated D1 preview.
export function walletPreviewEnabled(env=process.env){
  return applicationPreviewEnabled(env)&&env.PLAYZA_WALLET_PREVIEW_ENABLED==='true';
}

export function nativeMatchEnabled(env=process.env){return walletPreviewEnabled(env)&&env.PLAYZA_NATIVE_MATCH_ENABLED==='true';}
