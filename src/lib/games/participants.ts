/** Attendance and financial settlement are distinct for the trusted organizer.
 * The optional server-computed flag is only present for that account's published games.
 */
type RosterParticipant = { is_waitlisted?: boolean | null; pay_status?: string | null; organizer_auto_confirmed?: boolean | null };
export function isConfirmedParticipant(p: RosterParticipant) {
  return !p.is_waitlisted && (p.pay_status === "approved" || (p.organizer_auto_confirmed === true && (p.pay_status === "unpaid" || p.pay_status === "pending")));
}
export function splitGameParticipants<T extends RosterParticipant>(participants: readonly T[]) {
  return {
    confirmed: participants.filter(isConfirmedParticipant),
    awaitingPayment: participants.filter(p => !p.is_waitlisted && !isConfirmedParticipant(p)),
    waitlisted: participants.filter(p => p.is_waitlisted),
  };
}
