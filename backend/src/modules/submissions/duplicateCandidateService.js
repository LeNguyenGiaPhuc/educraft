import sharp from 'sharp'

async function hashAtAngle(buffer, angle) {
  const { data } = await sharp(buffer).rotate(angle, { background: '#ffffff' })
    .flatten({ background: '#ffffff' }).trim({ background: '#ffffff', threshold: 15 })
    .resize(9, 8, { fit: 'fill' }).grayscale().raw().toBuffer({ resolveWithObject: true })
  let value = 0n
  for (let row = 0; row < 8; row++) {
    for (let column = 0; column < 8; column++) {
      value = (value << 1n) | BigInt(data[row * 9 + column] > data[row * 9 + column + 1] ? 1 : 0)
    }
  }
  return value.toString(16).padStart(16, '0')
}

export async function createVisualSignature(buffer) {
  const hashes = []
  for (const angle of [-8, 0, 8]) hashes.push(await hashAtAngle(buffer, angle))
  return hashes.join(':')
}

export function signatureDistance(first, second) {
  const left = first.split(':').map(value => BigInt(`0x${value}`))
  const right = second.split(':').map(value => BigInt(`0x${value}`))
  let best = 64
  for (const a of left) for (const b of right) {
    let diff = a ^ b
    let count = 0
    while (diff) { count++; diff &= diff - 1n }
    best = Math.min(best, count)
  }
  return best
}

export function isSuspectedDuplicate(firstCount, secondCount, matches) {
  const first = new Set(matches.map(match => match.first))
  const second = new Set(matches.map(match => match.second))
  return first.size > firstCount / 2 && second.size > secondCount / 2
}
