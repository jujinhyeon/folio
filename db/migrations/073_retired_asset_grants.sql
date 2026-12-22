-- The attachments of a page that a scan removed. The same page id in the same space takes them back.
CREATE TABLE asset_retired_grants (
  space_slug text NOT NULL REFERENCES spaces(slug) ON DELETE CASCADE,
  page_id text NOT NULL,
  sha256 text NOT NULL REFERENCES assets(sha256) ON DELETE CASCADE,
  PRIMARY KEY (space_slug, page_id, sha256)
);

CREATE FUNCTION restore_retired_asset_grants() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  WITH returned AS (
    DELETE FROM asset_retired_grants WHERE space_slug = NEW.space_slug AND page_id = NEW.id RETURNING sha256
  )
  INSERT INTO asset_page_grants (sha256, page_id) SELECT sha256, NEW.id FROM returned ON CONFLICT DO NOTHING;
  RETURN NULL;
END $$;
CREATE TRIGGER asset_grants_restored AFTER INSERT ON pages_index
  FOR EACH ROW EXECUTE FUNCTION restore_retired_asset_grants();
