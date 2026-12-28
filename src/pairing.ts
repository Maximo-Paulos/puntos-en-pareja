export const codeLifeMs = 24 * 60 * 60 * 1000

export function freshCode() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), value => value.toString(16).padStart(2, '0')).join('')
}

export function cleanCode(value: string) {
  return value.replace(/[\s-]/g, '').toLowerCase()
}

export function isCode(value: string) {
  return /^[a-f0-9]{32}$/.test(value)
}

export function pairKey(one: string, two: string) {
  return [one, two].sort().join('_')
}
