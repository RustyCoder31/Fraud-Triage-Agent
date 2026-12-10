import duckdb
import pandas as pd
import pytest

from ranking.features import build_feature_df
from ranking.rules import score_rules


def _write_tx(db_path, rows: list[tuple]) -> None:
    df = pd.DataFrame(
        rows,
        columns=[
            "tx_id",
            "tx_dt",
            "account_id",
            "device_id",
            "email_domain",
            "split",
            "is_label_mature",
            "is_fraud",
            "tx_amt",
        ],
    )
    with duckdb.connect(str(db_path)) as con:
        con.register("df", df)
        con.execute("CREATE OR REPLACE TABLE transactions AS SELECT * FROM df")


def test_features_past_only_and_no_future_leakage(tmp_path):
    db_path = tmp_path / "tiny.duckdb"
    base_rows = [
        (1, 86400, "A1", "D1", "gmail.com", "train", True, 0, 100.0),
        (2, 87000, "A1", "D2", "gmail.com", "train", True, 0, 300.0),
        (3, 87000, "A1", "unk", "yahoo.com", "train", True, 0, 50.0),
    ]
    _write_tx(db_path, base_rows)
    before = build_feature_df(str(db_path)).set_index("tx_id")

    assert before.loc[1, "prior_tx_count"] == 0
    assert before.loc[1, "amt_vs_account_avg"] == pytest.approx(1.0)
    assert before.loc[2, "prior_tx_count"] == 1
    assert before.loc[2, "amt_vs_account_avg"] == pytest.approx(3.0)
    assert before.loc[2, "tx_count_1h"] == 1
    assert before.loc[2, "is_first_seen_device"] == 1
    assert before.loc[2, "is_first_seen_email_domain"] == 0
    assert before.loc[3, "is_first_seen_device"] == 0
    assert before.loc[3, "is_first_seen_email_domain"] == 1

    future_row = (4, 87100, "A1", "D2", "gmail.com", "train", True, 1, 10000.0)
    _write_tx(db_path, base_rows + [future_row])
    after = build_feature_df(str(db_path)).set_index("tx_id")

    check_cols = [
        "prior_tx_count",
        "amt_vs_account_avg",
        "tx_count_1h",
        "tx_count_24h",
        "is_first_seen_device",
        "is_first_seen_email_domain",
        "hour_of_day",
    ]
    pd.testing.assert_series_equal(before.loc[2, check_cols], after.loc[2, check_cols])


def test_rules_ordering_and_amount_tie_break():
    df = pd.DataFrame(
        [
            {
                "is_first_seen_device": 0,
                "amt_vs_account_avg": 1.0,
                "tx_count_1h": 0,
                "is_first_seen_email_domain": 0,
                "tx_amt": 50.0,
            },
            {
                "is_first_seen_device": 1,
                "amt_vs_account_avg": 3.0,
                "tx_count_1h": 0,
                "is_first_seen_email_domain": 0,
                "tx_amt": 50.0,
            },
            {
                "is_first_seen_device": 1,
                "amt_vs_account_avg": 3.5,
                "tx_count_1h": 0,
                "is_first_seen_email_domain": 0,
                "tx_amt": 50.0,
            },
            {
                "is_first_seen_device": 1,
                "amt_vs_account_avg": 3.5,
                "tx_count_1h": 0,
                "is_first_seen_email_domain": 0,
                "tx_amt": 2000.0,
            },
        ]
    )

    scores = score_rules(df)
    assert scores.iloc[2] > scores.iloc[0]
    assert scores.iloc[2] > scores.iloc[1]
    assert scores.iloc[3] > scores.iloc[2]
