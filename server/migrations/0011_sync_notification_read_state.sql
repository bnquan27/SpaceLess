UPDATE message_notifications n
SET read_at = COALESCE(r.read_at, clock_timestamp())
FROM messages m
JOIN message_reads r ON r.room_id = m.room_id AND r.last_sequence >= m.sequence
WHERE n.message_id = m.id AND n.user_id = r.user_id
  AND n.read_at IS NULL AND n.dismissed_at IS NULL;