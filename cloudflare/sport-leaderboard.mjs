// The source uses en-US ICU collation. SQLite's binary string sort changes ranks
// for mixed Arabic/Latin names. Rank in Workers, with a stable ID tie breaker.
export function rankSportLeaderboard(scores) {
  const collator = new Intl.Collator('en-US');
  const counts = new Map();
  return [...scores].sort((a,b) => collator.compare(a.sport,b.sport) ||
    b.games_played-a.games_played || collator.compare(a.name,b.name) ||
    String(a.member_id).localeCompare(String(b.member_id), 'en-US'))
    .map(row => {
      const rank = (counts.get(row.sport) ?? 0) + 1;
      counts.set(row.sport,rank);
      return {...row,rank};
    });
}
