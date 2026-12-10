import pandas as pd
import numpy as np
from src.ranking.features import build_feature_df, FEATURE_COLS
import duckdb
from src.ranking.rules import score_rules

from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

from xgboost import XGBClassifier





def evaluate_top_k(df: pd.DataFrame, score_col: str, k: int = 100) -> dict:
    temp = df.copy()
    temp["day"] = (temp["tx_dt"] // 86400).astype(int)
    temp = temp.sort_values(
        ["day", score_col, "tx_id"],
        ascending=[True, False, True],
    ).reset_index(drop=True)
    top_k_df = temp.groupby("day", sort=False).head(k)

    tp = int(top_k_df["is_fraud"].sum())
    total_fraud = int(df["is_fraud"].sum())
    captured_dollars = float(top_k_df.loc[top_k_df["is_fraud"] == 1, "tx_amt"].sum())
    total_fraud_dollars = float(df.loc[df["is_fraud"] == 1, "tx_amt"].sum())

    return {
        "precision_at_k": tp / len(top_k_df) if len(top_k_df) else 0.0,
        "recall_at_k": tp / total_fraud if total_fraud else 0.0,
        "fraud_value_captured": captured_dollars,
        "fraud_value_pct": captured_dollars / total_fraud_dollars if total_fraud_dollars else 0.0,
    }


def fit_tune_logreg(train_df, val_df, k: int = 100):
    X_train = train_df[FEATURE_COLS]
    y_train = train_df["is_fraud"]
    X_val = val_df[FEATURE_COLS]

    best_c = None
    best_val_pct = -1.0
    best_model = None

    for c in [0.01, 0.1, 1.0, 10.0]:
        model = Pipeline([
            ("scaler", StandardScaler()),
            ("clf", LogisticRegression(C=c, max_iter=1000, class_weight="balanced")),
        ])
        model.fit(X_train, y_train)

        scored_val = val_df.copy()
        scored_val["logreg_score"] = model.predict_proba(X_val)[:, 1]
        val_pct = evaluate_top_k(scored_val, "logreg_score", k=k)["fraud_value_pct"]

        if val_pct > best_val_pct:
            best_val_pct = val_pct
            best_c = c
            best_model = model

    return best_model, best_c, best_val_pct


def fit_tune_xgb(train_df, val_df, k: int = 100):
    X_train = train_df[FEATURE_COLS]
    y_train = train_df["is_fraud"]
    X_val = val_df[FEATURE_COLS]

    pos_weight = float((y_train == 0).sum()) / max(int((y_train == 1).sum()), 1)

    best_params = None
    best_val_pct = -1.0
    best_model = None

    for max_depth, learning_rate in [(3, 0.05), (4, 0.05), (4, 0.1), (6, 0.05)]:
        model = XGBClassifier(
            n_estimators=250,
            max_depth=max_depth,
            learning_rate=learning_rate,
            subsample=0.8,
            colsample_bytree=0.8,
            scale_pos_weight=pos_weight,
            eval_metric="logloss",
            random_state=42,
            n_jobs=-1,
        )
        model.fit(X_train, y_train)

        scored_val = val_df.copy()
        scored_val["xgb_score"] = model.predict_proba(X_val)[:, 1]
        val_pct = evaluate_top_k(scored_val, "xgb_score", k=k)["fraud_value_pct"]

        if val_pct > best_val_pct:
            best_val_pct = val_pct
            best_params = (max_depth, learning_rate)
            best_model = model

    return best_model, best_params, best_val_pct




ALERT_COLS = [
    "tx_id",
    "tx_dt",
    "day",
    "account_id",
    "device_id",
    "tx_amt",
    "is_fraud",
    "rule_score",
    "logreg_score",
    "xgb_score",
    "daily_rank",
]


def save_alerts(test_df: pd.DataFrame, db_path: str = "data/processed/fraud.duckdb") -> None:
    alerts_df = test_df.copy()
    alerts_df["day"] = (alerts_df["tx_dt"] // 86400).astype(int)
    alerts_df = alerts_df.sort_values(
        ["day", "xgb_score", "tx_id"],
        ascending=[True, False, True],
    ).reset_index(drop=True)
    alerts_df["daily_rank"] = alerts_df.groupby("day", sort=False).cumcount() + 1
    alerts_df = alerts_df[ALERT_COLS]

    with duckdb.connect(str(db_path)) as con:
        con.register("alerts_df", alerts_df)
        con.execute("CREATE OR REPLACE TABLE alerts AS SELECT * FROM alerts_df")


def main(k: int = 100) -> None:
    df = build_feature_df()
    train_df = df[(df["split"] == "train") & (df["is_label_mature"] == True)]
    val_df = df[(df["split"] == "val") & (df["is_label_mature"] == True)].copy()
    test_df = df[df["split"] == "test"].copy()

    logreg_model, best_c, logreg_val = fit_tune_logreg(train_df, val_df, k=k)
    xgb_model, best_xgb, xgb_val = fit_tune_xgb(train_df, val_df, k=k)
    print(f"Val winner -> LogReg C={best_c} ({logreg_val:.1%}) | XGB {best_xgb} ({xgb_val:.1%})")

    test_df["rule_score"] = score_rules(test_df)
    test_df["logreg_score"] = logreg_model.predict_proba(test_df[FEATURE_COLS])[:, 1]
    test_df["xgb_score"] = xgb_model.predict_proba(test_df[FEATURE_COLS])[:, 1]

    print("\nModel | Precision@100 | Recall@100 | Fraud Value ($) | Fraud Value (%)")
    print("--- | ---: | ---: | ---: | ---:")
    for name, col in [
        ("Rules", "rule_score"),
        ("Logistic Regression", "logreg_score"),
        ("XGBoost", "xgb_score"),
    ]:
        m = evaluate_top_k(test_df, col, k=k)
        print(
            f"{name} | {m['precision_at_k']:.2%} | {m['recall_at_k']:.2%} | "
            f"${m['fraud_value_captured']:,.2f} | {m['fraud_value_pct']:.2%}"
        )

    save_alerts(test_df)


if __name__ == "__main__":
    main()



