CREATE TABLE public.registration_otp (
    email_key bytea PRIMARY KEY,
    challenge_id uuid NOT NULL UNIQUE,
    code_mac bytea NOT NULL CHECK (octet_length(code_mac) = 32),
    sent_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    attempts smallint NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5)
);

CREATE INDEX registration_otp_sent ON public.registration_otp(sent_at);
ALTER TABLE public.registration_otp ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.registration_otp FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        REVOKE ALL ON public.registration_otp FROM anon;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        REVOKE ALL ON public.registration_otp FROM authenticated;
    END IF;
END $$;
