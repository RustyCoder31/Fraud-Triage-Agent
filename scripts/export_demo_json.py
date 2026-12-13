import json
import shutil
from pathlib import Path
import duckdb

DB_PATH = Path("data/processed/fraud.duckdb")
RUNS_PATH = Path("logs/phase5_runs.jsonl")
OUT_DIR = Path("frontend/public/data")

SUMMARY_FILES = [
    "benchmark_summary.json",
    "faithfulness_layer1_summary.json",
    "judge_summary.json",
    "injection_eval_summary.json",
]


def load_saved_dossiers() -> dict[str, dict]:
    if not RUNS_PATH.exists():
        return {}
    dossiers = {}
    for line in RUNS_PATH.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        rec = json.loads(line)
        if rec.get("output") is not None:
            tx_id = str(rec["alert_tx_id"])
            dossiers[tx_id] = {
                "dossier": rec["output"],
                "latency_ms": rec.get("latency_ms"),
                "tokens": rec.get("tokens"),
                "tool_calls": rec.get("tool_calls", []),
            }
    return dossiers


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    dossiers = load_saved_dossiers()

    # Export first 5 test days of Top-100 alerts (~500 rows, small & fast for browser)
    with duckdb.connect(str(DB_PATH), read_only=True) as con:
        days_df = con.execute("SELECT DISTINCT day FROM alerts ORDER BY day ASC LIMIT 5").df()
        sample_days = [int(d) for d in days_df["day"].tolist()]

        alerts_df = con.execute(
            """
            SELECT a.tx_id, a.day, a.tx_dt, a.account_id, a.device_id, a.tx_amt,
                   a.xgb_score, a.daily_rank, t.product_cd
            FROM alerts a
            JOIN transactions t USING (tx_id)
            WHERE a.daily_rank <= 100 AND a.day IN (SELECT * FROM UNNEST(?))
            ORDER BY a.day ASC, a.daily_rank ASC
            """,
            [sample_days],
        ).df()

    alerts_list = alerts_df.to_dict(orient="records")
    for row in alerts_list:
        row["has_saved_dossier"] = str(row["tx_id"]) in dossiers

    (OUT_DIR / "alerts.json").write_text(json.dumps(alerts_list, indent=2), encoding="utf-8")
    (OUT_DIR / "dossiers.json").write_text(json.dumps(dossiers, indent=2), encoding="utf-8")

    # Copy evaluation summary JSONs
    eval_bundle = {}
    for fname in SUMMARY_FILES:
        src = Path("logs") / fname
        if src.exists():
            eval_bundle[fname.replace(".json", "")] = json.loads(src.read_text(encoding="utf-8"))
    (OUT_DIR / "eval_metrics.json").write_text(json.dumps(eval_bundle, indent=2), encoding="utf-8")

    print(f"Exported {len(alerts_list)} alerts, {len(dossiers)} dossiers, and {len(eval_bundle)} eval summaries to {OUT_DIR}")


if __name__ == "__main__":
    main()
