# Native platform review menu

The super-admin menu, mobile hamburger and platform overview share a single
react-query aggregate for the authenticated Cloudflare endpoint
`POST /api/cloudflare/account/admin-management`, body `{"action":"approval-counts"}`.
The native runtime checks the same verified platform-admin identity as every
other platform authority operation; no public endpoint, row contents, payer
names, phone numbers or payment references are returned.

One schema compatibility check and one D1 aggregate query produce exact
counts (no UI list caps). Every action is assigned to one queue:

| Queue | Outstanding predicate | Destination |
|---|---|---|
| Match receipts and organizer creation approvals | Pending InstaPay/e-wallet participant payer record, not sponsored guests; pending separate rent payment record | `/admin?tab=Approvals&section=payments` |
| Playza subscriptions | `receipt_status='pending'` (includes historical records requiring reconciliation) | `/admin?tab=Approvals&section=subscriptions` |
| Court listings | `approval_status='pending'` | `/admin?tab=Approvals&section=playgrounds` |
| Playground owner applications | `status='pending'` and account profile exists | `/admin?tab=Approvals&section=owners` |
| Academy registrations | `status='pending'`, registered academy and founder exist | `/admin?tab=Academies` |
| Academy training payments | `status='submitted'` | `/admin?tab=Training` |
| Shop payment review | Pending manual review or collected charge requiring reconciliation; no ordinary fulfillment | `/admin/shop?tab=orders` |
| Moderation | Open reports | `/admin?tab=Reports` |
| Refund requests | Pending approval or approved awaiting manual transfer; excludes already refunded, rejected, completed | `/admin/refunds` |
| Court payouts | Due, unpaid, payable under the same owner payout predicate | `/admin?tab=Approvals&section=payouts` |

Organizer publication approval is the organizer's receipt review, not an
additional game count; unpaid games are not ready for admin review. Guest seats
are grouped with their payer. Member renewal/registration handled by academy
staff is not a platform-admin approval. Authenticated deletion requests use
the existing inbox, whose unread indicator is distinct from approval counts.
Historical card reconciliation with no active native admin review control is
not presented as a directly actionable approval. Payment rows that cannot yet
be approved without evidence remain outstanding review work and retain their
existing blocking UI. Already approved/rejected/paid/resolved records are not
counted.

The mobile hamburger and desktop admin overview show the same sum of these
ten *disjoint* queues; per-section links do not add to this total again.
The Approvals overview directory badge sums only its five corresponding tabs.
Zero hides the badge; large counts display 99+ with the full count available
to assistive technology and the tooltip. Counts that fail to refresh show a
dash, not an invented zero or stale success.

One cached query is refetched on focus and once per minute while a native
super-admin screen is visible. Successful known approval-affecting requests
invalidate this key immediately; POST-based reads, failed mutations and
non-admin screens don't initiate polling. Pending work is prioritized ahead
of completed history in the bounded shop/training/reports admin lists.

The refund branch adds migration 0041 and page `/admin/refunds`; merge
both feature branches before deploying. The schema compatibility fallback
counts unresolved legacy cancellation rows until the new status column is
installed. The owner-payout guard is shared from owner-rentals when present.
