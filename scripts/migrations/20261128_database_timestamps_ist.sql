BEGIN;

SET LOCAL TIME ZONE 'UTC';

DO $$
DECLARE
  timestamp_column RECORD;
BEGIN
  FOR timestamp_column IN
    SELECT c.table_schema, c.table_name, c.column_name
    FROM information_schema.columns c
    INNER JOIN information_schema.tables t
      ON t.table_schema = c.table_schema
      AND t.table_name = c.table_name
    WHERE c.table_schema = current_schema()
      AND t.table_type = 'BASE TABLE'
      AND c.data_type = 'timestamp without time zone'
  LOOP
    EXECUTE format(
      'ALTER TABLE %I.%I ALTER COLUMN %I TYPE TIMESTAMPTZ USING %I AT TIME ZONE %L',
      timestamp_column.table_schema,
      timestamp_column.table_name,
      timestamp_column.column_name,
      timestamp_column.column_name,
      'UTC'
    );
  END LOOP;
END $$;

ALTER ROLE CURRENT_USER SET timezone TO 'Asia/Kolkata';

COMMIT;
