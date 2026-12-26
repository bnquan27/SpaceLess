CREATE TABLE channel_discovery (
 channel_id bigint PRIMARY KEY REFERENCES channels ON DELETE CASCADE,
 enabled boolean NOT NULL, topics text[] NOT NULL, tags text[] NOT NULL,
 generation bigint NOT NULL DEFAULT 1, first_listed timestamptz NOT NULL DEFAULT now(),
 CHECK (NOT enabled OR cardinality(topics) BETWEEN 1 AND 3), CHECK(cardinality(tags)<=5)
);
CREATE TABLE discovery_preferences (
 user_id bigint PRIMARY KEY REFERENCES users ON DELETE CASCADE,
 topics text[], suggest_me boolean NOT NULL DEFAULT true
);
CREATE TABLE discovery_hidden (
 user_id bigint REFERENCES users ON DELETE CASCADE,
 kind text CHECK(kind IN ('people','channels')), target bigint, PRIMARY KEY(user_id,kind,target)
);
CREATE TABLE discovery_removals (
 user_id bigint REFERENCES users ON DELETE CASCADE,
 channel_id bigint REFERENCES channels ON DELETE CASCADE, PRIMARY KEY(user_id,channel_id)
);
CREATE TABLE discovery_daily (
 user_id bigint REFERENCES users ON DELETE CASCADE,
 channel_id bigint REFERENCES channels ON DELETE CASCADE,
 day date DEFAULT (now() AT TIME ZONE 'UTC')::date,
 shown timestamptz, preview boolean NOT NULL DEFAULT false, joined timestamptz,
 via_feed boolean NOT NULL DEFAULT false, active boolean NOT NULL DEFAULT false,
 PRIMARY KEY(user_id,channel_id,day)
);
CREATE INDEX discovery_expiry ON discovery_daily(day);
CREATE INDEX discovery_activity ON discovery_daily(channel_id,day,user_id) WHERE active;

CREATE FUNCTION discovery_visible(viewer bigint, target bigint) RETURNS boolean
LANGUAGE sql STABLE AS $$
 SELECT EXISTS (
    SELECT FROM channel_discovery d JOIN channels c ON c.id=d.channel_id
    WHERE c.id=target AND d.enabled AND c.is_available
      AND c.join_mode IN ('PUBLIC_LINK','INVITE_ONLY') AND btrim(coalesce(c.description,''))<>''
      AND c.created_at<=now()-interval '24 hours'
      AND EXISTS (SELECT FROM channel_members WHERE channel_id=c.id OFFSET 2)
      AND NOT EXISTS (SELECT FROM discovery_removals WHERE user_id=viewer AND channel_id=c.id)
      AND NOT EXISTS (SELECT FROM user_blocks WHERE (blocker_id,blocked_id) IN ((viewer,c.creator_id),(c.creator_id,viewer)))
 )
$$;

CREATE FUNCTION discovery_people(viewer bigint) RETURNS TABLE(person bigint, shared bigint, smallest bigint)
LANGUAGE sql STABLE AS $$
 WITH mine AS (
 SELECT c.id,(SELECT count(*) FROM channel_members WHERE channel_id=c.id) AS size
 FROM channel_members a JOIN channels c ON c.id=a.channel_id
 WHERE a.user_id=viewer AND c.is_available AND c.join_mode IN ('PUBLIC_LINK','INVITE_ONLY')
 )
 SELECT b.user_id,count(*),min(m.size)
 FROM mine m JOIN channel_members b ON b.channel_id=m.id
 JOIN users u ON u.id=b.user_id
 LEFT JOIN discovery_preferences p ON p.user_id=b.user_id
 WHERE b.user_id<>viewer AND u.is_available AND coalesce(p.suggest_me,true)
   AND NOT EXISTS(SELECT FROM relations WHERE lo=least(viewer,b.user_id) AND hi=greatest(viewer,b.user_id))
   AND NOT EXISTS(SELECT FROM user_blocks WHERE (blocker_id,blocked_id) IN ((viewer,b.user_id),(b.user_id,viewer)))
   AND NOT EXISTS(SELECT FROM discovery_hidden WHERE user_id=viewer AND kind='people' AND target=b.user_id)
 GROUP BY b.user_id
$$;

