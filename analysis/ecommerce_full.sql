.headers off
.mode csv
SET threads = 4;
SET memory_limit = '5GB';
SET temp_directory = 'database/duckdb_tmp';

-- 01. Clean and type events. Keep raw inputs intact.
CREATE OR REPLACE TEMP VIEW raw AS
SELECT * FROM read_csv(
    ['data/raw/2019-Oct.csv', 'data/raw/2019-Nov.csv'],
    header = true, types = {'event_time': 'VARCHAR', 'price': 'VARCHAR'}
);
CREATE OR REPLACE TEMP VIEW typed AS
SELECT TRY_CAST(REGEXP_REPLACE(event_time, ' UTC$', '') AS TIMESTAMP) AS ts,
       event_type, product_id, category_id,
       NULLIF(TRIM(category_code), '') AS category_code,
       NULLIF(TRIM(brand), '') AS brand,
       TRY_CAST(price AS DECIMAL(18,2)) AS price,
       user_id, NULLIF(TRIM(user_session), '') AS session_id
FROM raw;
COPY (
    SELECT *, ts::DATE AS day
    FROM typed
    WHERE ts >= TIMESTAMP '2019-10-01'
      AND ts < TIMESTAMP '2019-12-01'
      AND user_id IS NOT NULL
      AND event_type IN ('view', 'cart', 'purchase')
)
TO 'data/processed/events.parquet' (FORMAT PARQUET, COMPRESSION ZSTD);

CREATE OR REPLACE VIEW analysis_events AS
SELECT * FROM read_parquet('data/processed/events.parquet');

CREATE OR REPLACE TABLE cleaning_summary AS
WITH raw_count AS (
    SELECT SUM(event_rows)::BIGINT AS raw_rows FROM qa_month
), counts AS (
    SELECT COUNT(*) AS clean_rows,
           COUNT(*) FILTER (WHERE session_id IS NULL) AS missing_sessions,
           COUNT(*) FILTER (WHERE category_code IS NULL) AS missing_category,
           COUNT(*) FILTER (WHERE brand IS NULL) AS missing_brand,
           COUNT(*) FILTER (WHERE price IS NULL OR price < 0) AS invalid_price_rows,
           COUNT(*) FILTER (WHERE event_type = 'purchase'
               AND (price IS NULL OR price < 0)) AS invalid_purchase_prices,
           APPROX_QUANTILE(price::DOUBLE, 0.99) FILTER (
               WHERE event_type = 'purchase' AND price >= 0) AS purchase_price_p99
    FROM analysis_events
)
SELECT raw_rows, clean_rows, raw_rows - clean_rows AS removed_rows,
       counts.* EXCLUDE(clean_rows)
FROM raw_count CROSS JOIN counts;
-- Audit exact repeats for purchase rows. Preserve them, since there is no
-- event ID or order ID to distinguish repeat activity from duplicate logging.
CREATE OR REPLACE TABLE purchase_duplicate_audit AS
WITH grouped AS (
    SELECT DATE_TRUNC('month', day)::DATE AS month,
           ts, product_id, category_id, category_code, brand, price,
           user_id, session_id, COUNT(*) AS n
    FROM analysis_events
    WHERE event_type = 'purchase'
    GROUP BY ALL
)
SELECT month, SUM(n)::BIGINT AS purchase_rows,
       SUM(n - 1)::BIGINT AS extra_matching_rows,
       SUM(price * n) FILTER (WHERE price >= 0) AS amount_all_rows,
       SUM(price) FILTER (WHERE price >= 0) AS amount_one_per_match
FROM grouped GROUP BY month;

-- 02. Metrics: active users, buyers and recorded purchase amount.
CREATE OR REPLACE TABLE kpi_daily AS
SELECT day,
    COUNT(DISTINCT user_id) AS dau,
    COUNT(DISTINCT user_id) FILTER (WHERE event_type = 'purchase') AS buyers,
    COUNT(*) FILTER (WHERE event_type = 'purchase') AS purchase_events,
    COALESCE(SUM(price) FILTER (WHERE event_type = 'purchase' AND price >= 0), 0)
        AS recorded_amount,
    buyers::DOUBLE / NULLIF(dau, 0) AS buyer_rate,
    recorded_amount::DOUBLE / NULLIF(buyers, 0) AS amount_per_buyer,
    recorded_amount::DOUBLE / NULLIF(purchase_events, 0) AS amount_per_purchase_event
