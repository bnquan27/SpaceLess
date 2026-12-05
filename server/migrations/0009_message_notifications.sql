CREATE TABLE message_notifications (
    user_id bigint NOT NULL REFERENCES users(id),
    message_id bigint NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    read_at timestamptz,
    dismissed_at timestamptz,
    PRIMARY KEY (user_id, message_id)
);
CREATE INDEX message_notifications_inbox ON message_notifications (user_id, created_at DESC, message_id DESC) WHERE dismissed_at IS NULL;