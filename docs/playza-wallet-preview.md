# Refund and wallet preview, 31 December 2026

This feature is built against `migration/cloudflare-complete-data` (D1 runtime), **not the live production branch**. It cannot be enabled against the legacy Supabase-backed site or with a new empty D1 database. This feature intentionally leaves all existing production bookings, authentication, payments, and balance records untouched.

## Flow
- Profile → Playza Wallet (gated): own available EGP balance and immutable credit/debit history; own upcoming verified paid bookings and a cancellation request with the existing ≥24-hour self-service window. Creating the request does not release the seat or issue money.
- Wallet can pay the full current price of an upcoming public match. User confirms the price; server checks current amount, profile, seat availability, booking eligibility and sufficient balance. If the balance cannot cover the complete booking it remains available for a later game. The runtime supports exact sponsored guest groups, but the preview page books one member at a time.
- Admin wallet panel lists eligible upcoming approved payments, customer cancellation requests, and refund audit. Admin must verify actual incoming funds and enter the original transaction/reconciliation reference. Server computes the refund from the approved participant group, never from the client amount.
- Wallet credit and cancellation happen in one D1 batch. For a cash/external refund, admin first transfers outside Playza using their own workflow, then enters the outgoing transfer reference and confirms the transfer is completed. There is no bank/provider call.
- Wallet-funded bookings can only refund back to the wallet; mixed/partial external+wallet payments are explicitly unsupported, not silently over-refunded. Unsupported Kashier/test/imported ambiguous payment, pending or unpaid, free/host-paid, organizer-added guest or unverified/duplicate receipts are rejected. Existing prior refund records are excluded. Eligible paid sponsored guests are refunded atomically as one group. Original receipt reference, participant IDs, amounts, recorded admin and resolution are retained in immutable audit; the seat is released only when refund is recorded. No automated user paid leave is added.
- SQLite immutable append-only integer-piastre ledger + nonnegative trigger and uniqueness guards prevent overspend and duplicate refunds. The transaction rechecks current session, approved payment and capacity. Receipt references are visible only to authenticated authorized admin; wallet history is owner-scoped.
- Existing manual receipt booking and provider flows are unchanged. Existing preview waitlist reservation gate remains, but eligible unpaid imported waitlist rows are promoted on cancellation.

## Enable only in isolated preview
Use existing isolated, synthetic Playza migration D1, apply `cloudflare/migrations/0009_wallet_refunds.sql`, then set `PLAYZA_WALLET_PREVIEW_ENABLED=true` on both the migrated auth-preview Worker and the gated Next app. Existing application migration flags must also be enabled. Never enable against real traffic until:
1. Cloudflare Playza D1/R2 provisioned and current live records, user identity and receipts migrated and delta-reconciled; payment evidence and prior refunds verified.
2. Cloudflare-only native account/game/payment/admin flows complete; production mutations cannot bypass the wallet/refund ledger through unported legacy leave/cancel/review/delete paths.
3. Full end-to-end isolated browser + D1 validation for real administration and user joining, support for required storage objects and session separation, and operator signoff on cutover; no live transfer in testing.
4. Confirm reconciliation and rollback that preserves all recorded funds before activating.
The present deployed Worker lacks Playza D1/R2 bindings, so this is deliberately not a production deployment. No partial wallet payment is offered.

## Tests
`node --test tests/cloudflare-wallet*.test.mjs`: synthetic D1 fixture only. Includes double spend/race, retries, approvals, unpaid/free/guest/mixed rejection, external transfer confirmation, groups, positive balance, old waitlist promotion, preview gate and HTTP identity/role.
