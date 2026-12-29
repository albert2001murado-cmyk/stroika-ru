-- Preview by default. To write, SET strova.restore_payments = 'apply' in this session.
-- This script runs on the database host. It never grants access to the private archive.
BEGIN;
SET LOCAL search_path = pg_catalog, pg_temp;
SET LOCAL lock_timeout = '4s';
SET LOCAL statement_timeout = '120s';

CREATE TEMP TABLE payment_candidates (
  path text PRIMARY KEY, version bigint NOT NULL, method text NOT NULL
) ON COMMIT DROP;

DO $restore$
BEGIN
  IF to_regclass('strova_migration.documents') IS NULL THEN
    RAISE NOTICE 'No migration archive. No payment methods will be changed';
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM strova_data.migration_state WHERE singleton) THEN
    RAISE NOTICE 'Missing import reference. No payment methods will be changed';
    RETURN;
  END IF;

  INSERT INTO payment_candidates(path,version,method)
  WITH archived AS MATERIALIZED (
    SELECT d.path, d.version, d.body, a.payload::jsonb AS original,
           CASE d.collection_path WHEN 'listings' THEN 'authorId' ELSE 'customerId' END AS owner_key
    FROM strova_data.documents d
    JOIN strova_migration.documents a ON a.document_path=d.path
    JOIN strova_data.migration_state m ON m.singleton AND m.backup_id=a.backup_id
    WHERE d.collection_path IN ('listings','customerRequests') AND d.body IS NOT NULL
      AND NOT a.missing_parent AND a.sha256=encode(sha256(convert_to(a.payload,'UTF8')),'hex')
      AND coalesce(strova_data.field(d.body,ARRAY['paymentMethods']),'["z"]'::jsonb)
          IN ('["z"]'::jsonb,'["a",[]]'::jsonb)
      AND strova_data.field(d.body,ARRAY['paymentMethod']) IS NULL
      AND strova_data.field(d.body,ARRAY['paymentSchemaVersion']) IS NULL
  ), identified AS (
    SELECT path,version,original->'fields' AS f,
           original#>>'{fields,createdAt,timestampValue}' AS created,
           strova_data.field(body,ARRAY['createdAt']) AS current_created
    FROM archived
    WHERE original->>'name'='projects/stroika-ru/databases/(default)/documents/'||path
      AND length(original->'fields'->owner_key->>'stringValue')>0
      AND strova_data.field(body,ARRAY[owner_key]) =
        jsonb_build_array('s',replace(encode(convert_to(original->'fields'->owner_key->>'stringValue','UTF8'),'base64'),E'\n',''))
  ), choices AS (
    SELECT path, version,
      CASE
        WHEN f ? 'paymentMethods' AND f ? 'paymentMethod' THEN NULL
        WHEN f#>'{paymentMethods,stringValue}' IS NOT NULL THEN jsonb_build_array(f->'paymentMethods')
        WHEN f ? 'paymentMethods' THEN f#>'{paymentMethods,arrayValue,values}'
        WHEN f ? 'paymentMethod' THEN jsonb_build_array(f->'paymentMethod')
      END AS methods
    FROM identified
    WHERE created IS NULL OR (
      current_created->>0='t'
      AND (current_created#>>'{1,0}')::bigint=extract(epoch FROM left(created,19)::timestamp)::bigint
      AND (current_created#>>'{1,1}')::bigint=rpad(coalesce(substring(created FROM '\.([0-9]+)Z$'),''),9,'0')::bigint
    )
  ), normalized AS (
    SELECT path, version,
      CASE
        WHEN methods='[{"stringValue":"bank_account"}]'::jsonb THEN 'bank_account'
        WHEN methods IN (
          '[{"stringValue":"cash_or_transfer"}]'::jsonb,
          '[{"stringValue":"cash"}]'::jsonb,
          '[{"stringValue":"transfer"}]'::jsonb,
          '[{"stringValue":"cash"},{"stringValue":"transfer"}]'::jsonb,
          '[{"stringValue":"transfer"},{"stringValue":"cash"}]'::jsonb
        ) THEN 'cash_or_transfer'
      END AS method
    FROM choices
  )
  SELECT path, version, method FROM normalized WHERE method IS NOT NULL;
END
$restore$;

WITH changed AS (
  UPDATE strova_data.documents d SET
    body=jsonb_set(d.body,ARRAY['1',encode(convert_to('paymentMethods','UTF8'),'base64')],
      jsonb_build_array('a',jsonb_build_array(jsonb_build_array('s',encode(convert_to(c.method,'UTF8'),'base64')))),true),
    version=nextval('strova_data.document_version'), updated_at=now()
  FROM payment_candidates c
  WHERE current_setting('strova.restore_payments',true)='apply'
    AND d.path=c.path AND d.version=c.version AND d.body IS NOT NULL
    AND coalesce(strova_data.field(d.body,ARRAY['paymentMethods']),'["z"]'::jsonb)
        IN ('["z"]'::jsonb,'["a",[]]'::jsonb)
    AND strova_data.field(d.body,ARRAY['paymentMethod']) IS NULL
  RETURNING d.path, d.collection_path
), keys AS (
  SELECT 'doc:'||path AS k FROM changed
  UNION SELECT 'collection:'||collection_path FROM changed
), bumped AS (
  INSERT INTO strova_data.revisions(key,revision)
  SELECT strova_data.path_key(k),1 FROM keys ORDER BY k
  ON CONFLICT(key) DO UPDATE SET revision=strova_data.revisions.revision+1
  RETURNING 1
)
SELECT CASE WHEN current_setting('strova.restore_payments',true)='apply' THEN 'apply' ELSE 'preview' END AS mode,
       (SELECT count(*) FROM payment_candidates) AS recoverable,
       (SELECT count(*) FROM changed) AS restored,
       (SELECT count(*) FROM payment_candidates WHERE method='cash_or_transfer') AS cash_or_transfer,
       (SELECT count(*) FROM payment_candidates WHERE method='bank_account') AS bank_account;
COMMIT;
