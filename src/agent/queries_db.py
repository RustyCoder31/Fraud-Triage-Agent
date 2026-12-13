import duckdb
from pathlib import Path
import os
DB_PATH = os.getenv("DB_PATH", "data/processed/fraud.duckdb")


# DB_PATH = Path("data/processed/fraud.duckdb")

def get_account_profile(account_id: str) -> dict:
    with duckdb.connect(str(DB_PATH), read_only=True) as con:
        df = con.execute("""
            SELECT 
                account_id,
                account_age_days,
                account_kyc_tier,
                prior_chargebacks,
                analyst_note,
                is_mock_profile
            FROM customers
            WHERE account_id = ?
        """, [account_id]).df()

    if df.empty:
        return {"status": "not found", "account_id": account_id}

    return {"status": "found", **df.iloc[0].to_dict()}



def get_transaction_history(account_id: str, alert_tx_dt: int) -> dict:
    with duckdb.connect(str(DB_PATH), read_only=True) as con:
        df = con.execute("""
            SELECT 
                tx_id,
                tx_dt,
                product_cd,
                tx_amt,
                card_type,
                card_category,
                email_domain,
                device_type,
                device_id,
                has_identity_record
            FROM transactions
            WHERE account_id = ? AND tx_dt < ?
            ORDER BY tx_dt DESC
        """, [account_id, alert_tx_dt]).df()

    if df.empty:
        return {"status": "not found", "account_id": account_id, "alert_tx_dt": alert_tx_dt}

    return {"prior_tx_count" : len(df), 
            "prior_avg_tx_amt": float(df["tx_amt"].mean()),
            "prior_max_tx_amt": float(df["tx_amt"].max()),
            "transactions": df.head(15).to_dict(orient="records")}


def get_device_history(device_id: str, alert_tx_dt: int) -> dict:
    with duckdb.connect(str(DB_PATH), read_only=True) as con:
        
        if device_id is None or device_id == 'unk':
            return {"status": "no device telemetry recorded", "device_id": device_id, "alert_tx_dt": alert_tx_dt}
        
        df = con.execute("""
            SELECT 
                tx_id,
                tx_dt,
                product_cd,
                tx_amt,
                card_type,
                card_category,
                email_domain,
                account_id,
                has_identity_record
            FROM transactions
            WHERE device_id = ? AND tx_dt < ?
            ORDER BY tx_dt DESC
        """, [device_id, alert_tx_dt]).df()

    if df.empty:
        return {"status": "no device telemetry recorded", "device_id": device_id, "alert_tx_dt": alert_tx_dt}

    return {"prior_tx_count" : len(df), 
            "linked_account_count": int(df["account_id"].nunique()),
            "linked_accounts": df["account_id"].unique().tolist()[:10],
            "prior_avg_tx_amt": float(df["tx_amt"].mean()),
            "prior_max_tx_amt": float(df["tx_amt"].max()),
            "transactions": df.head(15).to_dict(orient="records")}