FROM analysis_events GROUP BY day;

CREATE OR REPLACE TABLE kpi_monthly AS
SELECT DATE_TRUNC('month', day)::DATE AS month,
    COUNT(DISTINCT user_id) AS active_users,
    COUNT(DISTINCT user_id) FILTER (WHERE event_type = 'purchase') AS buyers,
    COUNT(*) FILTER (WHERE event_type = 'purchase') AS purchase_events,
    COALESCE(SUM(price) FILTER (WHERE event_type = 'purchase' AND price >= 0), 0)
        AS recorded_amount,
    buyers::DOUBLE / NULLIF(active_users, 0) AS buyer_rate,
    recorded_amount::DOUBLE / NULLIF(buyers, 0) AS amount_per_buyer,
    recorded_amount::DOUBLE / NULLIF(purchase_events, 0) AS amount_per_purchase_event
FROM analysis_events GROUP BY month;

-- 03. Sequential decomposition: active users, buyer rate, amount per buyer.
CREATE OR REPLACE TABLE amount_bridge AS
WITH b AS (
    SELECT o.recorded_amount::DOUBLE AS base_amount,
           n.recorded_amount::DOUBLE AS comparison_amount,
           (n.active_users-o.active_users)*o.buyer_rate*o.amount_per_buyer AS traffic,
           n.active_users*(n.buyer_rate-o.buyer_rate)*o.amount_per_buyer AS conversion,
           n.active_users*n.buyer_rate*(n.amount_per_buyer-o.amount_per_buyer) AS spend
    FROM kpi_monthly o CROSS JOIN kpi_monthly n
    WHERE o.month=DATE '2019-10-01' AND n.month=DATE '2019-11-01'
)
SELECT *, comparison_amount-base_amount AS actual_change,
       traffic+conversion+spend AS explained_change,
       actual_change-explained_change AS residual
FROM b;

-- 04. Ordered monthly funnel and hourly checks: reuse ecommerce_project.sql.

-- 05. Exact-day retention for first-observed cohorts.
CREATE OR REPLACE TEMP TABLE activity AS
SELECT DISTINCT user_id, day FROM analysis_events;
CREATE OR REPLACE TEMP TABLE first_seen AS
SELECT user_id, MIN(day) AS cohort_date FROM activity GROUP BY user_id;
CREATE OR REPLACE TABLE retention AS
WITH sizes AS (
    SELECT cohort_date, COUNT(*) AS cohort_users FROM first_seen GROUP BY cohort_date
), returns AS (
    SELECT cohort_date, a.day-f.cohort_date AS day_n, COUNT(*) AS returning
    FROM activity a JOIN first_seen f USING (user_id)
    WHERE a.day-f.cohort_date IN (1,7,30)
    GROUP BY ALL
)
SELECT s.cohort_date, d.day_n, s.cohort_users,
       s.cohort_date+d.day_n <= DATE '2019-11-30' AS observable,
       CASE WHEN observable THEN COALESCE(r.returning,0) END AS retained_users,
       retained_users::DOUBLE / cohort_users AS retention_rate
FROM sizes s CROSS JOIN (VALUES (1),(7),(30)) d(day_n)
LEFT JOIN returns r ON s.cohort_date=r.cohort_date AND d.day_n=r.day_n;
DROP TABLE activity;
DROP TABLE first_seen;

-- 06. Item analysis by category, brand and price band.
CREATE OR REPLACE TABLE product_kpi AS
WITH dimensions AS (
    SELECT DATE_TRUNC('month',day)::DATE AS month, event_type, price,
           COALESCE(SPLIT_PART(category_code,'.',1),'unknown') AS category,
           COALESCE(brand,'unknown') AS brand,
           CASE WHEN price IS NULL OR price < 0 THEN 'Unknown'
                WHEN price < 50 THEN '0-<50'
                WHEN price < 100 THEN '50-<100'
                WHEN price < 250 THEN '100-<250'
                WHEN price < 500 THEN '250-<500' ELSE '500+' END AS price_band
    FROM analysis_events
)
SELECT month, category, brand, price_band,
       COUNT(*) FILTER (WHERE event_type='view') AS views,
       COUNT(*) FILTER (WHERE event_type='cart') AS carts,
       COUNT(*) FILTER (WHERE event_type='purchase') AS purchases,
       COALESCE(SUM(price) FILTER (WHERE event_type='purchase' AND price >= 0), 0)
          AS recorded_amount
