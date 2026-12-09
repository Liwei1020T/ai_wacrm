-- Owner decision (2026-12-09): no public sign-up. A new auth user must carry a pending,
-- unexpired invitation token in its sign-up metadata. Enforced here, not only in the UI,
-- because GoTrue's /signup endpoint is reachable with the public anon key.
-- Users created through the admin API with app_metadata.invite_exempt = true are allowed;
-- only the service role can set app_metadata.
begin;

CREATE OR REPLACE FUNCTION public.require_signup_invitation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_token TEXT := NEW.raw_user_meta_data->>'invite_token';
BEGIN
  -- GoTrue rewrites user_metadata right after the insert, so strip the token on update too.
  IF TG_OP = 'UPDATE' THEN
    NEW.raw_user_meta_data := NEW.raw_user_meta_data - 'invite_token';
    RETURN NEW;
  END IF;

  IF COALESCE(NEW.raw_app_meta_data->>'invite_exempt', '') = 'true' THEN
    RETURN NEW;
  END IF;

  IF v_token IS NULL OR NOT EXISTS (
    SELECT 1 FROM account_invitations
    WHERE token_hash = encode(extensions.digest(v_token, 'sha256'), 'hex')
      AND accepted_at IS NULL
      AND expires_at > NOW()
  ) THEN
    RAISE EXCEPTION 'Sign-up requires a valid invitation' USING ERRCODE = '42501';
  END IF;

  -- The token is only needed for this check; keep it out of user_metadata and JWTs.
  NEW.raw_user_meta_data := NEW.raw_user_meta_data - 'invite_token';
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.require_signup_invitation() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS require_signup_invitation ON auth.users;
CREATE TRIGGER require_signup_invitation
  BEFORE INSERT OR UPDATE OF raw_user_meta_data ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.require_signup_invitation();

commit;
