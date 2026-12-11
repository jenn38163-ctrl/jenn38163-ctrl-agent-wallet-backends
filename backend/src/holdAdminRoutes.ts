import express from 'express';
import { pool } from './db.js';
import { isLedgerOnHold } from './ledgerHoldGuard.js';
import { drainPendingHoldSettlements } from './holdDrainWorker.js';

const router = express.Router();

// Inspect current hold state and queued record count
router.get('/api/admin/ledger-hold/status', async (_req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT COUNT(*)::int AS pending_count,
              COALESCE(SUM(amount_cents), 0)::bigint AS pending_amount_cents
       FROM settlements
       WHERE status = 'PENDING_HOLD'`
    );

    res.json({
      ledgerHold: isLedgerOnHold(),
      pendingHoldCount: rows[0].pending_count,
      pendingHoldAmountCents: Number(rows[0].pending_amount_cents)
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Trigger immediate drain of PENDING_HOLD queue (blocked if LEDGER_HOLD=true)
router.post('/api/admin/ledger-hold/drain', async (req, res) => {
  if (isLedgerOnHold()) {
    return res.status(423).json({
      error: 'Cannot drain queue while LEDGER_HOLD is active.'
    });
  }

  try {
    const batchSize = Math.min(Number(req.body?.batchSize) || 50, 200);
    const summary = await drainPendingHoldSettlements(batchSize);
    res.json({
      drained: true,
      ...summary
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
