import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('phase-two web proxies are on the exact native server allowlist, including subscription receipt bytes',()=>{
 const source=read('src/lib/cloudflare/migrated-auth.ts');
 const routes=source.match(/if\(!\[([^\n]+?)\]\.includes\(path\)\)throw new RuntimeError\(404,'NOT_FOUND'\)/)?.[1];
 const uploads=source.match(/if\(options\.binary&&\(!\[([^\n]+?)\]\.includes\(path\)/)?.[1];
 assert.ok(routes&&uploads);
 for(const path of ['/account/family','/account/tournaments-admin','/account/platform-subscriptions','/account/academy-member','/account/admin-management','/internal/auth/register'])assert.ok(routes.includes("'"+path+"'"),path);
 assert.ok(uploads.includes("'/account/platform-subscriptions'"));
 assert.ok(!uploads.includes("'/account/family'"));
 assert.ok(!uploads.includes("'/account/tournaments-admin'"));
 assert.match(read('src/app/api/cloudflare/tournaments-admin/route.ts'),/migratedAuthFetch\('\/account\/tournaments-admin'/);
 assert.match(read('src/app/api/cloudflare/subscriptions/route.ts'),/migratedAuthFetch\('\/account\/platform-subscriptions'/);
});

test('native super-admin route serves gated admin panels instead of redirecting all tabs to wallet',()=>{const p=read('src/app/(dashboard)/admin/page.tsx');assert.match(p,/if\(applicationPreviewEnabled\(\)\)\s*\{[\s\S]*?user.role!==\"super_admin\"[\s\S]*?redirect\(\"\/dashboard\"\)[\s\S]*?return <SuperAdminDashboard/);assert.ok(read('src/components/layout/sidebar.tsx').includes('\"/dashboard/wallet\"'));});
