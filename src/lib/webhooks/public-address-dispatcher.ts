import { lookup, type LookupAddress } from 'node:dns'
import { Agent } from 'undici'
import { isPrivateOrReservedIp } from './ssrf'

export function publicAddresses(addresses: LookupAddress[]): LookupAddress[] {
  if (!addresses.length || addresses.some(row => isPrivateOrReservedIp(row.address))) {
    throw new Error('Outbound hostname does not resolve exclusively to public addresses')
  }
  return addresses
}

// Undici connects to the addresses supplied by this lookup. The original domain still
// supplies the HTTP Host header, TLS SNI and certificate verification.
const publicAddressAgent = new Agent({
  connect: {
    lookup(hostname, options, callback) {
      lookup(hostname, { ...options, all: true }, (error, result) => {
        if (error) return callback(error, '', 0)
        let addresses: LookupAddress[]
        try {
          addresses = publicAddresses(result)
        } catch (blocked) {
          return callback(blocked as Error, '', 0)
        }
        if (options.all) return callback(null, addresses)
        callback(null, addresses[0].address, addresses[0].family)
      })
    },
  },
})

export const publicAddressOptions = { dispatcher: publicAddressAgent }
