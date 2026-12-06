.headers off
.mode csv

SET threads = 4;
SET memory_limit = '5GB';
SET temp_directory = 'database/duckdb_tmp';

-- 1. Read the two original files and check the data.
CREATE OR REPLACE TEMP MACRO read_events(file_path) AS TABLE
    SELECT event_time, event_type, user_id, user_session
    FROM read_csv_auto(file_path, types = {'event_time': 'TIMESTAMP'});

CREATE OR REPLACE TEMP VIEW raw_events AS
    SELECT DATE '2019-10-01' AS month, *
    FROM read_events('data/raw/2019-Oct.csv')
    UNION ALL
    SELECT DATE '2019-11-01' AS month, *
    FROM read_events('data/raw/2019-Nov.csv');

CREATE OR REPLACE TABLE qa_month AS
SELECT month,
       COUNT(*) AS event_rows,
       MIN(event_time) AS first_event_utc,
       MAX(event_time) AS last_event_utc,
       COUNT(*) FILTER (WHERE event_type = 'view') AS view_events,
       COUNT(*) FILTER (WHERE event_type = 'cart') AS cart_events,
       COUNT(*) FILTER (WHERE event_type = 'purchase') AS purchase_events,
       COUNT(*) FILTER (WHERE event_type IS NULL OR event_type NOT IN
           ('view', 'cart', 'purchase')) AS other_events,
       COUNT(*) FILTER (WHERE user_id IS NULL) AS missing_user_id,
       COUNT(*) FILTER (
           WHERE NULLIF(TRIM(user_session), '') IS NULL
       ) AS missing_session_id,
       COUNT(*) FILTER (WHERE event_time IS NULL) AS missing_event_time,
       COUNT(*) FILTER (
           WHERE DATE_TRUNC('month', event_time) <> month
       ) AS outside_source_month
FROM raw_events
GROUP BY month;

SELECT CASE WHEN COUNT(*) = 2 AND BOOL_AND(
    (month = DATE '2019-10-01' AND event_rows = 42448764)
    OR (month = DATE '2019-11-01' AND event_rows = 67501979)
) THEN 'PASS: raw row counts' ELSE ERROR('Unexpected raw row counts') END
FROM qa_month;

-- 2. Find the ordered funnel stages within each user session.
CREATE OR REPLACE TEMP MACRO session_funnel(file_path) AS TABLE
WITH events AS NOT MATERIALIZED (
    SELECT * FROM read_events(file_path)
    WHERE user_id IS NOT NULL AND event_time IS NOT NULL
      AND NULLIF(TRIM(user_session), '') IS NOT NULL
),
bounds AS (
    SELECT user_id, user_session,
           MIN(event_time) FILTER (WHERE event_type = 'view') AS viewed_at,
           MAX(event_time) FILTER (WHERE event_type = 'purchase') AS bought_at
    FROM events
    WHERE event_type IN ('view', 'purchase')
    GROUP BY user_id, user_session
    HAVING viewed_at IS NOT NULL
),
first_cart AS (
    SELECT b.user_id, b.user_session, b.bought_at,
           MIN(c.event_time) AS carted_at
    FROM bounds b
    LEFT JOIN events c
      ON c.user_id = b.user_id AND c.user_session = b.user_session
     AND c.event_type = 'cart' AND c.event_time > b.viewed_at
    GROUP BY b.user_id, b.user_session, b.bought_at
)
SELECT carted_at::DATE AS cart_day,
       COALESCE(bought_at > carted_at, FALSE) AS did_purchase
FROM first_cart;

CREATE OR REPLACE TEMP TABLE sessions AS
SELECT DATE '2019-10-01' AS month, *
FROM session_funnel('data/raw/2019-Oct.csv');

INSERT INTO sessions
SELECT DATE '2019-11-01' AS month, *
FROM session_funnel('data/raw/2019-Nov.csv');

CREATE OR REPLACE TABLE monthly_funnel AS
SELECT month,
       COUNT(*) AS viewed,
       COUNT(cart_day) AS carted,
       COUNT(*) FILTER (WHERE did_purchase) AS purchased,
       ROUND(100.0 * carted / NULLIF(viewed, 0), 2) AS view_to_cart_pct,
       ROUND(100.0 * purchased / NULLIF(carted, 0), 2) AS cart_to_buy_pct,
       ROUND(100.0 * purchased / NULLIF(viewed, 0), 2) AS view_to_buy_pct
