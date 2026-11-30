// Never describe an unavailable identity service as an incorrect password.
export function loginErrorKey(error) {
  const code = error?.code;
  const status = error?.status;
  if (code === 'invalid_credentials' || code === 'INVALID_LOGIN') return 'login_error';
  if (status === 429 || code === 'TOO_MANY_ATTEMPTS') return 'login_rate_limited';
  return 'login_service_unavailable';
}
