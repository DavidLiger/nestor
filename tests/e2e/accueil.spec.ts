import { expect, test } from '@playwright/test';

async function seConnecter(page: import('@playwright/test').Page) {
  await page.goto('/');
  await page.getByLabel('Mot de passe').fill('mot-de-passe-e2e');
  await page.getByRole('button', { name: 'Se connecter' }).click();
}

test('connexion puis cadre de l\'interface', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Nestor' })).toBeVisible();

  await page.getByLabel('Mot de passe').fill('faux-mot-de-passe');
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await expect(page.getByRole('alert')).toHaveText('Mot de passe incorrect.');

  await page.getByLabel('Mot de passe').fill('mot-de-passe-e2e');
  await page.getByRole('button', { name: 'Se connecter' }).click();

  // Barre du haut
  await expect(page.getByRole('heading', { name: 'Nestor' })).toBeVisible();
  await expect(page.getByText('ton majordome de dev')).toBeVisible();
  await expect(page.getByLabel('Projet')).toBeVisible();
  await expect(page.getByLabel('Recherche globale')).toBeDisabled();
  await expect(page.getByText('Je suis au repos')).toBeVisible();
  await expect(page.getByRole('button', { name: /À faire pour moi/ })).toBeVisible();

  // Après rechargement, la session est gardée.
  await page.reload();
  await expect(page.getByText('Je suis au repos')).toBeVisible();
});

test('onglets : trois cliquables, quatre grisés, zones vides ou lot en cours, colonne de widgets', async ({ page }) => {
  await seConnecter(page);
  const nav = page.getByRole('navigation', { name: 'Onglets' });
  await expect(nav.getByRole('button')).toHaveText([/Accueil/, /Conception/, /Plan/, /Lot en cours/, /Architecture/, /Livraison/, /Documents/]);

  await expect(page.getByText('construite en L1-07b2')).toBeVisible();
  await nav.getByRole('button', { name: 'Plan' }).click();
  await expect(page.getByText('construite en L1-07d')).toBeVisible();
  await nav.getByRole('button', { name: /Lot en cours/ }).click();
  await expect(page.getByText(/Aucun lot mené/)).toBeVisible();
  await nav.getByRole('button', { name: 'Accueil' }).click();

  for (const nom of ['Conception', 'Architecture', 'Livraison', 'Documents']) {
    await expect(nav.getByRole('button', { name: nom })).toBeDisabled();
  }
  await expect(page.getByRole('complementary', { name: 'Widgets' })).toBeVisible();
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
