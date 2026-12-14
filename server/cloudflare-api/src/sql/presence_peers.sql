SELECT DISTINCT p.peer FROM (
  SELECT CASE WHEN r.lo=$1 THEN r.hi ELSE r.lo END AS peer
  FROM relations r WHERE $1 IN (r.lo,r.hi) AND r.status='FRIEND'
  UNION
  SELECT b.user_id FROM channel_members a
  JOIN channel_members b ON b.channel_id=a.channel_id AND b.user_id<>$1
  JOIN channels c ON c.id=a.channel_id AND c.is_available
  WHERE a.user_id=$1 AND NOT EXISTS (SELECT 1 FROM user_blocks k
    WHERE (k.blocker_id=$1 AND k.blocked_id=b.user_id) OR (k.blocker_id=b.user_id AND k.blocked_id=$1))
) p JOIN users u ON u.id=p.peer AND u.is_available
