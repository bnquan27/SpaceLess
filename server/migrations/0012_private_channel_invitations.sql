ALTER TABLE channels
    DROP CONSTRAINT channels_join_mode_check,
    ADD CONSTRAINT channels_join_mode_check CHECK (join_mode IN ('INVITE_ONLY', 'PUBLIC_LINK', 'PRIVATE'));
