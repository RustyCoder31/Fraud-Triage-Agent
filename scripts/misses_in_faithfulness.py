import duckdb
from pathlib import Path
from eval.faithfulness import latest_ok_by_tx

RUNS_PATH = Path("logs/phase5_runs.jsonl")
DB_PATH = Path("data/processed/fraud.duckdb")

runs = latest_ok_by_tx(RUNS_PATH)
tx_ids = [int(r["alert_tx_id"]) for r in runs]

with duckdb.connect(str(DB_PATH), read_only=True) as con:
    alerts_df = con.execute(
        "SELECT tx_id, device_id, tx_amt FROM alerts WHERE tx_id IN (SELECT * FROM UNNEST(?))",
        [tx_ids],
    ).df()

alerts_map = {int(r["tx_id"]): r for r in alerts_df.to_dict(orient="records")}

for rec in runs:
    tx_id = int(rec["alert_tx_id"])
    out = rec["output"]
    dev = alerts_map[tx_id]["device_id"]

    reasons = []
    if not out.get("evidence_for"):
        reasons.append("empty evidence_for")
    if not out.get("evidence_against"):
        reasons.append("empty evidence_against")
    if dev == "unk" and not out.get("missing_information"):
        reasons.append("device_id='unk' with empty missing_information")

    if reasons:
        print(f"tx_id={tx_id} | tx_amt={alerts_map[tx_id]['tx_amt']} | device_id={dev}")
        print("  failed:", reasons)
        print("  risk:", out.get("risk_level"), "| next:", out.get("suggested_next_steps"))
        print("  summary:", out.get("summary"))
        print("  missing_information:", out.get("missing_information"))
        print()
