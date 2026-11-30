// Kept separate from server-only modules so Edge middleware can share the gate.
export function applicationPreviewEnabled(env=process.env){
  return env.VERCEL_ENV!=='production' && env.PLAYZA_RUNTIME_ENABLED==='true' && env.PLAYZA_MIGRATED_AUTH_ENABLED==='true' && env.PLAYZA_APPLICATION_PREVIEW_ENABLED==='true';
}
