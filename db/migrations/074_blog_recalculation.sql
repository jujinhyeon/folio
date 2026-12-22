-- A page that a scan removed can come back with a later commit. Keep what identifies its article.
ALTER TABLE blog_retired_pages ADD COLUMN path text, ADD COLUMN source_hash text;

-- The state of one page, as refresh_blog_post calculated it before. Returns whether the page gave up a slug.
CREATE FUNCTION calculate_blog_post(site text, target text) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE
  settings blog_settings%ROWTYPE;
  post blog_posts%ROWTYPE;
  page pages_index%ROWTYPE;
  first_time timestamptz;
  due timestamptz;
  next_slug text;
  frozen_slug text;
  next_issue text;
  open_now boolean;
  imported boolean;
  seen_at timestamptz;
  released boolean := false;
BEGIN
  SELECT * INTO settings FROM blog_settings WHERE space_slug = site FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO post FROM blog_posts WHERE space_slug = site AND page_id = target;
  SELECT * INTO page FROM pages_index WHERE space_slug = site AND id = target;
  imported := target = ANY(settings.undated_ids) OR coalesce(post.legacy,false);
  seen_at := clock_timestamp();
  first_time := post.first_published_at;
  IF NOT imported AND first_time IS NULL AND post.ready_at <= seen_at THEN first_time := post.ready_at; END IF;
  frozen_slug := CASE WHEN first_time IS NOT NULL OR (imported AND post.slug IS NOT NULL) THEN post.slug END;
  IF page.id IS NULL OR page.kind <> 'doc' OR blog_listing(page.blog_fields) THEN
    IF frozen_slug IS NULL THEN
      DELETE FROM blog_post_slugs WHERE space_slug = site AND page_id = target;
      released := FOUND;
    END IF;
    UPDATE blog_posts SET ready_at = NULL, slug = frozen_slug, issue = NULL, first_published_at = first_time
      WHERE space_slug = site AND page_id = target;
    RETURN released;
  END IF;
  INSERT INTO blog_posts(space_slug,page_id,legacy) VALUES (site,target,imported) ON CONFLICT DO NOTHING;
  next_issue := page.blog_fields->>'issue';
  IF next_issue IS NULL AND (page.blog_fields IS NULL OR (page.blog_fields->>'date' IS NULL AND NOT target = ANY(settings.undated_ids))) THEN
    next_issue := 'date';
  END IF;
  next_slug := coalesce(page.blog_fields->>'slug', frozen_slug,
    regexp_replace(regexp_replace(page.path, '^.*/', ''), '\.[mM][dD][xX]?$', ''));
  IF next_issue IS NULL AND (
    next_slug ~ '^[[:space:]]*$' OR next_slug IN ('.','..') OR lower(right(next_slug, 3)) = '.md'
    OR next_slug ~ '[[:cntrl:]/]' OR strpos(next_slug, chr(92)) > 0 OR octet_length(next_slug) > 512
  ) THEN
    next_issue := 'slug';
  END IF;
  IF next_issue IS NULL AND EXISTS (
    SELECT FROM blog_post_slugs s WHERE s.space_slug = site AND s.slug = next_slug AND s.page_id <> target
  ) THEN next_issue := 'slug-conflict'; END IF;

  IF next_issue IS NULL AND coalesce((page.blog_fields->>'published')::boolean,true) THEN
    SELECT EXISTS (SELECT FROM blog_open_pages WHERE space_slug = site AND id = target) INTO open_now;
    IF open_now THEN
      due := greatest((page.blog_fields->>'date')::timestamptz, seen_at);
      IF post.ready_at IS NOT NULL AND post.ready_at <= seen_at AND due = seen_at THEN due := post.ready_at; END IF;
      IF post.slug IS DISTINCT FROM next_slug THEN
        INSERT INTO blog_post_slugs(space_slug,slug,page_id) VALUES(site,next_slug,target) ON CONFLICT DO NOTHING;
      END IF;
      IF NOT imported AND first_time IS NULL AND due <= seen_at THEN first_time := due; END IF;
    END IF;
  END IF;
  IF frozen_slug IS NULL AND NOT imported THEN
    DELETE FROM blog_post_slugs WHERE space_slug = site AND page_id = target AND (due IS NULL OR slug <> next_slug);
    released := FOUND;
  END IF;
  UPDATE blog_posts SET slug = CASE WHEN due IS NOT NULL THEN next_slug ELSE frozen_slug END,
    issue = next_issue, ready_at = due, first_published_at = first_time, legacy = imported
    WHERE space_slug = site AND page_id = target;
  RETURN released;
