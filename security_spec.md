# Security Specification — ACE TRADING Booked History

## 1. Data Invariants
1. Every `bookedTrades` document MUST belong to an existing parent `/users/{userId}` document (`exists(/databases/$(database)/documents/users/$(userId))`), where `userId == request.auth.uid` and `request.auth.token.email_verified == true`.
2. Every document ID (`userId`, `tradeId`) MUST satisfy `^[a-zA-Z0-9_\-]+$` with length `1..128`.
3. Every `BookedTradeRecord` MUST match the exact allowlisted key set (`hasAll` + `hasOnly`) with zero shadow fields.
4. `tickets` MUST be bounded to `1..4` elements, with valid `tickets[0]` map fields.
5. `createdAt` and `updatedAt` MUST equal `request.time` on creation; `userId`, `id`, and `createdAt` are immutable.
6. No user can read, list, create, or delete another user's `/users/{otherId}/bookedTrades` documents.

## 2. Dirty Dozen Adversarial Payloads (Expected: PERMISSION_DENIED)
1. Unauthenticated read/list on `/users/u1/bookedTrades`.
2. Cross-user `get` or `list` as `u2` on `/users/u1/bookedTrades`.
3. Unverified email (`email_verified: false`) attempting `create` on `/users/u1/bookedTrades/t1`.
4. Identity spoofing: `u2` creating `/users/u2/bookedTrades/t1` with `userId: "u1"`.
5. Orphaned write: creating `/users/u1/bookedTrades/t1` when `/users/u1` does not exist.
6. Shadow key injection: adding `"isVerified": true` or `"adminOverride": true` to payload.
7. Invalid document ID: `tradeId` containing dots/slashes or >128 chars.
8. Oversized string DoS: `title` > 180 chars or `codesSummary` > 240 chars.
9. Invalid `pageKey` enum (`"unknown-page"`).
10. Unbounded array DoS: `tickets` empty (`[]`) or > 4 entries.
11. Forged client timestamp: `createdAt` set to past/future Timestamp instead of `request.time`.
12. Cross-user `delete` by `u2` on `/users/u1/bookedTrades/t1`.
