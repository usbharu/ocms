BEGIN;
-- Separate service role credentials and keep only DML privileges.
DO $$
DECLARE
 catalog_password text := current_setting('ocms.catalog_db_password', true);
 transfer_password text := current_setting('ocms.transfer_db_password', true);
 media_password text := current_setting('ocms.media_db_password', true);
 search_password text := current_setting('ocms.search_db_password', true);
BEGIN
 IF coalesce(catalog_password,'')='' OR coalesce(transfer_password,'')=''
    OR coalesce(media_password,'')='' OR coalesce(search_password,'')='' THEN
  RAISE EXCEPTION 'role passwords required';
 END IF;
 EXECUTE format('ALTER ROLE catalog_app PASSWORD %L', catalog_password);
 EXECUTE format('ALTER ROLE transfer_app PASSWORD %L', transfer_password);
 EXECUTE format('ALTER ROLE media_app PASSWORD %L', media_password);
 EXECUTE format('ALTER ROLE search_app PASSWORD %L', search_password);
END $$;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA catalog FROM catalog_app;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA storage FROM transfer_app;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA media FROM media_app;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA search FROM search_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA catalog TO catalog_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA storage TO transfer_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA media TO media_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA search TO search_app;
COMMIT;
