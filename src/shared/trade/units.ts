import {
  formatQuantity,
  multiplyByQuantity,
  type Paise,
  type Thousandths,
} from "../money"

/**
 * An item is counted in one unit, such as pieces, and can also come in a bigger one, such as a box
 * of 12. A paper keeps the unit that was typed, because the customer and the GST return see it.
 * `perUnit` says how many pieces that is, and only the pieces move the stock.
 */
export const ONE: Thousandths = 1_000

type Measured = { quantity: Thousandths; perUnit: Thousandths }

/** The quantity in the unit that the stock is counted in. */
export const piecesOf = ({ quantity, perUnit }: Measured): Thousandths =>
  perUnit === ONE ? quantity : multiplyByQuantity(perUnit, quantity)

/** What a bigger unit costs at the rate of one piece. */
export const rateOfPack = (rate: Paise, size: Thousandths): Paise =>
  multiplyByQuantity(rate, size)

export const rateOfPiece = (rate: Paise, size: Thousandths): Paise =>
  Math.round((rate * ONE) / size)

/** "120 pcs", beside 10 boxes. Empty when nothing was converted. */
export const piecesText = (line: Measured & { baseUnit: string }): string =>
  line.perUnit === ONE ? "" : `${formatQuantity(piecesOf(line))} ${line.baseUnit}`

/** "9 box and 4 pcs", for what is on the shelf. Empty when it does not fill one. */
export function inPacks(
  pieces: Thousandths,
  {
    unit,
    packUnit,
    packSize,
  }: { unit: string; packUnit: string; packSize: number | null }
): string {
  if (!packUnit || !packSize || pieces < packSize) return ""
  const packs = Math.floor(pieces / packSize)
  const rest = pieces - packs * packSize
  return `${packs} ${packUnit}${rest > 0 ? ` and ${formatQuantity(rest)} ${unit}` : ""}`
}
