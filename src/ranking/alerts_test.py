import duckdb

with duckdb.connect("data/processed/fraud.duckdb", read_only=True) as con:
    daily = con.execute("""
        SELECT
            day,
            COUNT(*) AS total_tx,
            SUM(CASE WHEN is_fraud = 1 THEN 1 ELSE 0 END) AS real_fraud_cnt,
            SUM(CASE WHEN daily_rank <= 100 AND is_fraud = 1 THEN 1 ELSE 0 END) AS captured_fraud_cnt,
            ROUND(
                100.0 * SUM(CASE WHEN daily_rank <= 100 AND is_fraud = 1 THEN 1 ELSE 0 END)
                / NULLIF(SUM(CASE WHEN is_fraud = 1 THEN 1 ELSE 0 END), 0),
                2
            ) AS pct_fraud_cnt_caught,
            ROUND(SUM(CASE WHEN is_fraud = 1 THEN tx_amt ELSE 0 END), 2) AS real_fraud_usd,
            ROUND(SUM(CASE WHEN daily_rank <= 100 AND is_fraud = 1 THEN tx_amt ELSE 0 END), 2) AS captured_fraud_usd,
            ROUND(
                100.0 * SUM(CASE WHEN daily_rank <= 100 AND is_fraud = 1 THEN tx_amt ELSE 0 END)
                / NULLIF(SUM(CASE WHEN is_fraud = 1 THEN tx_amt ELSE 0 END), 0),
                2
            ) AS pct_fraud_usd_caught
        FROM alerts
        GROUP BY day
        ORDER BY day
    """).df()

print(daily.to_string(index=False))
print("\nMean daily % count caught:", round(daily["pct_fraud_cnt_caught"].mean(), 2))
print("Mean daily % dollars caught:", round(daily["pct_fraud_usd_caught"].mean(), 2))


with duckdb.connect("data/processed/fraud.duckdb", read_only=True) as con:
    false_alarms = con.execute("""
        SELECT day, daily_rank, tx_id, account_id, device_id, tx_amt, ROUND(xgb_score, 4) AS xgb_score
        FROM alerts
        WHERE daily_rank <= 100 AND is_fraud = 0
        ORDER BY xgb_score DESC, tx_id ASC
        LIMIT 5
    """).df()

    biggest_misses = con.execute("""
        SELECT day, daily_rank, tx_id, account_id, device_id, tx_amt, ROUND(xgb_score, 4) AS xgb_score
        FROM alerts
        WHERE daily_rank > 100 AND is_fraud = 1
        ORDER BY tx_amt DESC, tx_id ASC
        LIMIT 5
    """).df()

print("=== 5 FALSE ALARMS ===")
print(false_alarms.to_string(index=False))
print("\n=== 5 BIGGEST DOLLAR MISSES ===")
print(biggest_misses.to_string(index=False))


from ranking.features import build_feature_df, FEATURE_COLS

ids = [
    3454258, 3565685, 3516590, 3469868, 3467102,
    3455844, 3436956, 3550264, 3491411, 3442600,
]
fdf = build_feature_df()
print(fdf[fdf["tx_id"].isin(ids)][["tx_id", "is_fraud"] + FEATURE_COLS].to_string(index=False))
