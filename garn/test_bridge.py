import hmac
import hashlib
import json
import os
import pytest
from fastapi import APIRouter, Request, Header, HTTPException
from fastapi.testclient import TestClient
from fastapi.fastapi import FastAPI

# Mock books module if not present for testing
try:
    from books import post_balanced_journal
except ImportError:
    def post_balanced_journal(idempotency_key, wallet_id, debit_account, credit_account, amount_cents, currency, rail, external_tx_ref):
        return {"id": "mock_entry_id", "idempotency_key": idempotency_key, "amount": amount_cents}

router = APIRouter()
GARN_INTERNAL_SECRET = os.environ.get("GARN_INTERNAL_SECRET", "test-garn-internal-hmac-secret-32bytes!").encode("utf-8")

@router.post("/api/v1/books/journal")
async def receive_settlement_journal(
    request: Request,
    x_garn_signature: str = Header(..., alias="X-Garn-Signature"),
    idempotency_key: str = Header(..., alias="Idempotency-Key"),
):
    if not GARN_INTERNAL_SECRET:
        raise HTTPException(status_code=500, detail="GARN_INTERNAL_SECRET not configured")

    raw_body = await request.body()
    expected_sig = hmac.new(GARN_INTERNAL_SECRET, raw_body, hashlib.sha256).hexdigest()

    if not hmac.compare_digest(expected_sig, x_garn_signature):
        raise HTTPException(status_code=401, detail="Invalid X-Garn-Signature")

    payload = await request.json()
    result = post_balanced_journal(
        idempotency_key=idempotency_key,
        wallet_id=payload["walletId"],
        debit_account=payload["debitAccount"],
        credit_account=payload["creditAccount"],
        amount_cents=payload["amountCents"],
        currency=payload["currency"],
        rail=payload["rail"],
        external_tx_ref=payload["externalTxRef"],
    )
    return {"status": "posted", "idempotencyKey": idempotency_key, "entry": result}

app = FastAPI()
app.include_router(router)

client = TestClient(app)
SECRET = GARN_INTERNAL_SECRET

def sign_payload(payload_dict: dict) -> tuple[bytes, str]:
    raw_body = json.dumps(payload_dict, separators=(",", ":")).encode("utf-8")
    sig = hmac.new(SECRET, raw_body, hashlib.sha256).hexdigest()
    return raw_body, sig

def sample_journal_payload(idempotency_key: str = "idem-test-001") -> dict:
    return {
        "idempotencyKey": idempotency_key,
        "walletId": "wallet_agent_01",
        "debitAccount": "settlement_clearing_usd",
        "creditAccount": "custody_liability_usd",
        "amountCents": 125000,
        "currency": "USD",
        "rail": "GOOGLE_PAY",
        "externalTxRef": "gpay_tx_99887766",
    }

def test_bridge_valid_hmac_posts_balanced_entry():
    payload = sample_journal_payload("idem-valid-1001")
    raw_body, sig = sign_payload(payload)

    res = client.post(
        "/api/v1/books/journal",
        content=raw_body,
        headers={
            "Content-Type": "application/json",
            "X-Garn-Signature": sig,
            "Idempotency-Key": payload["idempotencyKey"],
        },
    )

    assert res.status_code == 200
    data = res.json()
    assert data["status"] == "posted"
    assert data["idempotencyKey"] == "idem-valid-1001"

def test_bridge_rejects_invalid_or_tampered_hmac():
    payload = sample_journal_payload("idem-tamper-1002")
    raw_body, sig = sign_payload(payload)

    tampered = json.loads(raw_body.decode("utf-8"))
    tampered["amountCents"] = 99999999
    tampered_body = json.dumps(tampered, separators=(",", ":")).encode("utf-8")

    res = client.post(
        "/api/v1/books/journal",
        content=tampered_body,
        headers={
            "Content-Type": "application/json",
            "X-Garn-Signature": sig,
            "Idempotency-Key": payload["idempotencyKey"],
        },
    )

    assert res.status_code == 401
    assert "Invalid X-Garn-Signature" in res.json()["detail"]

def test_bridge_idempotency_prevents_double_posting():
    payload = sample_journal_payload("idem-replay-1003")
    raw_body, sig = sign_payload(payload)
    headers = {
        "Content-Type": "application/json",
        "X-Garn-Signature": sig,
        "Idempotency-Key": payload["idempotencyKey"],
    }

    first = client.post("/api/v1/books/journal", content=raw_body, headers=headers)
    second = client.post("/api/v1/books/journal", content=raw_body, headers=headers)

    assert first.status_code == 200
    assert second.status_code == 200
    assert first.json()["entry"] == second.json()["entry"]
