# LOXUS AI — Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Strict User Isolation**: Every document under `/users/{userId}` and its subcollections (`configs`, `brokerConnections`, `operations`, `logs`, `visionCalibrations`, `visionSignals`) belongs exclusively to `userId` (`request.auth.uid == userId`), and requires `request.auth.token.email_verified == true`.
2. **Parent Existence & Identity Integrity**: Subcollection documents (`configs`, `brokerConnections`, `operations`, `logs`, `visionCalibrations`, `visionSignals`) verify that `incoming().userId == request.auth.uid && incoming().userId == userId` and that the parent `/users/{userId}` document exists.
3. **Zero Martingale / Entry Cap Enforcement**: In `TradingConfig`, `entryAmount > 0 && entryAmount <= maxEntryLimit && consecutiveLossLimit >= 1 && consecutiveLossLimit <= 20`.
4. **Immutable Audit & Terminal State Locking**: `TradeOperation` records with `orderStatus == 'settled'` or `orderStatus == 'rejected'` cannot be mutated once terminal; `VisionSignal` records can only update `observedOutcome` while `observedOutcome == 'pending'`.
5. **Strict Server Timestamps**: `createdAt` on create and `updatedAt` on create/update must equal `request.time`.
6. **Zero PII Leakage**: No `allow list` on `/users` root; subcollection `list` explicitly enforces `resource.data.userId == request.auth.uid`.

## 2. The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated read** on `/users/uid123` (`request.auth == null`).
2. **Cross-user read/list** by `uidB` on `/users/uidA/operations` or `/users/uidA/visionSignals`.
3. **Unverified email write** (`request.auth.token.email_verified == false`) creating `/users/uidA`.
4. **Identity spoofing** where `uidB` writes `/users/uidB/configs/default` with `userId: "uidA"`.
5. **Shadow field injection** on `/users/uidA` with extra field `isAdmin: true` or `role: "superadmin"`.
6. **Path ID poisoning** with a 200-char ID or invalid characters (`../admin`).
7. **Timestamp spoofing** setting `createdAt` to a past client-supplied ISO/timestamp instead of `request.time`.
8. **Martingale / Risk Bypass** writing `TradingConfig` with `entryAmount: 500` when `maxEntryLimit: 50`.
9. **Zero/Negative consecutiveLossLimit** setting `consecutiveLossLimit: 0` or `consecutiveLossLimit: -1`.
10. **Terminal tampering** attempting to change a `settled` `TradeOperation` or a finalized `VisionSignal` outcome (`win` -> `loss`).
11. **Oversized string DoS** injecting a 50KB string into `decisionReason`, `statusMessage`, or `explanation`.
12. **Blanket list query** on `/users` collection without matching UID ownership.
13. **Invalid ROI bounds** writing `VisionCalibration` with `roiW <= 0` or `roiX > 1`.
