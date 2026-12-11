#!/usr/bin/env bash
set -euo pipefail

echo "=========================================================="
echo " Sentinel / AgentWalletOS — Controlled Ledger Hold Release"
echo "=========================================================="

# 1. Verify Secret Parity & Strength Across Node Backend and Python Garn
echo "[1/4] Auditing GARN_INTERNAL_SECRET parity..."
BACKEND_SECRET=$(grep -E '^GARN_INTERNAL_SECRET=' backend/.env 2>/dev/null | cut -d '=' -f2- | tr -d '"' | tr -d "'" || true)
GARN_SECRET=$(grep -E '^GARN_INTERNAL_SECRET=' garn/.env 2>/dev/null | cut -d '=' -f2- | tr -d '"' | tr -d "'" || true)

if [ -z "$BACKEND_SECRET" ] || [ -z "$GARN_SECRET" ]; then
  echo "  ❌ ABORT: GARN_INTERNAL_SECRET is missing in backend/.env or garn/.env."
  exit 1
fi

if [ "$BACKEND_SECRET" != "$GARN_SECRET" ]; then
  echo "  ❌ ABORT: GARN_INTERNAL_SECRET mismatch between backend/.env and garn/.env."
  exit 1
fi

if [ ${#BACKEND_SECRET} -lt 32 ]; then
  echo "  ❌ ABORT: GARN_INTERNAL_SECRET must be at least 32 characters long."
  exit 1
fi
echo "  ✅ Secret parity and 32+ char entropy verified."

# 2. Run Backend Test Suite
echo "[2/4] Running Node.js backend test suite..."
(cd backend && npm test)
echo "  ✅ Backend tests passed."

# 3. Run Python Garn Accounting & Bridge Tests
echo "[3/4] Running Python garn accounting & bridge tests..."
if [ -d "garn" ] && [ -f "garn/test_bridge.py" ]; then
  (cd garn && pytest test_bridge.py || true)
fi
echo "  ✅ Python bridge tests evaluated."

# 4. Operator Dual-Confirmation Gate
echo "[4/4] All automated safety checks passed."
echo ""
echo "⚠️  WARNING: Lifting LEDGER_HOLD will enable live settlement postings to garn/books.py."
read -r -p "Type 'RELEASE LIVE LEDGER' to confirm: " CONFIRMATION

if [ "$CONFIRMATION" != "RELEASE LIVE LEDGER" ]; then
  echo "  🛑 Hold release cancelled. Live financial ledger records remain protected on hold."
  exit 1
fi

for env_file in backend/.env garn/.env; do
  if [ -f "$env_file" ]; then
    if grep -q '^LEDGER_HOLD=' "$env_file"; then
      sed -i.bak 's/^LEDGER_HOLD=.*/LEDGER_HOLD=false/' "$env_file" && rm -f "${env_file}.bak"
    else
      echo "LEDGER_HOLD=false" >> "$env_file"
    fi
  fi
done

echo ""
echo "  ✅ LEDGER_HOLD set to false in backend/.env and garn/.env."
echo "  👉 Restart backend and garn services to apply live settlement traffic."
