/**
 * Dirty Dozen Security Rule Verification Specification for LOXUS AI.
 * Documents the 12 adversarial payloads blocked by firestore.rules.
 */
export const DIRTY_DOZEN_CASES = [
  { id: 1, name: 'Unauthenticated read on /users/uidA', expected: 'PERMISSION_DENIED' },
  { id: 2, name: 'Cross-user list on /users/uidA/operations by uidB', expected: 'PERMISSION_DENIED' },
  { id: 3, name: 'Unverified email creating /users/uidA', expected: 'PERMISSION_DENIED' },
  { id: 4, name: 'Identity spoofing userId != request.auth.uid', expected: 'PERMISSION_DENIED' },
  { id: 5, name: 'Shadow field injection (isAdmin: true) on UserProfile', expected: 'PERMISSION_DENIED' },
  { id: 6, name: 'Path variable poisoning with oversized or invalid ID', expected: 'PERMISSION_DENIED' },
  { id: 7, name: 'Client-supplied timestamp spoofing != request.time', expected: 'PERMISSION_DENIED' },
  { id: 8, name: 'Martingale bypass entryAmount > maxEntryLimit', expected: 'PERMISSION_DENIED' },
  { id: 9, name: 'Risk bypass consecutiveLossLimit < 1', expected: 'PERMISSION_DENIED' },
  { id: 10, name: 'Terminal TradeOperation or VisionSignal outcome tampering after finalized', expected: 'PERMISSION_DENIED' },
  { id: 11, name: 'Oversized string payload in decisionReason or explanation (>600 chars)', expected: 'PERMISSION_DENIED' },
  { id: 12, name: 'Blanket list query on /users root collection', expected: 'PERMISSION_DENIED' },
  { id: 13, name: 'Invalid VisionCalibration ROI bounds (roiW <= 0 or roiX > 1)', expected: 'PERMISSION_DENIED' },
] as const;
