import csv
import json
import time
from pathlib import Path
from typing import Literal

import duckdb
from dotenv import load_dotenv
from google import genai
from google.genai import types
from google.genai.errors import APIError
from pydantic import BaseModel

from agent.masking import MaskingSession
from agent.policy_search import load_policies
from agent.queries_db import get_account_profile, get_device_history, get_transaction_history

load_dotenv()

CSV_PATH = Path("logs/claim_labels.csv")
JUDGE_LOG_PATH = Path("logs/judge_runs.jsonl")
SUMMARY_PATH = Path("logs/judge_summary.json")
DB_PATH = Path("data/processed/fraud.duckdb")

JUDGE_MODEL = "gemini-3.5-flash-lite"

class JudgeVerdict(BaseModel):
    supported: bool
    reason: str



def fetch_evidence(con, alert_row: dict, source_id: str, policy_map: dict[str, str]) -> dict:
    if source_id.startswith("POL-"):
        return {"record_id": source_id, "text": policy_map.get(source_id, "not found")}

    masker = MaskingSession()
    masker.mask_id(alert_row["account_id"], "ACC")
    if alert_row["device_id"] != "unk":
        masker.mask_id(alert_row["device_id"], "DEV")

    tx_dt = int(alert_row["tx_dt"])
    if source_id.startswith("tx:"):
        raw = {
            "tx_id": int(alert_row["tx_id"]),
            "tx_dt": tx_dt,
            "tx_amt": float(alert_row["tx_amt"]),
            "product_cd": alert_row["product_cd"],
            "device_id": alert_row["device_id"],
        }
    elif source_id.startswith("prof:"):
        raw = get_account_profile(alert_row["account_id"])
    elif source_id.startswith("hist:"):
        raw = get_transaction_history(alert_row["account_id"], tx_dt)
    elif source_id.startswith("dev:"):
        raw = get_device_history(alert_row["device_id"], tx_dt)
        if raw.get("linked_account_count", 0) > 1:
            raw = {
                **raw,
                "device_id_note": "Coarse device+OS+browser signature; shared accounts do not prove one physical device.",
            }
    else:
        raw = {"status": "unknown_source_id"}

    return masker.sanitize_payload({"record_id": source_id, **raw})


def judge_one(client: genai.Client, statement: str, source_id: str, evidence: dict) -> tuple[JudgeVerdict, dict]:
    prompt = (
        "Does the cited record support the claim?\n"
        "Return 1 only if every factual detail and conclusion in the claim is backed by the record.\n"
        "Return 0 if it invents facts, cites the wrong record type, or overstates a coarse signal.\n\n"
        f"source_id: {source_id}\n"
        f"claim: {statement}\n"
        f"record: {json.dumps(evidence)}"
    )
    res = client.models.generate_content(
        model=JUDGE_MODEL,
        contents=prompt,
        config=types.GenerateContentConfig(
            response_mime_type="application/json",
            response_schema=JudgeVerdict,
            temperature=0,
        ),
    )
    usage = getattr(res, "usage_metadata", None)
    tokens = {
        "prompt_tokens": int(getattr(usage, "prompt_token_count", 0) or 0),
        "output_tokens": int(getattr(usage, "candidates_token_count", 0) or 0),
    }
    return JudgeVerdict.model_validate_json(res.text), tokens


def main(sleep_s: float = 5.0) -> None:
    rows = list(csv.DictReader(CSV_PATH.open(encoding="utf-8")))
    policy_map = {p["record_id"]: p["text"] for p in load_policies()}
    tx_ids = sorted({int(r["tx_id"]) for r in rows})

    with duckdb.connect(str(DB_PATH), read_only=True) as con:
        df = con.execute(
            """
            SELECT a.tx_id, a.tx_dt, a.account_id, a.device_id, a.tx_amt, t.product_cd
            FROM alerts a
            JOIN transactions t USING (tx_id)
            WHERE a.tx_id IN (SELECT * FROM UNNEST(?))
            """,
            [tx_ids],
        ).df()
        alerts_map = {int(r["tx_id"]): r for r in df.to_dict(orient="records")}

        client = genai.Client()
        for row in rows:
            if row.get("judge_label", "").strip() in {"0", "1"}:
                continue
            evidence = fetch_evidence(con, alerts_map[int(row["tx_id"])], row["source_id"], policy_map)
            try:
                verdict, tokens = judge_one(client, row["statement"], row["source_id"], evidence)
            except APIError as err:
                print(f"API error on tx_id={row['tx_id']}: {err}")
                time.sleep(60.0)
                continue

            verdict_int = int(verdict.supported)
            row["judge_label"] = str(verdict_int)

            with JUDGE_LOG_PATH.open("a", encoding="utf-8") as f:
                f.write(
                    json.dumps(
                        {
                            "tx_id": int(row["tx_id"]),
                            "source_id": row["source_id"],
                            "judge_label": verdict_int,
                            "reason": verdict.reason,
                            "tokens": tokens,
                        }
                    )
                    + "\n"
                )
            time.sleep(sleep_s)

    with CSV_PATH.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(
            f,
            fieldnames=["tx_id", "side", "source_id", "statement", "human_label", "judge_label"],
        )
        writer.writeheader()
        writer.writerows(rows)

    paired = [
        (int(r["human_label"]), int(r["judge_label"]))
        for r in rows
        if r["human_label"].strip() in {"0", "1"} and r["judge_label"].strip() in {"0", "1"}
    ]
    agree = sum(1 for h, j in paired if h == j)
    summary = {
        "judged": sum(1 for r in rows if r["judge_label"].strip() in {"0", "1"}),
        "judge_support_rate": round(
            sum(int(r["judge_label"]) for r in rows if r["judge_label"].strip() in {"0", "1"})
            / max(1, sum(1 for r in rows if r["judge_label"].strip() in {"0", "1"})),
            4,
        ),
        "paired_with_human": len(paired),
        "agreement_rate": round(agree / len(paired), 4) if paired else None,
        "confusion": {
            "human_1_judge_1": sum(1 for h, j in paired if h == 1 and j == 1),
            "human_0_judge_0": sum(1 for h, j in paired if h == 0 and j == 0),
            "human_1_judge_0": sum(1 for h, j in paired if h == 1 and j == 0),
            "human_0_judge_1": sum(1 for h, j in paired if h == 0 and j == 1),
        },
    }
    SUMMARY_PATH.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
