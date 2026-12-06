/**
 * Represent a finite number's shortest round-trip decimal spelling as an
 * integer coefficient times a power of ten (including scientific notation).
 */
function decimalParts(value: number) {
  const [mantissa = '', exponent = '0'] = value.toString().split('e')
  const [whole = '', fraction = ''] = mantissa.split('.')
  return {
    coefficient: BigInt(whole + fraction),
    exponent: Number(exponent) - fraction.length
  }
}

/**
 * Add a relative widget step without introducing binary floating-point residue.
 *
 * Use decimal arithmetic for the value, step and step count, then convert the
 * result to a Number once. This preserves manually entered off-grid precision
 * instead of rounding to the display precision or snapping to a step grid.
 */
export function addDecimalSteps(
  value: number,
  step: number,
  count: number
): number {
  // Retain existing integer arithmetic (in particular, seed widgets) and
  // non-finite/legacy input handling.
  if (
    !Number.isFinite(value) ||
    !Number.isFinite(step) ||
    !Number.isFinite(count) ||
    (Number.isInteger(value) &&
      Number.isInteger(step) &&
      Number.isInteger(count))
  ) {
    return value + step * count
  }
  if (step === 0 || count === 0) return value

  const a = decimalParts(value)
  const b = decimalParts(step)
  const c = decimalParts(count)
  const offsetExponent = b.exponent + c.exponent
  const exponent = Math.min(a.exponent, offsetExponent)
  const sum =
    a.coefficient * 10n ** BigInt(a.exponent - exponent) +
    b.coefficient * c.coefficient * 10n ** BigInt(offsetExponent - exponent)

  return Number(`${sum}e${exponent}`)
}
