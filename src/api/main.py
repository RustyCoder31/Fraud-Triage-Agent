import os
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
import duckdb
from fastapi import FastAPI, HTTPException, Path as FastAPIPath, Query
from google.genai.errors import APIError
from agent.investigation_agent import run_investigation
from agent.schema import InvestigationDossier
from datetime import datetime, timezone
from typing import Literal
from pydantic import BaseModel, Field


DB_PATH = os.getenv("DB_PATH", "data/processed/fraud.duckdb")

app = FastAPI(title="Fraud Triage Agent API")

allowed_origins = [
    origin.strip()
    for origin in os.getenv("ALLOWED_ORIGINS", "http://localhost:5173").split(",")
    if origin.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_origin_regex=r"https://.*\.vercel\.app",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/alerts/days")
def list_alert_days() -> list[int]:
    with duckdb.connect(DB_PATH, read_only=True) as con:
        rows = con.execute("SELECT DISTINCT day FROM alerts ORDER BY day ASC").fetchall()
    return [int(r[0]) for r in rows]

@app.get("/alerts")
def get_alerts(
    day: int | None = Query(default=None, ge=0),
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
) -> list[dict]:
    with duckdb.connect(DB_PATH, read_only=True) as con:
        if day is None:
            row = con.execute("SELECT MIN(day) FROM alerts").fetchone()
            if not row or row[0] is None:
                raise HTTPException(status_code=404, detail="No alerts found in database.")
            day = int(row[0])

        df = con.execute(
            """
            SELECT a.tx_id, a.day, a.tx_dt, a.account_id, a.device_id,
                   a.tx_amt, a.xgb_score, a.daily_rank, t.product_cd
            FROM alerts a
            JOIN transactions t USING (tx_id)
            WHERE a.day = ? AND a.daily_rank <= 100
            ORDER BY a.daily_rank ASC
            LIMIT ? OFFSET ?
            """,
            [day, limit, offset],
        ).df()

    return df.to_dict(orient="records")


@app.post("/investigate/{tx_id}", response_model=InvestigationDossier)
def investigate_alert(
    tx_id: int = FastAPIPath(..., ge=1),) -> InvestigationDossier:
    with duckdb.connect(DB_PATH, read_only=True) as con:
        df = con.execute(
            """
            SELECT a.tx_id, a.tx_dt, a.account_id, a.device_id, a.tx_amt, t.product_cd
            FROM alerts a
            JOIN transactions t USING (tx_id)
            WHERE a.tx_id = ?
            LIMIT 1
            """,
            [tx_id],
        ).df()

    if df.empty:
        raise HTTPException(status_code=404, detail=f"Alert tx_id={tx_id} not found.")

    alert = df.iloc[0].to_dict()

    try:
        dossier, _ = run_investigation(alert)
    except APIError as err:
        code = getattr(err, "code", None)
        status = 503 if code in {429, 503} else 502
        raise HTTPException(
            status_code=status,
            detail=f"Upstream model unavailable ({code}): {err}",
        ) from err
    except RuntimeError as err:
        raise HTTPException(status_code=502, detail=str(err)) from err

    return dossier


class AnalystDecisionRequest(BaseModel):
    decision: Literal["Verify with customer", "Escalate", "Dismiss"]
    analyst_note: str = Field(default="", max_length=1000)

class AnalystDecisionRecord(BaseModel):
    tx_id: int
    decision: str
    analyst_note: str
    decided_at: str

def _ensure_decisions_table(con: duckdb.DuckDBPyConnection) -> None:
    con.execute(
        """
        CREATE TABLE IF NOT EXISTS analyst_decisions (
            tx_id BIGINT,
            decision VARCHAR,
            analyst_note VARCHAR,
            decided_at VARCHAR
        )
        """
    )

@app.post("/decisions/{tx_id}", response_model=AnalystDecisionRecord)
def record_decision(
    body: AnalystDecisionRequest,
    tx_id: int = FastAPIPath(..., ge=1),) -> AnalystDecisionRecord:

    decided_at = datetime.now(timezone.utc).isoformat()

    with duckdb.connect(DB_PATH) as con:
        exists = con.execute("SELECT 1 FROM alerts WHERE tx_id = ? LIMIT 1", [tx_id]).fetchone()
        if not exists:
            raise HTTPException(status_code=404, detail=f"Alert tx_id={tx_id} not found.")

        _ensure_decisions_table(con)
        con.execute(
            "INSERT INTO analyst_decisions (tx_id, decision, analyst_note, decided_at) VALUES (?, ?, ?, ?)",
            [tx_id, body.decision, body.analyst_note.strip(), decided_at],
        )

    return AnalystDecisionRecord(
        tx_id=tx_id,
        decision=body.decision,
        analyst_note=body.analyst_note.strip(),
        decided_at=decided_at,
    )

@app.get("/decisions", response_model=list[AnalystDecisionRecord])
def list_decisions() -> list[dict]:
    with duckdb.connect(DB_PATH) as con:
        _ensure_decisions_table(con)
        df = con.execute(
            "SELECT tx_id, decision, analyst_note, decided_at FROM analyst_decisions ORDER BY decided_at DESC"
        ).df()
    return df.to_dict(orient="records")


@app.get("/")
def health_check() -> dict:
    return {"status": "ok", "service": "Fraud Triage Agent API"}
