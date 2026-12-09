import pandas as pd
import numpy as np




def score_rules(df: pd.DataFrame) -> pd.Series:
    score = pd.Series(0.0, index=df.index, dtype=float)

    # Rule 1 (POL-01 — New Device + Spend Spike)
    score += np.where((df["is_first_seen_device"] == 1) & (df["amt_vs_account_avg"] > 3.0), 0.50, 0.0)

    #Rule 2 (POL-02 — Rapid 1-Hour Velocity):
    score += np.where(df["tx_count_1h"] >= 3, 0.30, 0.0)

    #Rule 3 (POL-03 / POL-05 — New Email Domain + High Amount)
    score += np.where((df["is_first_seen_email_domain"] == 1) & (df["tx_amt"] > 250.0), 0.20, 0.0)

    score += 0.01 * (np.log1p(df["tx_amt"].clip(lower=0)) / 10.0)


    return score