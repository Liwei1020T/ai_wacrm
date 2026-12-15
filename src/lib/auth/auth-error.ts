/** Supabase Auth errors in words staff can act on; unknown errors keep the server's message. */
export function authErrorMessage(error: { code?: string; message: string }): string {
  switch (error.code) {
    case 'invalid_credentials':
      return 'Email or password is incorrect.'
    case 'over_request_rate_limit':
    case 'over_email_send_rate_limit':
      return 'Too many attempts. Wait a minute, then try again.'
    case 'email_not_confirmed':
      return 'Confirm your email first. Check your inbox for the link.'
    case 'user_already_exists':
    case 'email_exists':
      return 'An account with this email already exists. Sign in instead.'
    case 'same_password':
      return 'Choose a password different from your current one.'
  }
  // The invitation trigger rejects a sign-up without a valid invite (migration 097).
  if (error.message.includes('Database error saving new user')) {
    return 'This invitation is no longer valid. Ask an admin for a new invite link.'
  }
  return error.message
}
