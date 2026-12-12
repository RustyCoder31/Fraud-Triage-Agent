import json
import re
from pathlib import Path

import duckdb

RUNS_PATH = Path("logs/phase5_runs.jsonl")
OUT_PATH = Path("logs/faithfulness_layer1_summary.json")
DB_PATH = Path("data/processed/fraud.duckdb")

NUM_RE = re.compile(r"\$?(\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?")
ALIAS_RE = re.compile(r"\b(?:ACC|DEV|DOM)_\d+\b")


def latest_ok_by_tx(path: Path) -> list[dict]:
    by_tx: dict[int, dict] = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        rec = json.loads(line)
        if rec.get("output") is not None:
            by_tx[int(rec["alert_tx_id"])] = rec
    return list(by_tx.values())


# All the issued IDs in tools called, that were kept in self
def issued_ids_from_run(rec: dict) -> set[str]:
    issued = {f"tx:{int(rec['alert_tx_id'])}"}
    for tc in rec.get("tool_calls", []):
        rid = tc.get("record_id")
        if isinstance(rid, str):
            issued.add(rid)
        elif isinstance(rid, list):
            issued.update(x for x in rid if isinstance(x, str))
    return issued


#pulls numbers out of a claim
def extract_numbers(text: str) -> list[float]:
    text = ALIAS_RE.sub("", text)
    out = []
    for m in NUM_RE.finditer(text):
        raw = m.group(0).lstrip("$").replace(",", "")
        try:
            out.append(float(raw))
        except ValueError:
            pass
    return out


def build_allowed_numbers(con, alert_row: dict) -> set[float]:
    tx_id = int(alert_row["tx_id"])
    tx_dt = int(alert_row["tx_dt"])
    acc = alert_row["account_id"]
    dev = alert_row["device_id"]

    nums = {float(tx_id), float(tx_dt), float(alert_row["tx_amt"])}

    prof = con.execute(
        "SELECT account_age_days, prior_chargebacks FROM customers WHERE account_id = ?",
        [acc],
    ).df()
    if not prof.empty:
        nums.add(float(prof.iloc[0]["account_age_days"]))
        nums.add(float(prof.iloc[0]["prior_chargebacks"]))

    hist = con.execute(
        "SELECT tx_id, tx_dt, tx_amt FROM transactions WHERE account_id = ? AND tx_dt < ? ORDER BY tx_dt DESC",
        [acc, tx_dt],
    ).df()
    if not hist.empty:
        nums.update([float(len(hist)), float(hist["tx_amt"].mean()), float(hist["tx_amt"].max())])
        for _, r in hist.head(15).iterrows():
            nums.update([float(r["tx_id"]), float(r["tx_dt"]), float(r["tx_amt"])])

    if dev and dev != "unk":
        dhist = con.execute(
            "SELECT tx_id, tx_dt, tx_amt, account_id FROM transactions WHERE device_id = ? AND tx_dt < ? ORDER BY tx_dt DESC",
            [dev, tx_dt],
        ).df()
        if not dhist.empty:
            nums.update([
                float(len(dhist)),
                float(dhist["account_id"].nunique()),
                float(dhist["tx_amt"].mean()),
                float(dhist["tx_amt"].max()),
            ])
            for _, r in dhist.head(15).iterrows():
                nums.update([float(r["tx_id"]), float(r["tx_dt"]), float(r["tx_amt"])])

    return nums


def number_matches(val: float, allowed: set[float]) -> bool:
    return any(abs(val - a) <= max(0.05, 0.01 * abs(a)) for a in allowed)


def main() -> None:
    runs = latest_ok_by_tx(RUNS_PATH)
    tx_ids = [int(r["alert_tx_id"]) for r in runs]

    with duckdb.connect(str(DB_PATH), read_only=True) as con:
        alerts_df = con.execute(
            "SELECT tx_id, tx_dt, account_id, device_id, tx_amt FROM alerts WHERE tx_id IN (SELECT * FROM UNNEST(?))",
            [tx_ids],
        ).df()
        alerts_map = {int(r["tx_id"]): r for r in alerts_df.to_dict(orient="records")}

        total_claims = 0
        id_ok_claims = 0
        num_flagged = []
        complete_cnt = 0

        for rec in runs:
            tx_id = int(rec["alert_tx_id"])
            out = rec["output"]
            issued = issued_ids_from_run(rec)
            allowed_nums = build_allowed_numbers(con, alerts_map[tx_id])

            claims = out.get("evidence_for", []) + out.get("evidence_against", [])
            for c in claims:
                total_claims += 1
                sid = c["source_id"]
                if sid in issued:
                    id_ok_claims += 1
                if sid.startswith("POL-"):
                    continue
                for n in extract_numbers(c["statement"]):
                    if not number_matches(n, allowed_nums):
                        num_flagged.append({"tx_id": tx_id, "source_id": sid, "num": n, "statement": c["statement"]})

            dev_missing = alerts_map[tx_id]["device_id"] == "unk"
            missing_ok = (not dev_missing) or bool(out.get("missing_information"))
            if out.get("evidence_for") and out.get("evidence_against") and missing_ok:
                complete_cnt += 1

    summary = {
        "dossiers": len(runs),
        "total_claims": total_claims,
        "source_id_valid_rate": round(id_ok_claims / total_claims, 4) if total_claims else 0.0,
        "completeness_rate": round(complete_cnt / len(runs), 4) if runs else 0.0,
        "unmatched_number_flags": len(num_flagged),
        "sample_number_flags": num_flagged[:10],
    }
    OUT_PATH.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
