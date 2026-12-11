// backend/src/garn_bridge.ts
import crypto from 'crypto';

const GARN_BASE_URL = process.env.GARN_SERVICE_URL || 'http://garn:8000';
const GARN_HMAC_SECRET = process.env.GARN_INTERNAL_SECRET || '';

export interface GarnJournalEntry {
  idempotencyKey: string;
  walletId: string;
  debitAccount: string;
  creditAccount: string;
  amountCents: number;
  currency: string;
  rail: 'PAYU' | 'PIMLICO_AA' | 'STARKNET' | 'GOOGLE_PAY' | 'XLM_PAYMASTER';
  externalTxRef: string;
}

export async function postSettlementToGarnBooks(entry: GarnJournalEntry) {
  const payload = JSON.stringify(entry);
  const signature = crypto
    .createHmac('sha256', GARN_HMAC_SECRET)
    .update(payload)
    .digest('hex');

  try {
    const response = await fetch(`${GARN_BASE_URL}/api/v1/books/journal`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Garn-Signature': signature,
        'Idempotency-Key': entry.idempotencyKey
      },
      body: payload
    });

    if (!response.ok) {
      const errText = await response.text();
      console.warn(`Garn accounting sync warning (${response.status}): ${errText}`);
      return { ok: false, status: response.status, error: errText };
    }

    return await response.json();
  } catch (err: any) {
    console.warn('Garn accounting sync network error:', err.message);
    return { ok: false, error: err.message };
  }
}
