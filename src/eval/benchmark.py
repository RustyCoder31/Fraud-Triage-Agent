import json
from pathlib import Path
import numpy as np

RUNS_PATH = Path("logs/phase5_runs.jsonl")
OUT_PATH = Path("logs/benchmark_summary.json")


def main() -> None:
    records = [
        json.loads(line)
        for line in RUNS_PATH.read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]

    ok = [r for r in records if r.get("output") is not None]
    failed = [r for r in records if r.get("output") is None]

    lat_all = [r["latency_ms"] for r in records]
    lat_ok = [r["latency_ms"] for r in ok]

    prompt_toks = sum(r["tokens"]["prompt_tokens"] for r in records)
    output_toks = sum(r["tokens"]["output_tokens"] for r in records)
    retries = sum(1 for r in records if len(r.get("prompts", [])) > 2)

    summary = {
        "attempts": len(records),
        "succeeded": len(ok),
        "failed": len(failed),
        "failure_rate": round(len(failed) / len(records), 4) if records else 0.0,
        "retries": retries,
        "median_latency_ms_ok": round(float(np.median(lat_ok)), 1) if lat_ok else 0.0,
        "p95_latency_ms_ok": round(float(np.percentile(lat_ok, 95)), 1) if lat_ok else 0.0,
        "median_latency_ms_all": round(float(np.median(lat_all)), 1) if lat_all else 0.0,
        "avg_prompt_tokens_per_dossier": round(prompt_toks / len(ok), 1) if ok else 0.0,
        "avg_output_tokens_per_dossier": round(output_toks / len(ok), 1) if ok else 0.0,
        "billed_usd": 0.0,
    }

    OUT_PATH.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
