import pandas as pd
import numpy as np
from ranking.features import build_feature_df



def evaluate_top_k(df: pd.DataFrame, score_col: str, k: int = 100) -> dict:
    
    temp = df.copy()
    temp["day"] = np.floor(temp["tx_dt"] // 86400).astype(int)
    temp.sort_values(["day", score_col], ascending=[True, False]).reset_index(drop=True)
    top_k_df = temp.groupby("day").head(k)


    precision_at_k = top_k_df["is_fraud"].sum() / len(top_k_df)
    recall_at_k = top_k_df["is_fraud"].sum() / df["is_fraud"].sum()

    captured_dollars = top_k_df.loc[top_k_df["is_fraud"] == 1, "tx_amt"].sum()
    total_fraud_dollars = df.loc[df["is_fraud"] == 1, "tx_amt"].sum()
    fraud_value_pct = captured_dollars / total_fraud_dollars


df = build_feature_df()

train_df = df[(df["split"] == "train") & (df["is_label_mature"] == True)]
df[(df["split"] == "val") & (df["is_label_mature"] == True)]
test_df = df[df["split"] == "test"].copy()



