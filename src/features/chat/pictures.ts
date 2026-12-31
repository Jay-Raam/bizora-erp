import { ApiError } from "@/lib/api"
import { toBase64 } from "@/shared/chat/crypto"
import { LARGEST_THUMB } from "@/shared/chat/files"

const LONGEST_SIDE = 1600
const THUMB_SIDE = 320

async function readPicture(file: Blob): Promise<ImageBitmap> {
  const picture = await createImageBitmap(file).catch(() => null)
  if (!picture)
    throw new ApiError("This picture cannot be read. Choose a PNG or JPG.", "INVALID")
  return picture
}

/** Draws again, which leaves out what else a photo carries, such as where it was taken. */
async function draw(
  picture: ImageBitmap,
  from: { x: number; y: number; width: number; height: number },
  width: number,
  height: number,
  quality: number
): Promise<Blob> {
  const canvas = document.createElement("canvas")
  canvas.width = width
  canvas.height = height
  const pen = canvas.getContext("2d")!
  // Where a PNG is transparent, a JPEG would be black.
  pen.fillStyle = "#fff"
  pen.fillRect(0, 0, width, height)
  pen.drawImage(picture, from.x, from.y, from.width, from.height, 0, 0, width, height)
  const jpeg = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", quality)
  )
  if (!jpeg) throw new ApiError("This picture cannot be used.", "INVALID")
  return jpeg
}

/** The middle of a photo as a square, for a profile. */
export async function makeSquare(file: Blob, size: number): Promise<Blob> {
  const picture = await readPicture(file)
  const side = Math.min(picture.width, picture.height)
  const from = {
    x: (picture.width - side) / 2,
    y: (picture.height - side) / 2,
    width: side,
    height: side,
  }
  return draw(picture, from, size, size, 0.9)
}

const fit = ({ width, height }: ImageBitmap, longest: number) => {
  const scale = Math.min(1, longest / Math.max(width, height))
  return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))]
}

/** A photo for a chat: sharp on any screen, small for a phone, with a tiny one to show at once. */
export async function makePhoto(file: Blob) {
  const picture = await readPicture(file)
  const whole = { x: 0, y: 0, width: picture.width, height: picture.height }
  const [width, height] = fit(picture, LONGEST_SIDE)
  const photo = await draw(picture, whole, width, height, 0.82)
  const [thumbWidth, thumbHeight] = fit(picture, THUMB_SIDE)
  let thumb = ""
  for (const quality of [0.6, 0.4, 0.2, 0.05]) {
    const small = await draw(picture, whole, thumbWidth, thumbHeight, quality)
    thumb = toBase64(await small.arrayBuffer())
    if (thumb.length <= LARGEST_THUMB) break
  }
  return { photo, width, height, thumb }
}
