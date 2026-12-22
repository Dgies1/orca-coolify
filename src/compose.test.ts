import { assert, test } from 'orca/testing'
import { imagesIn, withImage } from '../panel/compose.js'

const FILE = `services:
  web: # front
    environment:
      - A=1
    image: 'ghcr.io/x/web:\${TAG:-latest}' # pinned
  db:
    image: postgres:16
    labels:
      note: "image: nope"
`

test('finds each image with its service and leaves the rest untouched', () => {
  assert.deepEqual(imagesIn(FILE), [
    { line: 4, service: 'web', image: 'ghcr.io/x/web:\${TAG:-latest}' },
    { line: 6, service: 'db', image: 'postgres:16' }
  ])
  assert.equal(withImage(FILE, 6, 'postgres:$$1'), FILE.replace('postgres:16', () => 'postgres:$$1'))
  assert.ok(withImage(FILE, 4, 'web:2').includes("    image: 'web:2' # pinned\n"))
})
