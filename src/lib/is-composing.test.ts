import { expect, it } from 'vitest'
import { isComposing } from './utils'

it('treats the Enter that confirms IME input as composing, a plain Enter as not', () => {
  const key = (init: KeyboardEventInit & { keyCode?: number }) =>
    ({ nativeEvent: { isComposing: false, keyCode: 13, ...init } as KeyboardEvent })
  expect(isComposing(key({ isComposing: true }))).toBe(true)
  expect(isComposing(key({ keyCode: 229 }))).toBe(true) // Safari reports composition this way
  expect(isComposing(key({}))).toBe(false)
})
