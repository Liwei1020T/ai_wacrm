import { describe, expect, it } from 'vitest'
import { authErrorMessage } from './auth-error'

describe('authErrorMessage', () => {
  it('rewrites known Supabase errors', () => {
    expect(authErrorMessage({ code: 'invalid_credentials', message: 'Invalid login credentials' })).toBe('Email or password is incorrect.')
    expect(authErrorMessage({ message: 'Database error saving new user' })).toMatch(/invitation is no longer valid/)
  })
  it('keeps the server message for anything else', () => {
    expect(authErrorMessage({ code: 'weak_password', message: 'Password should contain a number' })).toBe('Password should contain a number')
  })
})
