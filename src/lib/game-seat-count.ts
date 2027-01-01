/** Display occupied seats for active games; keep confirmed roster counts for
 * historical results and public projections lacking reservation information.
 * Zero is a valid count: never invent an organizer booking or mark it paid.
 */
export function gameSeatCount(game: {status?:string;reserved_count?:number|null;participants_count?:number|null}) {
  const confirmed=game.participants_count??0;
  return game.status==="completed"||game.status==="cancelled" ? confirmed : game.reserved_count??confirmed;
}