FROM sessions
GROUP BY month;

SELECT CASE WHEN COUNT(*) = 2 AND BOOL_AND(
    viewed > 0 AND viewed >= carted AND carted >= purchased
) THEN 'PASS: funnel stage counts' ELSE ERROR('Invalid funnel stage counts') END
FROM monthly_funnel;

-- 3. Check daily cohorts, hourly event counts and the sensitivity result.
CREATE OR REPLACE TABLE daily_cart_funnel AS
SELECT month, cart_day, COUNT(*) AS carted,
       COUNT(*) FILTER (WHERE did_purchase) AS purchased,
       ROUND(100.0 * purchased / carted, 4) AS cart_to_buy_pct
FROM sessions
WHERE cart_day IS NOT NULL
GROUP BY month, cart_day;

CREATE OR REPLACE TABLE hourly_events AS
WITH hours AS (
    SELECT hour_utc FROM RANGE(
        TIMESTAMP '2019-11-14 00:00:00',
        TIMESTAMP '2019-11-18 00:00:00',
        INTERVAL '1 hour'
    ) AS calendar(hour_utc)
),
event_counts AS (
    SELECT DATE_TRUNC('hour', event_time) AS hour_utc,
           COUNT(*) FILTER (WHERE event_type = 'view') AS view_events,
           COUNT(*) FILTER (WHERE event_type = 'cart') AS cart_events,
           COUNT(*) FILTER (WHERE event_type = 'purchase') AS purchase_events
    FROM read_events('data/raw/2019-Nov.csv')
    WHERE event_time >= TIMESTAMP '2019-11-14 00:00:00'
      AND event_time < TIMESTAMP '2019-11-18 00:00:00'
    GROUP BY hour_utc
)
SELECT h.hour_utc,
       COALESCE(e.view_events, 0) AS view_events,
       COALESCE(e.cart_events, 0) AS cart_events,
       COALESCE(e.purchase_events, 0) AS purchase_events
FROM hours h
LEFT JOIN event_counts e USING (hour_utc);

CREATE OR REPLACE TABLE daily_anomaly AS
SELECT hour_utc::DATE AS event_day,
       SUM(view_events) AS view_events,
       SUM(cart_events) AS cart_events,
       SUM(purchase_events) AS purchase_events
FROM hourly_events
GROUP BY event_day;

CREATE OR REPLACE TABLE sensitivity AS
WITH scopes(scope, month, exclude_window) AS (
    VALUES ('oct_full', DATE '2019-10-01', FALSE),
           ('nov_full', DATE '2019-11-01', FALSE),
           ('nov_exclude_14_17', DATE '2019-11-01', TRUE)
)
SELECT scope, SUM(carted) AS carted, SUM(purchased) AS purchased,
       ROUND(100.0 * SUM(purchased) / NULLIF(SUM(carted), 0), 2) AS cart_to_buy_pct
FROM scopes
JOIN daily_cart_funnel USING (month)
WHERE NOT exclude_window
   OR NOT (cart_day BETWEEN DATE '2019-11-14' AND DATE '2019-11-17')
GROUP BY scope;

SELECT CASE WHEN COUNT(*) = 96 AND
    SUM(purchase_events) FILTER (WHERE hour_utc::DATE = DATE '2019-11-15') = 0
    THEN 'PASS: hourly coverage and Nov 15 purchase-record check'
    ELSE ERROR('Unexpected hourly coverage or Nov 15 purchase count') END
FROM hourly_events;

SELECT CASE WHEN COUNT(*) = 2 AND BOOL_AND(
    f.carted = d.carted AND f.purchased = d.purchased
) THEN 'PASS: daily cohorts reconcile to monthly totals'
  ELSE ERROR('Daily and monthly funnel counts differ') END
FROM monthly_funnel f
JOIN (
    SELECT month, SUM(carted) AS carted, SUM(purchased) AS purchased
    FROM daily_cart_funnel GROUP BY month
) d USING (month);

