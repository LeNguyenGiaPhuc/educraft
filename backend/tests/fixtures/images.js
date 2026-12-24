import sharp from 'sharp'

const whitePixel = { create: { width: 1, height: 1, channels: 3, background: '#ffffff' } }

export const validImages = Object.freeze({
  'image/jpeg': await sharp(whitePixel).jpeg().toBuffer(),
  'image/png': await sharp(whitePixel).png().toBuffer(),
  'image/webp': await sharp(whitePixel).webp().toBuffer(),
})
