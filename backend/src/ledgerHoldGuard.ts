// backend/src/ledgerHoldGuard.ts
export function isLedgerOnHold(): boolean {
  // Default to true (safe-closed) unless explicitly set to 'false'
  return process.env.LEDGER_HOLD !== 'false';
}

export class LedgerHoldActiveError extends Error {
  public readonly idempotencyKey: string;
  constructor(idempotencyKey: string) {
    super(`LEDGER_HOLD is active: transaction ${idempotencyKey} queued in PENDING_HOLD.`);
    this.name = 'LedgerHoldActiveError';
    this.idempotencyKey = idempotencyKey;
  }
}

/**
 * Call at the start of settlement_worker.ts processing.
 * Returns true if safe to proceed, or throws LedgerHoldActiveError so the worker
 * marks the row PENDING_HOLD instead of marking it FAILED.
 */
export function assertLedgerHoldOpen(idempotencyKey: string): void {
  if (isLedgerOnHold()) {
    throw new LedgerHoldActiveError(idempotencyKey);
  }
}
