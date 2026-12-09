BEGIN;
-- The representative image is shared by every user. Readers without access to
-- the selected Asset receive a viewer-specific fallback at read time instead.
CREATE TABLE catalog.character_icons (
 name text PRIMARY KEY CHECK(btrim(name)<>'' AND octet_length(name)<=256),
 asset_id uuid NOT NULL REFERENCES catalog.assets(id) ON DELETE CASCADE,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX character_icons_asset ON catalog.character_icons(asset_id);
GRANT ALL ON catalog.character_icons TO catalog_app;

-- Face crops are generated on demand for selected representative images only.
ALTER TABLE media.processing_jobs DROP CONSTRAINT processing_jobs_job_type_check;
ALTER TABLE media.processing_jobs ADD CHECK(job_type IN ('media.process','embedding.generate','tags.generate','character.icon'));
COMMIT;
