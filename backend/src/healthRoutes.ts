import express from 'express';
import { pool } from './db.js';
import { isLedgerOnHold } from './ledgerHoldGuard.js';

const router = express.Router();

router.get('/health', async (_req, res) => {
  const holdActive = isLedgerOnHold();
  let dbConnected = false;

  try {
    await pool.query('SELECT 1');
    dbConnected = true;
  } catch (err) {
    dbConnected = false;
  }

  const healthy = dbConnected;
  res.status(healthy ? 200 : 503).json({
    service: 'agent-wallet-backend',
    status: healthy ? 'ok' : 'degraded',
    database: dbConnected ? 'connected' : 'unreachable',
    ledgerHold: holdActive,
    timestamp: new Date().toISOString()
  });
});

export default router;
