"""Build RFM segments and evaluate two time-split purchase models."""
from pathlib import Path

import numpy as np
import pandas as pd
from lightgbm import LGBMClassifier
from sklearn.cluster import KMeans
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, roc_auc_score
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import FunctionTransformer, StandardScaler

PROCESSED = Path("data/processed")
OUTPUTS = Path("outputs")
SEED = 42
FEATURES = ["views_14d", "carts_14d", "active_days_14d", "days_since_active", "cart_days_14d"]


def segment_users():
    data = pd.read_csv(PROCESSED / "rfm_features.csv").sort_values("user_id")
    fields = ["recency_days", "purchase_days", "recorded_amount"]
    values = np.log1p(data[fields])
    train = values.sample(min(60_000, len(values)), random_state=SEED)
    scaler = StandardScaler().fit(train)
    kmeans = KMeans(n_clusters=4, n_init=10, random_state=SEED)
    kmeans.fit(scaler.transform(train))
    data["cluster"] = kmeans.predict(scaler.transform(values))
    amount_q75 = data["recorded_amount"].quantile(0.75)
    data["segment"] = np.select(
        [data["recency_days"].ge(30),
         data["recency_days"].le(14) & data["recorded_amount"].ge(amount_q75)],
        ["dormant_30d", "recent_high_value"], default="potential"
    )
    data.groupby(["segment", "cluster"], as_index=False).agg(
        users=("user_id", "size"),
        median_recency_days=("recency_days", "median"),
        median_purchase_days=("purchase_days", "median"),
        median_amount=("recorded_amount", "median"),
    ).to_csv(OUTPUTS / "segments_summary.csv", index=False)
    data[["user_id", "segment", "cluster"]].to_csv(
        PROCESSED / "rfm_assignments.csv", index=False
    )


def metrics(model_name, split_name, part, scores):
    y = part["buy_7d"].to_numpy()
    k = max(1, int(np.ceil(len(y) * .10)))
    order = np.lexsort((part["user_id"].to_numpy(), -scores))
    top_rate = y[order[:k]].mean()
    return {
        "model": model_name, "split": split_name, "users": len(y),
        "base_rate": y.mean(), "average_precision": average_precision_score(y, scores),
        "roc_auc": roc_auc_score(y, scores), "top_10pct_buy_rate": top_rate,
        "top_10pct_lift": top_rate / y.mean(),
    }


def purchase_models():
    data = pd.read_csv(PROCESSED / "model_features.csv").sort_values(["cutoff", "user_id"])
    train, val, test = (data.loc[data["split"].eq(key)].copy() for key in ["train", "validation", "test"])
    if not (train["cutoff"].max() < val["cutoff"].min() < test["cutoff"].min()):
        raise ValueError("Expected strictly ordered time splits")
    if any(part["buy_7d"].nunique() != 2 for part in [train, val, test]):
        raise ValueError("Each split requires both label values")
    models = {
        "logistic": make_pipeline(FunctionTransformer(np.log1p), StandardScaler(),
                                  LogisticRegression(max_iter=500, random_state=SEED)),
        "lightgbm": LGBMClassifier(n_estimators=120, num_leaves=15, learning_rate=.05,
                                   n_jobs=4, random_state=SEED, verbosity=-1),
    }
    rows = []
    for name, model in models.items():
        model.fit(train[FEATURES], train["buy_7d"])
        rows.append(metrics(name, "validation", val, model.predict_proba(val[FEATURES])[:, 1]))
    winner = max(rows, key=lambda row: row["average_precision"])["model"]
    scores = models[winner].predict_proba(test[FEATURES])[:, 1]
    rows.append(metrics(winner, "test", test, scores))
    scores_table = test[["user_id", "cutoff"]].assign(purchase_score=scores)
    scores_table = scores_table.sort_values(
        ["purchase_score", "user_id"], ascending=[False, True], ignore_index=True
    )
    scores_table["top_10pct"] = scores_table.index < int(np.ceil(len(scores_table) * .10))
    scores_table.to_csv(PROCESSED / "test_propensity.csv", index=False)
    pd.DataFrame(rows).to_csv(OUTPUTS / "model_metrics.csv", index=False)

    sample = val[FEATURES].sample(min(2000, len(val)), random_state=SEED)
    contributions = models["lightgbm"].booster_.predict(sample, pred_contrib=True)
    raw_scores = models["lightgbm"].booster_.predict(sample, raw_score=True)
    np.testing.assert_allclose(contributions.sum(axis=1), raw_scores, atol=1e-7)
    pd.DataFrame({
        "feature": FEATURES,
        "mean_abs_shap": np.abs(contributions[:, :-1]).mean(axis=0),
        "mean_shap": contributions[:, :-1].mean(axis=0),
    }).sort_values("mean_abs_shap", ascending=False).to_csv(
        OUTPUTS / "lightgbm_shap_validation.csv", index=False
    )


if __name__ == "__main__":
    OUTPUTS.mkdir(exist_ok=True)
    segment_users()
    purchase_models()
    print("PASS: RFM segmentation, temporal model evaluation and SHAP identity")
