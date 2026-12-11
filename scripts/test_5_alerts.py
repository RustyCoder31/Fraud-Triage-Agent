
import duckdb
from agent.investigation_agent import run_investigation
from agent.schema import validate_citation
import time
from google.genai.errors import APIError

with duckdb.connect('data/processed/fraud.duckdb', read_only=True) as con:
    alerts = con.execute('''
        (SELECT a.tx_id, a.tx_dt, a.account_id, a.device_id, a.tx_amt, t.product_cd
         FROM alerts a JOIN transactions t USING (tx_id)
         WHERE a.daily_rank <= 10 AND a.device_id != 'unk' LIMIT 3)
        UNION ALL
        (SELECT a.tx_id, a.tx_dt, a.account_id, a.device_id, a.tx_amt, t.product_cd
         FROM alerts a JOIN transactions t USING (tx_id)
         WHERE a.daily_rank <= 100 AND a.device_id = 'unk' LIMIT 2)
    ''').df().to_dict(orient='records')

sleep = float(30.0)

for alert in alerts:
    time.sleep(sleep)
    try:
        dossier, handler = run_investigation(alert)
    except APIError as err:
        print(alert["tx_id"], "API error:", err)
        time.sleep(sleep)
        continue
    time.sleep(sleep)

