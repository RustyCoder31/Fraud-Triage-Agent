import csv
import random
from pathlib import Path

from eval.faithfulness import latest_ok_by_tx

RUNS_PATH = Path("logs/phase5_runs.jsonl")
OUT_CSV = Path("logs/claim_labels.csv")


def bucket(source_id: str) -> str:
    if source_id.startswith("POL-"):
        return "POL"
    return source_id.split(":", 1)[0]


def main(n_total: int = 60, seed: int = 42) -> None:
    rng = random.Random(seed)
    by_bucket: dict[str, list[dict]] = {}

    for rec in latest_ok_by_tx(RUNS_PATH):
        tx_id = int(rec["alert_tx_id"])
        out = rec["output"]
        for side, key in [("for", "evidence_for"), ("against", "evidence_against")]:
            for claim in out.get(key, []):
                row = {
                    "tx_id": tx_id,
                    "side": side,
                    "source_id": claim["source_id"],
                    "statement": claim["statement"],
                    "human_label": "",
                    "judge_label": "",
                }
                by_bucket.setdefault(bucket(claim["source_id"]), []).append(row)

    picked = []
    per_bucket = max(1, n_total // max(len(by_bucket), 1))
    for rows in by_bucket.values():
        rng.shuffle(rows)
        picked.extend(rows[:per_bucket])

    leftovers = [r for rows in by_bucket.values() for r in rows[per_bucket:]]
    rng.shuffle(leftovers)
    picked.extend(leftovers[: max(0, n_total - len(picked))])

    OUT_CSV.parent.mkdir(parents=True, exist_ok=True)
    with OUT_CSV.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(
            f,
            fieldnames=["tx_id", "side", "source_id", "statement", "human_label", "judge_label"],
        )
        writer.writeheader()
        writer.writerows(picked[:n_total])

    print(f"Wrote {min(n_total, len(picked))} claims to {OUT_CSV}")


if __name__ == "__main__":
    main()
