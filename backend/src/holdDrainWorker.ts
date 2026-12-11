// backend/src/holdDrainWorker.ts
import { pool } from './db.js';
import { isLedgerOnHold } from './ledgerHoldGuard.js';
import { postSettlementToGarnBooks, GarnJournalEntry } from './garn_bridge.js';

export interface HoldDrainSummary {
  processed: number;
  failed: number;
  skippedBecauseOnHold: boolean;
}

/**
 * Drains settlements queued in PENDING_HOLD once LEDGER_HOLD=false.
 * Uses row-level locking (SKIP LOCKED) to prevent duplicate postings across workers.
 */
export async function drainPendingHoldSettlements(batchSize = 25): Promise<HoldDrainSummary> {
  if (isLedgerOnHold()) {
    return { processed: 0, failed: 0, skippedBecauseOnHold: true };
  }

  const client = await pool.connect();
  let processed = 0;
  let failed = 0;

  try {
    await client.query('BEGIN');

    const { rows } = await client.query(
      `SELECT id, idempotency_key, wallet_id, debit_account, credit_account,
              amount_cents, currency, rail, external_tx_ref
       FROM settlements
       WHERE status = 'PENDING_HOLD'
       ORDER BY created_at ASC
       LIMIT $1
       FOR UPDATE SKIP LOCKED`,
      [batchSize]
    );

    for (const row of rows) {
      const journalEntry: GarnJournalEntry = {
        idempotencyKey: row.idempotency_key,
        walletId: row.wallet_id,
        debitAccount: row.debit_account,
        creditAccount: row.credit_account,
        amountCents: Number(row.amount_cents),
        currency: row.currency,
        rail: row.rail,
        externalTxRef: row.external_tx_ref
      };

      try {
        await postSettlementToGarnBooks(journalEntry);

        await client.query(
          `UPDATE settlements
           SET status = 'SETTLED',
               settled_at = NOW(),
               updated_at = NOW()
           WHERE id = $1`,
          [row.id]
        );
        processed++;
      } catch (err: any) {
        failed++;
        await client.query(
          `UPDATE settlements
           SET retry_count = COALESCE(retry_count, 0) + 1,
               last_error = $2,
               updated_at = NOW()
           WHERE id = $1`,
          [row.id, String(err.message || err).slice(0, 500)]
        );
      }
    }

    await client.query('COMMIT');
    return { processed, failed, skippedBecauseOnHold: false };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
