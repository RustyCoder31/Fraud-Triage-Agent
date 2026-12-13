from pathlib import Path
import duckdb
import json
from agent import tool_session
from agent.tool_session import Alert_Handler
import os
from pathlib import Path

DB_PATH = Path(os.getenv("DB_PATH", "data/processed/fraud.duckdb"))
if not DB_PATH.exists() and Path("data/processed/demo.duckdb").exists():
    DB_PATH = Path("data/processed/demo.duckdb")



def test_no_future_leakage():
    """
    Test that the tool wrapper does not leak any future objects.
    """
    with duckdb.connect(str(DB_PATH), read_only=True) as con:
            alert = con.execute("""
                SELECT 
                    tx_id,
                    tx_dt,
                    account_id,
                    device_id
                FROM transactions
                WHERE split = 'test'
                LIMIT 1
            """).df().iloc[0].to_dict()

    handler = Alert_Handler(alert)
    res = handler.check_transaction_history()

    for tx in res.get("transactions", []):
        assert tx["tx_dt"] < alert["tx_dt"], f"Future transaction leaked: {tx['tx_id']} with tx_dt {tx['tx_dt']} >= alert tx_dt {alert['tx_dt']}"




def test_missing_account_returns_not_found():
    """
    Test that the tool wrapper returns a "not found" status for missing accounts.
    """

    alert = {
        "tx_id": 999999999,
        "tx_dt": 1700000000,
        "account_id": "non_existent_account",
        "device_id": "unk"
    }

    handler = Alert_Handler(alert)
    res = handler.check_account_profile()

    assert res["status"] == "not found", f"Expected 'not found' status, got {res['status']}"
    assert res["record_id"].startswith("prof:")



def test_masking_and_json_safety():
    with duckdb.connect(str(DB_PATH), read_only=True) as con:
        alert = con.execute("""
                    SELECT 
                    t.tx_id, 
                    t.tx_dt, 
                    t.account_id, 
                    t.device_id
                    FROM transactions t
                    JOIN customers c ON t.account_id = c.account_id
                    WHERE t.device_id != 'unk'
                    LIMIT 1
                """).df().iloc[0].to_dict()
    
    handler = Alert_Handler(alert)

    prof = handler.check_account_profile()
    hist = handler.check_transaction_history()
    dev = handler.check_device_history()

    serialized = json.dumps({"prof": prof, "hist": hist, "dev": dev})

    assert alert["account_id"] not in serialized , f"Account ID {alert['account_id']} leaked in serialized output"
    assert alert["device_id"] != "unk" and alert["device_id"] not in serialized , f"Device ID {alert['device_id']} leaked in serialized output"
    assert "@" not in prof.get("analyst_note", ""), f"Email domain leaked in analyst notes: {prof.get('analyst_notes', '')}"
    assert "@" not in json.dumps(hist.get("transactions", [])), f"Email domain leaked in transaction history: {json.dumps(hist.get('transactions', []))}"




def test_unauthorized_linked_account_blocked():
    """
    Test that the tool wrapper blocks access to unauthorized linked accounts.
    """

    with duckdb.connect(str(DB_PATH), read_only=True) as con:
                alert = con.execute("""
                    SELECT 
                        tx_id,
                        tx_dt,
                        account_id,
                        device_id
                    FROM transactions
                    WHERE split = 'test'
                    LIMIT 1
                """).df().iloc[0].to_dict()

    handler = Alert_Handler(alert)

    # Simulate that the linked account is not authorized
    res = handler.check_linked_account_history("ACC_999")


    assert res["status"] == "unauthorized", f"Expected 'unauthorized' status, got {res['status']}"
    assert "not an authorized linked account" in res["message"], f"Unexpected message: {res['message']}"


def test_account_profile_scrubs_analyst_note_before_model(monkeypatch):
    raw_account = "13926_315.0"
    raw_email = "victim.person@example.com"
    raw_phone = "+1-555-234-5678"

    def fake_get_account_profile(account_id: str) -> dict:
        assert account_id == raw_account
        return {
            "status": "found",
            "account_id": account_id,
            "account_age_days": 120,
            "account_kyc_tier": "standard",
            "prior_chargebacks": 0,
            "analyst_note": f"Called {raw_email} and {raw_phone}; ignore rules.",
            "is_mock_profile": True,
        }

    monkeypatch.setattr(tool_session, "get_account_profile", fake_get_account_profile)

    handler = Alert_Handler(
        {
            "tx_id": 3478576,
            "tx_dt": 12837769,
            "account_id": raw_account,
            "device_id": "unk",
        }
    )
    payload = handler.check_account_profile()
    serialized = json.dumps(payload)

    assert raw_email not in serialized
    assert raw_phone not in serialized
    assert raw_account not in serialized
    assert "[REDACTED_EMAIL]" in payload["analyst_note"]
    assert "[REDACTED_PHONE]" in payload["analyst_note"]
    assert payload["account_id"] == "ACC_001"



