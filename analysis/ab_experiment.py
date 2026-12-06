"""Plan a reminder experiment; analyze only an actual randomized input file."""
import argparse
import csv
import math
from pathlib import Path
from statistics import NormalDist


def plan(control, mde, alpha=.05, power=.80):
    exposed = control + mde
    if not 0 < control < exposed < 1:
        raise ValueError("Expected 0 < control < control + mde < 1")
    midpoint = (control + exposed) / 2
    quantile = NormalDist().inv_cdf
    numerator = (
        quantile(1 - alpha / 2) * math.sqrt(2 * midpoint * (1 - midpoint))
        + quantile(power) * math.sqrt(control * (1 - control) + exposed * (1 - exposed))
    )
    return math.ceil((numerator / mde) ** 2)


def analyze(path, target_per_arm):
    counts = {"control": [0, 0], "treatment": [0, 0]}
    seen = set()
    with path.open(encoding="utf-8-sig", newline="") as source:
        reader = csv.DictReader(source)
        required = {"user_id", "variant", "purchased_7d", "window_complete"}
        if not required.issubset(reader.fieldnames or []):
            raise ValueError(f"Required columns: {sorted(required)}")
        for row in reader:
            user = row["user_id"].strip()
            arm = row["variant"].strip()
            buy = row["purchased_7d"].strip()
            if not user or user in seen or arm not in counts or buy not in {"0", "1"}:
                raise ValueError("Missing or duplicate assignment, invalid arm or invalid outcome")
            if row["window_complete"].strip() != "1":
                raise ValueError("Each randomized user must have a completed 7-day follow-up")
            seen.add(user)
            counts[arm][0] += 1
            counts[arm][1] += int(buy)
    n0, x0 = counts["control"]
    n1, x1 = counts["treatment"]
    if min(n0, n1) == 0:
        raise ValueError("Both experimental arms need users")
    expected = (n0 + n1) / 2
    srm_stat = ((n0 - expected)**2 + (n1 - expected)**2) / expected
    srm_p = math.erfc(math.sqrt(srm_stat / 2))
    print(f"control={n0}; treatment={n1}; sample_ratio_p={srm_p:.6g}")
    if srm_p < .01:
        raise ValueError("Sample ratio mismatch. Investigate randomization and logging.")
    if min(n0, n1) < target_per_arm:
        raise ValueError("Planned sample size not reached. Do not interpret efficacy yet.")
    if min(x0, x1, n0-x0, n1-x1) < 10:
        raise ValueError("Counts too small for the planned normal approximation.")
    p0, p1 = x0/n0, x1/n1
    delta = p1-p0
    pooled = (x0+x1)/(n0+n1)
    test_se = math.sqrt(pooled*(1-pooled)*(1/n0+1/n1))
    ci_se = math.sqrt(p0*(1-p0)/n0+p1*(1-p1)/n1)
    pvalue = math.erfc(abs(delta / test_se) / math.sqrt(2))
    margin = NormalDist().inv_cdf(.975) * ci_se
    print(f"control={p0:.3%}; treatment={p1:.3%}; delta={delta*100:.3f} pp")
    print(f"95% CI={(delta-margin)*100:.3f}, {(delta+margin)*100:.3f} pp; p={pvalue:.6g}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--control", type=float, default=.05)
    parser.add_argument("--mde", type=float, default=.01)
    parser.add_argument("--experiment", type=Path)
    args = parser.parse_args()
    n = plan(args.control, args.mde)
    print(f"Sample requirement: {n:,} per arm, {2*n:,} total (1:1, alpha=.05, power=.80)")
    if args.experiment:
        analyze(args.experiment, n)
    else:
        print("Planning only. No randomized outcomes were supplied.")
