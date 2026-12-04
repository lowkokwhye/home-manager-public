BEGIN;
DO $$
DECLARE
  uid bigint;
  hid bigint;
  aid bigint;
BEGIN
  IF (SELECT array_agg(table_name::text ORDER BY table_name::text COLLATE "C")
      FROM information_schema.tables
      WHERE table_schema='public' AND table_type='BASE TABLE')
    IS DISTINCT FROM ARRAY[
      'announcement_attachments',
      'announcement_comments',
      'announcement_reactions',
      'announcements',
      'auth_sessions',
      'calendar_events',
      'calendar_sources',
      'household_memberships',
      'households',
      'howto_attachments',
      'howto_guides',
      'howto_links',
      'important_contacts',
      'schema_migrations',
      'shopping_catalog',
      'shopping_list_items',
      'users'
    ]::text[] THEN
    RAISE EXCEPTION 'Unexpected PostgreSQL baseline table inventory';
  END IF;
  IF (SELECT count(*) FROM schema_migrations) <> 7 THEN
    RAISE EXCEPTION 'Missing baseline migration records';
  END IF;
  INSERT INTO users(email,display_name,password_hash) VALUES ('test@example.invalid','Test','not-a-real-hash') RETURNING id INTO uid;
  INSERT INTO households(name,created_by) VALUES ('Test household',uid) RETURNING id INTO hid;
  INSERT INTO household_memberships(household_id,user_id,role) VALUES (hid,uid,'admin');
  BEGIN
    INSERT INTO household_memberships(household_id,user_id,role) VALUES (hid,uid,'member');
    RAISE EXCEPTION 'Duplicate membership accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  BEGIN
    UPDATE household_memberships SET role='invalid' WHERE household_id=hid;
    RAISE EXCEPTION 'Invalid role accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  INSERT INTO announcements(household_id,author_id,subject,content,expires_at)
    VALUES(hid,uid,'Test','Test',CURRENT_TIMESTAMP + INTERVAL '1 year') RETURNING id INTO aid;
  INSERT INTO announcement_comments(announcement_id,author_id,content) VALUES(aid,uid,'Test comment');
  DELETE FROM households WHERE id=hid;
  IF EXISTS(SELECT 1 FROM announcement_comments WHERE announcement_id=aid)
    OR EXISTS(SELECT 1 FROM announcements WHERE id=aid)
    OR EXISTS(SELECT 1 FROM household_memberships WHERE household_id=hid) THEN
    RAISE EXCEPTION 'Cascade failed';
  END IF;
END;
$$;
ROLLBACK;