FROM dimensions GROUP BY ALL;

-- 07. RFM input for observed purchasing users only.
CREATE OR REPLACE TABLE rfm_features AS
SELECT user_id, DATE '2019-11-30'-MAX(day) AS recency_days,
       COUNT(*) AS purchase_events, COUNT(DISTINCT day) AS purchase_days,
       COALESCE(SUM(price) FILTER (WHERE price >= 0),0) AS recorded_amount
FROM analysis_events WHERE event_type='purchase'
GROUP BY user_id;

-- 08. Features before each cutoff and 7-day labels after it.
CREATE OR REPLACE TEMP TABLE model_daily AS
SELECT user_id, day,
       COUNT(*) FILTER (WHERE event_type='view') AS v,
       COUNT(*) FILTER (WHERE event_type='cart') AS c,
       BOOL_OR(event_type='purchase') AS p
FROM analysis_events WHERE HASH(user_id)%10=0
GROUP BY user_id, day;
CREATE OR REPLACE TABLE model_features AS
WITH cutoffs(cutoff, split) AS (
    VALUES (DATE '2019-10-19','train'), (DATE '2019-11-01','validation'),
           (DATE '2019-11-22','test')
)
SELECT m.user_id, s.cutoff, s.split,
       SUM(v) FILTER (WHERE m.day < s.cutoff) AS views_14d,
       SUM(c) FILTER (WHERE m.day < s.cutoff) AS carts_14d,
       COUNT(*) FILTER (WHERE m.day < s.cutoff) AS active_days_14d,
       s.cutoff-MAX(m.day) FILTER (WHERE m.day<s.cutoff) AS days_since_active,
       COUNT(*) FILTER (WHERE m.day<s.cutoff AND m.c>0) AS cart_days_14d,
       (COUNT(*) FILTER (WHERE m.day>=s.cutoff AND m.p)>0)::INTEGER AS buy_7d
FROM model_daily m JOIN cutoffs s
  ON m.day>=s.cutoff-14 AND m.day<s.cutoff+7
GROUP BY m.user_id,s.cutoff,s.split
HAVING active_days_14d>0;

SELECT CASE WHEN COUNT(*)=61 AND MIN(dau)>0 THEN 'PASS: daily KPI coverage'
    ELSE ERROR('Unexpected KPI dates') END FROM kpi_daily;
SELECT CASE WHEN ABS(MAX(residual))<0.01 THEN 'PASS: amount bridge reconciles'
    ELSE ERROR('Amount bridge does not reconcile') END FROM amount_bridge;
SELECT CASE WHEN COUNT(*)=3 AND BOOL_AND(n>0 AND positives>0 AND positives<n)
    THEN 'PASS: model split coverage and labels' ELSE ERROR('Invalid model split') END
FROM (SELECT split, COUNT(*) AS n, SUM(buy_7d) AS positives
      FROM model_features GROUP BY split);

COPY cleaning_summary TO 'outputs/cleaning_summary.csv' (HEADER);
COPY (SELECT * FROM purchase_duplicate_audit ORDER BY month)
 TO 'outputs/purchase_duplicate_audit.csv' (HEADER);
COPY (SELECT * FROM kpi_daily ORDER BY day) TO 'outputs/kpi_daily.csv' (HEADER);
COPY (SELECT * FROM kpi_monthly ORDER BY month) TO 'outputs/kpi_monthly.csv' (HEADER);
COPY amount_bridge TO 'outputs/amount_bridge.csv' (HEADER);
COPY (SELECT * FROM retention ORDER BY cohort_date,day_n)
 TO 'outputs/retention.csv' (HEADER);
COPY (SELECT * FROM product_kpi ORDER BY month,category,brand,price_band)
 TO 'outputs/product_kpi.csv' (HEADER);
COPY rfm_features TO 'data/processed/rfm_features.csv' (HEADER);
COPY model_features TO 'data/processed/model_features.csv' (HEADER);
