import { expect, test } from '@playwright/test';

test('connexion puis état du serveur', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Nestor' })).toBeVisible();

  await page.getByLabel('Mot de passe').fill('faux-mot-de-passe');
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await expect(page.getByRole('alert')).toHaveText('Mot de passe incorrect.');

  await page.getByLabel('Mot de passe').fill('mot-de-passe-e2e');
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await expect(page.getByText('Serveur : en marche')).toBeVisible();

  await page.reload();
  await expect(page.getByText('Serveur : en marche')).toBeVisible();
});

test('la web app est installable (manifeste et service worker)', async ({ page, request }) => {
  const manifeste = await request.get('/manifest.webmanifest');
  expect(manifeste.ok()).toBe(true);
  const json = await manifeste.json();
  expect(json).toMatchObject({ name: 'Nestor', display: 'standalone', start_url: '/' });
  expect(json.icons.map((i: { sizes: string }) => i.sizes)).toEqual(expect.arrayContaining(['192x192', '512x512']));

  await page.goto('/');
  const enregistre = await page.evaluate(async () => !!(await navigator.serviceWorker.ready));
  expect(enregistre).toBe(true);
});
