import duckdb
import numpy as np
import pandas as pd

FEATURE_COLS = [
    "tx_amt",
    "prior_tx_count",
    "amt_vs_account_avg",
    "tx_count_1h",
    "tx_count_24h",
    "is_first_seen_device",
    "is_first_seen_email_domain",
    "hour_of_day",
]


def build_feature_df(db_path: str = "data/processed/fraud.duckdb") -> pd.DataFrame:
    with duckdb.connect(str(db_path), read_only=True) as con:
        df = con.execute("""
            SELECT
                tx_id,
                tx_dt,
                account_id,
                device_id,
                email_domain,
                split,
                is_label_mature,
                is_fraud,
                tx_amt,
                COUNT(*) OVER (
                    PARTITION BY account_id ORDER BY tx_dt, tx_id
                    ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
                ) AS prior_tx_count,
                AVG(tx_amt) OVER (
                    PARTITION BY account_id ORDER BY tx_dt, tx_id
                    ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
                ) AS prior_avg_amt,
                COUNT(*) OVER (
                    PARTITION BY account_id ORDER BY tx_dt
                    RANGE BETWEEN 3600 PRECEDING AND 1 PRECEDING
                ) AS tx_count_1h,
                COUNT(*) OVER (
                    PARTITION BY account_id ORDER BY tx_dt
                    RANGE BETWEEN 86400 PRECEDING AND 1 PRECEDING
                ) AS tx_count_24h,
                COUNT(*) OVER (
                    PARTITION BY account_id, device_id ORDER BY tx_dt, tx_id
                    ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
                ) AS prior_device_tx_count,
                COUNT(*) OVER (
                    PARTITION BY account_id, email_domain ORDER BY tx_dt, tx_id
                    ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
                ) AS prior_email_tx_count,
                CAST(FLOOR(tx_dt / 3600) AS INTEGER) % 24 AS hour_of_day
            FROM transactions
            ORDER BY tx_dt ASC, tx_id ASC
        """).df()

    df["amt_vs_account_avg"] = np.where(
        df["prior_avg_amt"].notna() & (df["prior_avg_amt"] > 0),
        df["tx_amt"] / df["prior_avg_amt"],
        1.0,
    )

    df["is_first_seen_device"] = (
        df["device_id"].notna()
        & (df["device_id"] != "unk")
        & (df["prior_device_tx_count"] == 0)
    ).astype(int)

    df["is_first_seen_email_domain"] = (
        df["email_domain"].notna()
        & (df["email_domain"] != "unk")
        & (df["prior_email_tx_count"] == 0)
    ).astype(int)

    return df.sort_values(["tx_dt", "tx_id"]).reset_index(drop=True)

