import { randomUUID } from 'node:crypto'
import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { doc, getDoc } from 'firebase/firestore'
import type { Firestore } from 'firebase/firestore'
import { names, rulesEnvironment, seedCatalog } from '../fixtures.ts'
import { pairKey } from '../../src/pairing.ts'

const uidLookupUrl = 'http://127.0.0.1:19099/identitytoolkit.googleapis.com/v1/projects/demo-entre-dos/accounts:batchGet'

async function signIn(page: Page, name: string, email: string) {
  // The emulator's OAuth widget loads optional styles and scripts from public CDNs.
  // Keep this test local and wait for its inline form handlers.
  await page.context().route(/^https:\/\/(?:unpkg\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)\//, route => route.abort())
  await page.goto('/')
  const popupPromise = page.waitForEvent('popup')
  await page.getByRole('button', { name: 'Continuar con Google' }).click()
  const popup = await popupPromise
  await popup.waitForLoadState('domcontentloaded')
  await popup.getByRole('button', { name: /Add new account/ }).click()
  await popup.locator('#email-input').fill(email)
  await popup.locator('#display-name-input').fill(name)
  await popup.getByRole('button', { name: 'Sign in with Google.com' }).click()
  await expect(page.getByRole('heading', { name: 'Mi código' })).toBeVisible()
}

async function codeFrom(page: Page) {
  const code = page.locator('.pair-code')
  await expect(code).toHaveText(/^[a-f0-9]{32}$/)
  return code.innerText()
}

async function connect(page: Page, code: string) {
  await page.getByRole('button', { name: 'Ingresar código de otra persona' }).click()
  await page.getByLabel('Código de la otra persona').fill(code)
  await page.getByRole('button', { name: 'Vincular', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Mis puntos' })).toBeVisible()
}

async function disconnect(page: Page) {
  await page.getByRole('button', { name: 'Desvincular pareja' }).click()
  const confirmation = page.getByRole('dialog')
  await expect(confirmation).toContainText('Se guardan los dos saldos y el historial.')
  await confirmation.getByRole('button', { name: 'Confirmar desvinculación' }).click()
  await expect(page.getByRole('heading', { name: 'Mi código' })).toBeVisible()
}

async function award(page: Page, activity: string) {
  await page.getByRole('button', { name: 'Sumarle puntos a mi pareja' }).click()
  const dialog = page.getByRole('dialog')
  const option = dialog.getByRole('option', { name: new RegExp(activity) })
  await dialog.getByLabel('Actividad').selectOption(await option.getAttribute('value') ?? '')
  await dialog.getByRole('button', { name: 'Otorgar puntos' }).click()
  await expect(dialog).toBeHidden()
}

test('Google local, dos perfiles, puntos, cupón, histórico y recarga', async ({ browser, page, baseURL }, testInfo) => {
  const environment = await rulesEnvironment()
  const partnerContext = await browser.newContext({ baseURL, viewport: page.viewportSize() ?? undefined })
  const partnerPage = await partnerContext.newPage()
  const identifier = randomUUID()
  const email1 = `luca-${identifier}@example.test`
  const email2 = `mara-${identifier}@example.test`
  const balance = page.getByRole('region', { name: 'Mis puntos' })
  const partnerBalance = partnerPage.getByRole('region', { name: 'Mis puntos' })
  try {
    await signIn(page, names.owner, email1)
    await signIn(partnerPage, names.partner, email2)
    const originalCode = await codeFrom(partnerPage)
    if (testInfo.project.name === 'chromium-390') {
      await page.screenshot({ path: testInfo.outputPath('Entre-dos-Vincular.png') })
    }
    await connect(page, originalCode)
    const response = await fetch(uidLookupUrl, { headers: { Authorization: 'Bearer owner' } })
    expect(response.ok).toBe(true)
    const { users } = await response.json() as { users: Array<{ email: string; localId: string }> }
    const ownerUid = users.find(user => user.email === email1)?.localId
    const partnerUid = users.find(user => user.email === email2)?.localId
    if (!ownerUid || !partnerUid) throw new Error('Las cuentas ficticias no se registraron en el emulador.')
    await environment.withSecurityRulesDisabled(async context => {
      const db = context.firestore() as unknown as Firestore
      const [first, second] = await Promise.all([getDoc(doc(db, 'accounts', ownerUid)), getDoc(doc(db, 'accounts', partnerUid))])
      await seedCatalog(db, pairKey(first.get('id'), second.get('id')), second.get('id'))
    })

    await partnerPage.reload()
    await expect(partnerBalance).toContainText('0 puntos')
    await page.reload()
    await expect(balance).toContainText('0 puntos')
    const massage = page.getByRole('button', { name: /15 min de masajes/ })
    await massage.click()
    await expect(page.getByRole('dialog')).toContainText('Todavía no tenés puntos suficientes.')
    await expect(page.getByRole('button', { name: 'Confirmar canje' })).toHaveCount(0)
    await page.getByRole('button', { name: 'Cerrar', exact: true }).click()

    await award(page, 'Compra en el súper')
    await expect(balance).toContainText('0 puntos')
    await partnerPage.reload()
    await expect(partnerBalance).toContainText('10 puntos')
    await award(partnerPage, 'Preparar el mate')
    await award(partnerPage, 'Compra en el súper')
    await award(partnerPage, 'Acompañar a tomar sol')
    await expect(partnerBalance).toContainText('10 puntos')
    await page.reload()
    await expect(balance).toContainText('150 puntos')
    await expect(page.getByText('Acompañar a tomar sol')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width)

    if (testInfo.project.name === 'chromium-390') {
      await page.screenshot({ path: testInfo.outputPath('Entre-dos-Inicio.png') })
      await page.setViewportSize({ width: 424, height: 930 })
      await page.screenshot({ path: testInfo.outputPath('Entre-dos-Comparacion-Tierra.png') })
      await page.setViewportSize({ width: 390, height: 844 })
    }

    await page.getByRole('button', { name: 'Cupones', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Cupones', exact: true })).toBeVisible()
    if (testInfo.project.name === 'chromium-390') await page.screenshot({ path: testInfo.outputPath('Entre-dos-Cupones.png') })
    await page.getByRole('listitem').filter({ hasText: '15 min de masajes' }).getByRole('button', { name: 'Canjear' }).click()
    await page.getByRole('button', { name: 'Confirmar canje' }).click()
    await expect(page.getByText('Tenés 50 puntos disponibles.')).toBeVisible()
    await page.getByRole('button', { name: 'Mis canjes' }).click()
    await expect(page.getByText('Pendiente de confirmar')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Confirmar pedido' })).toHaveCount(0)

    await partnerPage.getByRole('button', { name: 'Cupones', exact: true }).click()
    await partnerPage.getByRole('button', { name: 'Editar 15 min de masajes' }).click()
    await partnerPage.getByRole('textbox', { name: 'Nombre', exact: true }).fill('Masaje corto')
    await partnerPage.getByRole('spinbutton', { name: 'Costo en puntos' }).fill('120')
    await partnerPage.getByRole('button', { name: 'Guardar', exact: true }).click()
    await expect(partnerPage.getByText('Masaje corto')).toBeVisible()
    await partnerPage.getByRole('button', { name: 'Mis canjes' }).click()
    for (const action of ['Confirmar pedido', 'Marcar cumplido']) {
      await partnerPage.getByRole('button', { name: action }).click()
      await partnerPage.getByRole('dialog').getByRole('button', { name: action }).click()
      await expect(partnerPage.getByRole('dialog')).toBeHidden()
    }
    await expect(partnerPage.getByText('Cumplido', { exact: true })).toBeVisible()

    await page.getByRole('button', { name: 'Actividades', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Actividades', exact: true })).toBeVisible()
    if (testInfo.project.name === 'chromium-390') await page.screenshot({ path: testInfo.outputPath('Entre-dos-Actividades.png') })
    await page.getByRole('button', { name: 'Crear actividad' }).click()
    await page.getByRole('textbox', { name: 'Nombre', exact: true }).fill('Regar las plantas')
    await page.getByRole('spinbutton', { name: 'Valor en puntos' }).fill('20')
    await page.getByRole('button', { name: 'Guardar', exact: true }).click()
    await expect(page.getByText('Regar las plantas')).toBeVisible()
    await page.reload()
    await expect(page.getByText('Regar las plantas')).toBeVisible()

    await page.getByRole('button', { name: 'Cupones', exact: true }).click()
    await page.getByRole('button', { name: 'Crear cupón' }).click()
    await page.getByRole('textbox', { name: 'Nombre', exact: true }).fill('Paseo de domingo')
    await page.getByRole('spinbutton', { name: 'Costo en puntos' }).fill('35')
    await page.getByRole('button', { name: 'Guardar', exact: true }).click()
    await expect(page.getByText('Paseo de domingo')).toBeVisible()

    await page.getByRole('button', { name: 'Historial', exact: true }).click()
    const original = page.getByRole('listitem').filter({ hasText: '15 min de masajes' })
    await expect(original).toContainText('−100')
    await expect(original).toContainText('Cumplido')
    await page.getByRole('button', { name: 'Editar nombre' }).click()
    await page.getByRole('textbox', { name: 'Nombre visible' }).fill('Luca del Sur')
    await page.getByRole('button', { name: 'Guardar nombre' }).click()
    await expect(page.getByText('Luca del Sur')).toBeVisible()
    await page.reload()
    await expect(page.getByText('Luca del Sur')).toBeVisible()
    await disconnect(page)
    await partnerPage.reload()
    const restoredCode = await codeFrom(partnerPage)
    expect(restoredCode).not.toBe(originalCode)
    await connect(page, restoredCode)
    await expect(balance).toContainText('50 puntos')
    await page.getByRole('button', { name: 'Historial', exact: true }).click()
    await expect(original).toContainText('Cumplido')

    await page.getByRole('button', { name: 'Cerrar sesión' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Cerrar sesión' }).click()
    await expect(page.getByRole('button', { name: 'Continuar con Google' })).toBeVisible()
  } finally {
    await partnerContext.close()
    await environment.cleanup()
  }
})
