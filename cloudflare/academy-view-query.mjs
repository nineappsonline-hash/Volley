/**
 * These two Postgres views depend on auth.uid(). SQLite has no per-request auth
 * context. Call only after session verification, using the verified user ID.
 * Never accept a user/academy ID from a request body as the authorization scope.
 */
export function academyViewQuery(view, verifiedUserId) {
  if (typeof verifiedUserId !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(verifiedUserId)) {
    throw new Error('Verified user ID required');
  }
  const scope = 'SELECT academy_id FROM profiles WHERE id = ? AND is_active = 1';
  if (view === 'member_roster') {
    return {
      sql: `SELECT id, name FROM profiles WHERE role = 'member' AND is_active = 1 AND academy_id = (${scope})`,
      params: [verifiedUserId],
    };
  }
  if (view === 'member_session_costs') {
    return {
      sql: `SELECT month, year, cost_per_session FROM monthly_costs WHERE academy_id = (${scope})`,
      params: [verifiedUserId],
    };
  }
  throw new Error('Unsupported academy view');
}
