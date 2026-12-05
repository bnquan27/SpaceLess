BEGIN;
GRANT USAGE ON SCHEMA public TO :"history_cache_role";
GRANT SELECT (id, room_id, sender_id, client_id, sequence, content, created_at, edited_at, reply_context, forward_context)
    ON public.messages TO :"history_cache_role";
GRANT SELECT (id, message_id, upload_id) ON public.message_attachments TO :"history_cache_role";
GRANT SELECT (id, file_name, mime_type, size_bytes) ON public.file_uploads TO :"history_cache_role";
GRANT SELECT (message_id, user_id, reaction_type) ON public.message_reactions TO :"history_cache_role";
GRANT SELECT (stream, revision) ON public.stream_revisions TO :"history_cache_role";
COMMIT;
