import { readFileSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'
import { describe, expect, it } from 'vitest'

// The worker image runs raw TypeScript with `node --experimental-strip-types`, which needs
// explicit `.ts` paths and every imported file copied into the image. Vitest hides both mistakes.
describe('conversation-worker image', () => {
  const stage = readFileSync('Dockerfile', 'utf8').split('FROM deps AS conversation-worker')[1].split('\nFROM ')[0]
  const copied = new Set(stage.split('\n').filter(line => line.startsWith('COPY'))
    .flatMap(line => line.split(/\s+/).filter(word => word.startsWith('src/') && word.endsWith('.ts'))))

  it.each([...copied])('%s imports only copied .ts files', file => {
    const source = readFileSync(file, 'utf8')
    const runtime = [...source.matchAll(/^import\s+(?!type\b)[^'"]*from\s+['"](\.{1,2}\/[^'"]+)['"]/gm)].map(m => m[1])
    for (const spec of runtime) {
      expect(spec, `${file} -> ${spec}`).toMatch(/\.ts$/)
      expect(copied.has(normalize(join(dirname(file), spec))), `${file} -> ${spec} not copied`).toBe(true)
    }
  })
})