END $$;

-- A page with the issue slug-conflict holds no slug it could give up, so one pass is enough.
CREATE FUNCTION refresh_waiting_blog_posts(site text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE target text;
BEGIN
  FOR target IN SELECT page_id FROM blog_posts WHERE space_slug = site AND issue = 'slug-conflict' ORDER BY page_id LOOP
    PERFORM calculate_blog_post(site,target);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION refresh_blog_post(site text, target text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF calculate_blog_post(site,target) THEN PERFORM refresh_waiting_blog_posts(site); END IF;
END $$;

-- Pages that are gone release their slugs first.
CREATE OR REPLACE FUNCTION refresh_blog_space(site text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE target text;
BEGIN
  PERFORM FROM blog_settings WHERE space_slug = site FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  FOR target IN SELECT b.page_id FROM blog_posts b WHERE b.space_slug = site AND (b.ready_at IS NOT NULL OR b.issue IS NOT NULL)
    AND NOT EXISTS (SELECT FROM pages_index p WHERE p.space_slug = site AND p.id = b.page_id AND p.kind = 'doc') ORDER BY b.page_id LOOP
    PERFORM calculate_blog_post(site,target);
  END LOOP;
  FOR target IN SELECT id FROM pages_index WHERE space_slug = site AND kind = 'doc' ORDER BY id LOOP
    PERFORM calculate_blog_post(site,target);
  END LOOP;
  PERFORM refresh_waiting_blog_posts(site);
END $$;

-- The triggers below are deferred: the first one to run already sees every change of its transaction.
CREATE FUNCTION refresh_blog_space_once(site text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE done text := coalesce(current_setting('folio.blog_refreshed', true), '');
BEGIN
  IF site IS NULL OR strpos(done, '/' || site || '/') > 0 THEN RETURN; END IF;
  PERFORM set_config('folio.blog_refreshed', done || '/' || site || '/', true);
  PERFORM refresh_blog_space(site);
END $$;

-- The path of a page decides about other pages only while the page has an access rule, which its subpages inherit.
CREATE OR REPLACE FUNCTION blog_page_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM refresh_blog_space_once(OLD.space_slug);
  ELSIF TG_OP = 'INSERT' THEN
    PERFORM refresh_blog_post(NEW.space_slug,NEW.id);
  ELSIF OLD.space_slug <> NEW.space_slug OR OLD.path <> NEW.path OR OLD.is_index <> NEW.is_index OR OLD.kind <> NEW.kind THEN
    IF EXISTS (SELECT FROM page_access WHERE page_id = NEW.id) THEN
      IF OLD.space_slug <> NEW.space_slug THEN PERFORM refresh_blog_space_once(OLD.space_slug); END IF;
      PERFORM refresh_blog_space_once(NEW.space_slug);
    ELSE
      IF OLD.space_slug <> NEW.space_slug THEN PERFORM refresh_blog_post(OLD.space_slug,OLD.id); END IF;
      PERFORM refresh_blog_post(NEW.space_slug,NEW.id);
    END IF;
  ELSIF OLD.blog_fields IS DISTINCT FROM NEW.blog_fields THEN
    PERFORM refresh_blog_post(NEW.space_slug,NEW.id);
  END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION blog_access_changed() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE site text;
BEGIN
  IF TG_TABLE_NAME = 'spaces' THEN
    IF TG_OP = 'DELETE' THEN
      DELETE FROM blog_posts WHERE space_slug = OLD.slug;
      RETURN NULL;
    END IF;
    IF OLD.visibility IS DISTINCT FROM NEW.visibility THEN PERFORM refresh_blog_space_once(NEW.slug); END IF;
  ELSE
    SELECT space_slug INTO site FROM pages_index WHERE id = coalesce(NEW.page_id, OLD.page_id);
    PERFORM refresh_blog_space_once(site);
  END IF;
  RETURN NULL;
END $$;

SELECT refresh_blog_space(space_slug) FROM blog_settings;
