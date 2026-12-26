ALTER TABLE channel_discovery
    ALTER COLUMN first_listed DROP DEFAULT,
    ALTER COLUMN first_listed DROP NOT NULL,
    ADD COLUMN history_start timestamptz NOT NULL DEFAULT now();

UPDATE channel_discovery SET history_start=first_listed WHERE enabled;
ALTER TABLE channel_discovery ADD CHECK (NOT enabled OR first_listed IS NOT NULL);

CREATE TABLE discovery_pages (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id bigint NOT NULL REFERENCES users ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    topics text[],
    ids bigint[] NOT NULL,
    generations bigint[] NOT NULL,
    reasons text[] NOT NULL
);
CREATE INDEX discovery_pages_user ON discovery_pages(user_id,created_at DESC);
CREATE INDEX discovery_pages_expiry ON discovery_pages(created_at);

CREATE FUNCTION discovery_signals(viewer bigint)
RETURNS TABLE(channel_id bigint,labels text[],age integer,points integer)
LANGUAGE sql STABLE AS $$
 WITH history AS (
    SELECT a.*, (now() AT TIME ZONE 'UTC')::date-a.day AS age,
           min(day) FILTER (WHERE joined IS NOT NULL) OVER (PARTITION BY a.channel_id) AS first_join
    FROM discovery_daily a
    WHERE a.user_id=viewer AND a.day>(now() AT TIME ZONE 'UTC')::date-30
      AND (a.joined IS NOT NULL OR a.active OR a.preview)
 )
 SELECT h.channel_id,d.topics||d.tags,h.age,
        CASE WHEN h.day=h.first_join THEN 4 WHEN h.active THEN 2 ELSE 1 END
 FROM history h JOIN channel_discovery d ON d.channel_id=h.channel_id
 WHERE (h.day=h.first_join OR h.active OR h.preview)
   AND discovery_visible(viewer,h.channel_id)
   AND NOT EXISTS (SELECT FROM discovery_hidden x WHERE x.user_id=viewer AND x.kind='channels' AND x.target=h.channel_id)
 ORDER BY h.day,h.channel_id
$$;

CREATE FUNCTION discovery_activity_counts(target bigint)
RETURNS TABLE(recent bigint,previous bigint)
LANGUAGE sql STABLE AS $$
 SELECT count(DISTINCT a.user_id) FILTER (WHERE a.day>today-7),
        count(DISTINCT a.user_id) FILTER (WHERE a.day<=today-7)
 FROM discovery_daily a JOIN channel_members m USING(channel_id,user_id)
 CROSS JOIN (SELECT (now() AT TIME ZONE 'UTC')::date AS today) clock
 WHERE a.channel_id=target AND a.day>today-14 AND a.active
$$;
