UPDATE channel_invitations i
SET status = 'CANCELLED', resolved_at = now()
WHERE i.channel_id = $1 AND i.status = 'PENDING'
  AND ($2::bigint IS NULL OR i.inviter_id = $2)
  AND NOT EXISTS (
    SELECT 1 FROM channels c
    JOIN channel_members m ON m.channel_id = c.id
    WHERE c.id = i.channel_id AND c.is_available AND m.user_id = i.inviter_id
      AND (c.join_mode IN ('INVITE_ONLY', 'PUBLIC_LINK') OR m.role_id IN (1, 2))
  )
RETURNING i.*
