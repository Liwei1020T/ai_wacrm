import { describe, expect, it } from 'vitest'
import { chatMediaPath, chatMediaUrl } from './chat-media'

const account = '00000000-0000-4000-8000-000000000002'
const path = `account-${account}/inbound/photo.jpg`

describe('private chat media references', () => {
  it('accepts current and historical URLs for the same account', () => {
    expect(chatMediaPath(chatMediaUrl(path), account)).toBe(path)
    expect(chatMediaPath(`https://storage.example/storage/v1/object/public/chat-media/${path}`, account)).toBe(path)
  })

  it('rejects references outside the authorized account and malformed object paths', () => {
    expect(chatMediaPath(chatMediaUrl(path), '00000000-0000-4000-8000-000000000001')).toBeNull()
    expect(chatMediaPath(chatMediaUrl(`account-${account}/inbound/%2fphoto.jpg`), account)).toBeNull()
  })
})
