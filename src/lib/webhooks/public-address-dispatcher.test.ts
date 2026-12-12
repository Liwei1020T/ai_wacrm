import { describe, expect, it } from 'vitest'
import { publicAddresses } from './public-address-dispatcher'

describe('outbound socket addresses', () => {
  it('keeps public addresses and rejects the whole candidate set when any address is private', () => {
    const address = { address: '1.1.1.1', family: 4 }
    expect(publicAddresses([address])).toEqual([address])
    expect(() => publicAddresses([address, { address: '::ffff:127.0.0.1', family: 6 }])).toThrow()
    expect(() => publicAddresses([])).toThrow()
  })
})
