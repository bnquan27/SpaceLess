CREATE TABLE dm_calls (
    id bigint PRIMARY KEY,
    room_id bigint NOT NULL REFERENCES rooms(id),
    caller bigint NOT NULL REFERENCES users(id),
    callee bigint NOT NULL REFERENCES users(id),
    caller_sid uuid NOT NULL,
    callee_sid uuid,
    video boolean NOT NULL,
    started_at timestamptz NOT NULL DEFAULT now(),
    accepted_at timestamptz,
    ended_at timestamptz,
    outcome text CHECK (outcome IN ('missed','declined','cancelled','ended')),
    CHECK (caller <> callee),
    CHECK ((ended_at IS NULL) = (outcome IS NULL)),
    CHECK ((accepted_at IS NULL) = (callee_sid IS NULL)),
    UNIQUE (id,room_id)
);
CREATE UNIQUE INDEX dm_call_live ON dm_calls(room_id) WHERE ended_at IS NULL;
CREATE INDEX dm_call_history ON dm_calls(room_id,started_at DESC);
ALTER TABLE dm_calls ENABLE ROW LEVEL SECURITY;

CREATE VIEW callable_pairs AS
SELECT d.room_id,d.lo,d.hi FROM dm_pairs d
JOIN rooms r ON r.id=d.room_id AND r.kind='DM' AND r.is_available
JOIN relations f ON f.lo=d.lo AND f.hi=d.hi AND f.status='FRIEND'
JOIN users a ON a.id=d.lo AND a.is_available
JOIN users b ON b.id=d.hi AND b.is_available
WHERE NOT EXISTS (SELECT FROM user_blocks WHERE (blocker_id,blocked_id) IN ((d.lo,d.hi),(d.hi,d.lo)));

REVOKE ALL ON dm_calls, callable_pairs FROM PUBLIC;
DO $$
DECLARE client_role text;
BEGIN
    FOR client_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated') LOOP
        EXECUTE format('REVOKE ALL ON dm_calls, callable_pairs FROM %I', client_role);
    END LOOP;
END $$;

ALTER TABLE voice_sessions DROP CONSTRAINT voice_session_room_kind,
    DROP COLUMN room_kind, DROP COLUMN service_room,
    ADD COLUMN call_id bigint,
    ADD FOREIGN KEY (call_id,room_id) REFERENCES dm_calls(id,room_id);
ALTER TABLE voice_sessions
    ADD COLUMN room_kind text GENERATED ALWAYS AS (CASE WHEN call_id IS NULL THEN 'VOICE' ELSE 'DM' END) STORED,
    ADD COLUMN service_room varchar(255) GENERATED ALWAYS AS ('room-' || coalesce(call_id,room_id)::text) STORED,
    ADD COLUMN media_id bigint GENERATED ALWAYS AS (coalesce(call_id,room_id)) STORED,
    ADD CONSTRAINT voice_session_room_kind FOREIGN KEY (room_id,room_kind) REFERENCES rooms(id,kind);

CREATE OR REPLACE VIEW authorized_voice_sessions AS
SELECT v.id FROM voice_sessions v
JOIN auth_sessions a ON a.session_id=v.session_id AND a.user_id=v.user_id
JOIN users u ON u.id=a.user_id AND u.auth_version=a.auth_version
WHERE a.revoked_at IS NULL AND a.expires_at>now() AND (
    (v.call_id IS NULL AND EXISTS (SELECT FROM channel_room_access x WHERE x.room_id=v.room_id AND x.user_id=v.user_id))
    OR EXISTS (SELECT FROM dm_calls c JOIN callable_pairs p ON p.room_id=c.room_id
        WHERE c.id=v.call_id AND c.ended_at IS NULL AND c.accepted_at IS NOT NULL
        AND v.user_id IN (p.lo,p.hi)
        AND (v.user_id,v.session_id) IN ((c.caller,c.caller_sid),(c.callee,c.callee_sid)))
);
