import type { ItemInput } from './backend.ts'
import { BackendError } from './backend.ts'

export function cleanName(value: string) {
  const name = value.trim()
  if (!name || name.length > 60) throw new BackendError('conflict', 'Escribí un nombre de hasta 60 caracteres.')
  return name
}

export function cleanItem(input: ItemInput): ItemInput {
  const title = input.title.trim()
  const description = input.description.trim()
  if (!title || title.length > 80 || /[\r\n]/.test(title) || description.length > 240) {
    throw new BackendError('conflict', 'Revisá el nombre y la descripción.')
  }
  if (!Number.isInteger(input.points) || input.points < 1 || input.points > 1_000_000) {
    throw new BackendError('conflict', 'Ingresá un número entero de puntos entre 1 y 1.000.000.')
  }
  return { title, description, points: input.points }
}
