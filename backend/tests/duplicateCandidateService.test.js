import assert from 'node:assert/strict'
import test from 'node:test'
import sharp from 'sharp'
import { createVisualSignature, signatureDistance, isSuspectedDuplicate } from '../src/modules/submissions/duplicateCandidateService.js'

const page = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1100">
  <rect width="800" height="1100" fill="white"/>
  <path d="M100 130 Q180 125 290 142 M100 185 Q250 168 490 190 M120 250 Q290 230 700 255 M100 360 Q210 335 430 365 M100 425 Q280 400 675 440 M120 700 Q250 680 530 710 M100 790 Q230 770 610 800" stroke="#1f3340" stroke-width="8" fill="none"/>
</svg>`)

test('a second camera angle of the same page stays a visual candidate', async () => {
  const angled = await sharp(page).rotate(7, { background: 'white' }).png().toBuffer()
  const first = await createVisualSignature(page)
  const second = await createVisualSignature(angled)
  assert.ok(signatureDistance(first, second) <= 24, signatureDistance(first, second))
})

test('warning requires distinct visual page matches and a majority on both attempts', () => {
  assert.equal(isSuspectedDuplicate(1, 1, [{ first: 1, second: 1 }]), true)
  assert.equal(isSuspectedDuplicate(3, 3, [{ first: 1, second: 1 }, { first: 2, second: 2 }]), true)
  assert.equal(isSuspectedDuplicate(5, 5, [{ first: 1, second: 1 }, { first: 2, second: 2 }]), false)
  assert.equal(isSuspectedDuplicate(2, 2, [{ first: 1, second: 1 }]), false)
  assert.equal(isSuspectedDuplicate(3, 3, [{ first: 1, second: 1 }, { first: 1, second: 2 }]), false)
})
