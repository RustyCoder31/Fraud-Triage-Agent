from pathlib import Path
import duckdb

SRC_DB = Path("data/processed/fraud.duckdb")
DEMO_DB = Path("data/processed/demo.duckdb")


def main() -> None:
    if DEMO_DB.exists():
        DEMO_DB.unlink()

    with duckdb.connect(str(SRC_DB), read_only=True) as src, duckdb.connect(str(DEMO_DB)) as dst:
        # 1. Copy top-100 daily alerts across the test period (~5,300 rows)
        alerts_df = src.execute(
            "SELECT * FROM alerts WHERE daily_rank <= 100 ORDER BY day ASC, daily_rank ASC"
        ).df()
        dst.execute("CREATE TABLE alerts AS SELECT * FROM alerts_df")

        # 2. Copy matching customer profiles
        cust_df = src.execute(
            """
            SELECT c.* FROM customers c
            WHERE c.account_id IN (SELECT DISTINCT account_id FROM alerts WHERE daily_rank <= 100)
            """
        ).df()
        dst.execute("CREATE TABLE customers AS SELECT * FROM cust_df")

        # 3. Copy transactions needed for alert details + past account/device history
        tx_df = src.execute(
            """
            WITH queued AS (
                SELECT DISTINCT account_id, device_id FROM alerts WHERE daily_rank <= 100
            )
            SELECT DISTINCT t.*
            FROM transactions t
            WHERE t.account_id IN (SELECT account_id FROM queued)
               OR (t.device_id != 'unk' AND t.device_id IN (SELECT device_id FROM queued))
            """
        ).df()
        dst.execute("CREATE TABLE transactions AS SELECT * FROM tx_df")

    size_mb = DEMO_DB.stat().st_size / (1024 * 1024)
    print(f"Created {DEMO_DB} ({size_mb:.2f} MB) | alerts: {len(alerts_df)}, customers: {len(cust_df)}, tx: {len(tx_df)}")


if __name__ == "__main__":
    main()
