UPDATE resources
SET body = jsonb_build_object(
    'list_timeout_ms', 15000,
    'summary_timeout_ms', 45000,
    'content_timeout_ms', 15000
) || body
WHERE kind = 'projects';
