import test from 'node:test';
import assert from 'node:assert/strict';
import { loginErrorKey } from '../src/lib/login-errors.mjs';
test('only explicit credential rejection reports wrong password', () => {
  for (const code of ['invalid_credentials','INVALID_LOGIN']) assert.equal(loginErrorKey({code,status:401}),'login_error');
  for (const error of [{status:402},{status:503},{status:401},new TypeError('Failed to fetch'),null]) assert.equal(loginErrorKey(error),'login_service_unavailable');
});
test('login throttling has an actionable separate message', () => {
  assert.equal(loginErrorKey({status:429}),'login_rate_limited');
  assert.equal(loginErrorKey({code:'TOO_MANY_ATTEMPTS'}),'login_rate_limited');
});
