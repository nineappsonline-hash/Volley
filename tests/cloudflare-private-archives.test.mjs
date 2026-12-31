import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../cloudflare/staging-worker.mjs';

test('private archives, auth tokens and payment records are unreachable on staging', async () => {
  const env = new Proxy({}, {get() { throw new Error('Private request must not access a binding'); }});
  for (const path of [
    '/_playza_auth_users', '/_playza_auth_identities', '/_playza_migration_audit',
    '/rest/v1/_playza_auth_users', '/auth/v1/token', '/kashier_orders',
    '/v1/sports/../_playza_auth_users',
  ]) {
    for (const method of ['GET','HEAD','POST']) {
      const response = await worker.fetch(new Request(`https://staging.invalid${path}`, {method}),env);
      assert.equal(response.status, method === 'POST' ? 405 : 404);
      assert.equal(response.headers.get('cache-control'),'no-store');
      assert.deepEqual(await response.json(), {error: method === 'POST' ? 'Method not allowed' : 'Not found'});
    }
  }
});