-- 4. Export tables that open in Excel and build a local HTML dashboard.
COPY (SELECT * FROM qa_month ORDER BY month)
TO 'outputs/qa_month.csv' (HEADER);
COPY (SELECT * FROM monthly_funnel ORDER BY month)
TO 'outputs/monthly_funnel.csv' (HEADER);
COPY (SELECT * FROM daily_cart_funnel ORDER BY month, cart_day)
TO 'outputs/daily_cart_funnel.csv' (HEADER);
COPY (SELECT * FROM hourly_events ORDER BY hour_utc)
TO 'outputs/hourly_events.csv' (HEADER);
COPY (SELECT * FROM daily_anomaly ORDER BY event_day)
TO 'outputs/daily_anomaly.csv' (HEADER);
COPY (SELECT * FROM sensitivity ORDER BY scope)
TO 'outputs/sensitivity.csv' (HEADER);

.headers off
.mode list
.once dashboard/ecommerce_funnel.html
WITH rates AS (
    SELECT month, 1 AS position, 'View to cart' AS stage, view_to_cart_pct AS rate
    FROM monthly_funnel
    UNION ALL
    SELECT month, 2, 'Cart to purchase', cart_to_buy_pct FROM monthly_funnel
    UNION ALL
    SELECT month, 3, 'View to purchase', view_to_buy_pct FROM monthly_funnel
),
bars AS (
    SELECT STRING_AGG(PRINTF(
        '<div class="row"><span>%s / %s</span><progress max="100" value="%.2f" aria-label="%s %s"></progress><b>%.2f%%</b></div>',
        stage, STRFTIME(month, '%b'), rate, stage, STRFTIME(month, '%b'), rate
    ), '' ORDER BY position, month) AS html
    FROM rates
),
daily AS (
    SELECT STRING_AGG(PRINTF(
        '<tr><th scope="row">%s</th><td>%d</td><td>%d</td><td>%d</td></tr>',
        CAST(event_day AS VARCHAR), view_events, cart_events, purchase_events
    ), '' ORDER BY event_day) AS html FROM daily_anomaly
),
checks AS (
    SELECT STRING_AGG(PRINTF('<tr><th scope="row">%s</th><td>%d</td><td>%d</td><td>%.2f%%</td></tr>',
        REPLACE(scope, '_', ' '), carted, purchased, cart_to_buy_pct
    ), '' ORDER BY scope) AS html FROM sensitivity
)
SELECT $$<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Ecommerce conversion | Oct-Nov 2019</title>
<style>
body{font:16px/1.55 system-ui;color:#172b2b;background:#f1f5f4;margin:0}
main{max-width:900px;margin:40px auto;padding:0 20px}h1{font-size:clamp(26px,5vw,42px);line-height:1.1}
section{background:white;padding:24px;border:1px solid #d6e2df;border-radius:10px;margin:20px 0;overflow-x:auto}
h2{margin:0 0 12px;font-size:22px}.row{display:grid;grid-template-columns:1.6fr 2.5fr 5em;gap:12px;align-items:center;margin:8px 0}
.row b,td{text-align:right;font-variant-numeric:tabular-nums}progress{width:100%;accent-color:#08776b}
table{border-collapse:collapse;width:100%}th,td{padding:7px 8px;border-bottom:1px solid #d6e2df}
th{text-align:left}a{color:#056358}
</style>
<main><h1>Ecommerce conversion</h1><p>October and November 2019 &middot; Ordered user-session funnel</p>
<section><h2>Monthly conversion</h2>$$ || bars.html ||
$$<p><a href="../outputs/monthly_funnel.csv">Download monthly counts</a></p></section>
<section><h2>November 14&ndash;17: recorded events (UTC)</h2><table>
<thead><tr><th>Date</th><th>Views</th><th>Carts</th><th>Purchases</th></tr></thead><tbody>$$ || daily.html ||
$$</tbody></table><p><a href="../outputs/hourly_events.csv">Download hourly counts</a></p></section>
<section><h2>Cart-to-purchase sensitivity</h2>
<p>November exclusion is based on the date of the first qualifying cart in the session.</p>
<table><thead><tr><th>Scope</th><th>Carted</th><th>Purchased</th><th>Rate</th></tr></thead><tbody>$$ ||
checks.html || $$</tbody></table></section></main></html>$$
FROM bars, daily, checks;