CREATE FUNCTION discovery_unpublish() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    UPDATE channel_discovery SET enabled=false, generation=generation+1 WHERE channel_id=NEW.id AND enabled;
    DELETE FROM discovery_daily WHERE channel_id=NEW.id;
    RETURN NEW;
END $$;
CREATE TRIGGER discovery_private AFTER UPDATE OF join_mode,is_available ON channels
FOR EACH ROW WHEN (NEW.join_mode='PRIVATE' OR NOT NEW.is_available) EXECUTE FUNCTION discovery_unpublish();

CREATE FUNCTION discovery_activity_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    member_id bigint;
    community bigint;
BEGIN
    IF TG_TABLE_NAME='channel_members' THEN
        INSERT INTO discovery_daily(user_id,channel_id,joined)
        SELECT NEW.user_id,NEW.channel_id,now() FROM channel_discovery
        WHERE channel_id=NEW.channel_id AND enabled
        ON CONFLICT(user_id,channel_id,day) DO UPDATE SET joined=coalesce(discovery_daily.joined,excluded.joined);
        RETURN NEW;
    END IF;
    IF TG_TABLE_NAME='messages' THEN
        member_id:=NEW.sender_id;
    ELSE
        member_id:=NEW.user_id;
    END IF;
    SELECT r.channel_id INTO community FROM rooms r JOIN channel_discovery d ON d.channel_id=r.channel_id
    WHERE r.id=NEW.room_id AND NOT r.private AND r.is_available AND d.enabled;
    IF FOUND THEN
        INSERT INTO discovery_daily(user_id,channel_id,active) VALUES(member_id,community,true)
        ON CONFLICT(user_id,channel_id,day) DO UPDATE SET active=true WHERE NOT discovery_daily.active;
    END IF;
    RETURN NEW;
EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'Discovery event unavailable: %', SQLSTATE;
    RETURN NEW;
END $$;
CREATE TRIGGER discovery_join AFTER INSERT ON channel_members FOR EACH ROW EXECUTE FUNCTION discovery_activity_event();
CREATE TRIGGER discovery_send AFTER INSERT ON messages FOR EACH ROW EXECUTE FUNCTION discovery_activity_event();
CREATE TRIGGER discovery_voice AFTER UPDATE OF state ON voice_sessions FOR EACH ROW
WHEN (NEW.state='CONNECTED' AND OLD.state='ISSUED') EXECUTE FUNCTION discovery_activity_event();

CREATE FUNCTION discovery_read(viewer bigint, room bigint) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO discovery_daily(user_id,channel_id,active)
 SELECT viewer,r.channel_id,true FROM rooms r JOIN channel_discovery d ON d.channel_id=r.channel_id
 WHERE r.id=room AND r.is_available AND NOT r.private AND d.enabled
 ON CONFLICT(user_id,channel_id,day) DO UPDATE SET active=true WHERE NOT discovery_daily.active;
EXCEPTION WHEN OTHERS THEN
 RAISE WARNING 'Discovery read unavailable: %', SQLSTATE;
END $$;

CREATE VIEW discovery_retention AS
 WITH clock AS (SELECT (now() AT TIME ZONE 'UTC')::date today),
 exposed AS (
   SELECT DISTINCT user_id FROM discovery_daily,clock
   WHERE shown IS NOT NULL AND day BETWEEN today-29 AND today-9
 ), converted AS (
   SELECT DISTINCT j.user_id FROM discovery_daily j,clock
   WHERE j.via_feed AND j.day BETWEEN today-29 AND today-8
     AND EXISTS (SELECT FROM discovery_daily s
       WHERE s.user_id=j.user_id AND s.channel_id=j.channel_id
       AND s.day BETWEEN today-29 AND today-9
       AND s.shown BETWEEN j.joined-interval '24 hours' AND j.joined)
     AND EXISTS (SELECT FROM discovery_daily a
       WHERE a.user_id=j.user_id AND a.channel_id=j.channel_id
       AND a.active AND a.day BETWEEN j.day+1 AND j.day+7)
 )
 SELECT count(*) AS exposed,count(c.user_id) AS returned,
        count(c.user_id)::numeric/nullif(count(*),0) AS rate
 FROM exposed e LEFT JOIN converted c USING(user_id);
