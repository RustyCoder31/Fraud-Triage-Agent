import json
import time
from pathlib import Path

import duckdb
from google.genai.errors import APIError

from agent.investigation_agent import run_investigation

DB_PATH = Path("data/processed/fraud.duckdb")
OUT_PATH = Path("logs/phase5_runs.jsonl")


def load_50_alerts() -> list[dict]:
    with duckdb.connect(str(DB_PATH), read_only=True) as con:
        df = con.execute(
            """
            (
                SELECT a.tx_id, a.tx_dt, a.account_id, a.device_id, a.tx_amt, t.product_cd
                FROM alerts a
                JOIN transactions t USING (tx_id)
                WHERE a.daily_rank <= 100 AND a.device_id != 'unk'
                ORDER BY a.day ASC, a.daily_rank ASC, a.tx_id ASC
                LIMIT 35
            )
            UNION ALL
            (
                SELECT a.tx_id, a.tx_dt, a.account_id, a.device_id, a.tx_amt, t.product_cd
                FROM alerts a
                JOIN transactions t USING (tx_id)
                WHERE a.daily_rank <= 100 AND a.device_id = 'unk'
                ORDER BY a.day ASC, a.daily_rank ASC, a.tx_id ASC
                LIMIT 15
            )
            """
        ).df()
    return df.to_dict(orient="records")


def completed_tx_ids(path: Path) -> set[int]:
    if not path.exists():
        return set()
    done = set()
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        rec = json.loads(line)
        if rec.get("output") is not None:
            done.add(int(rec["alert_tx_id"]))
    return done


def main(sleep_s: float = 30.0) -> None:
    alerts = load_50_alerts()
    done = completed_tx_ids(OUT_PATH)
    print(f"Target: {len(alerts)} | Already completed: {len(done)}")

    for alert in alerts:
        tx_id = int(alert["tx_id"])
        if tx_id in done:
            continue
        try:
            time.sleep(sleep_s)
            dossier, _ = run_investigation(alert, log_path=OUT_PATH)
            print(f"OK   {tx_id} -> {dossier.risk_level} | {dossier.suggested_next_steps}")
        except (APIError, RuntimeError) as err:
            print(f"FAIL {tx_id} -> {err}")
            time.sleep(60.0)
            continue
        time.sleep(sleep_s)


if __name__ == "__main__":
    main()