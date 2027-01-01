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
  await expect(page.getByRole('combobox', { name: /Projet/ })).toBeVisible();
  await expect(page.getByLabel('Recherche globale')).toBeDisabled();
  await expect(page.getByText('Je suis au repos')).toBeVisible();
  await expect(page.getByRole('button', { name: /À faire pour moi/ })).toBeVisible();

  // Après rechargement, la session est gardée.
  await page.reload();
  await expect(page.getByText('Je suis au repos')).toBeVisible();
});

test('onglets : trois cliquables, quatre grisés, plan ou lot en cours, colonne de widgets', async ({ page }) => {
  await seConnecter(page);
  const nav = page.getByRole('navigation', { name: 'Onglets' });
  await expect(nav.getByRole('button')).toHaveText([/Accueil/, /Conception/, /Plan/, /Lot en cours/, /Architecture/, /Livraison/, /Documents/]);

  await expect(page.getByRole('region', { name: 'Prochaine action' })).toBeVisible();
  await nav.getByRole('button', { name: 'Plan' }).click();
  await expect(page.getByRole('heading', { name: 'Plan · Projet de test' })).toBeVisible();
  await nav.getByRole('button', { name: /Lot en cours/ }).click();
  await expect(page.getByRole('navigation', { name: 'Lots menés' })).toBeVisible();
  await nav.getByRole('button', { name: 'Accueil' }).click();

  for (const nom of ['Conception', 'Architecture', 'Livraison', 'Documents']) {
    await expect(nav.getByRole('button', { name: nom })).toBeDisabled();
  }
  await expect(page.getByRole('complementary', { name: 'Widgets' })).toBeVisible();
});

test('accueil : prochaine action, projets, attentes, événements, puis vue gardée au rechargement', async ({ page }) => {
  await seConnecter(page);
  const bandeau = page.getByRole('region', { name: 'Prochaine action' });
  await expect(bandeau).toContainText('Débloquer L-02');
  await bandeau.getByRole('button', { name: 'Plus tard' }).click();
  await expect(bandeau).toContainText('Valider L-03');
  await bandeau.getByRole('button', { name: 'Plus tard' }).click();
  await expect(bandeau).toContainText('Débloquer L-02');

  const carte = page.getByRole('button', { name: 'Projet Projet de test' });
  await expect(carte).toContainText('33');
  await expect(carte).toContainText('Phase 1 · 1 lot sur 3 validé');
  await expect(page.getByRole('region', { name: 'Nouveau projet' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'À faire pour moi' }).getByRole('button')).toHaveCount(2);
  await expect(page.getByRole('region', { name: "Aujourd'hui" })).toContainText('L-02 : lot bloqué');
  await expect(page.getByRole('region', { name: 'Cohérence du plan' })).toContainText('dernier contrôle après L-01 : rien ne dérive');

  await page.getByRole('combobox', { name: /Projet/ }).selectOption('essai');
  await bandeau.getByRole('button', { name: 'Voir le blocage' }).click();
  await expect(page.getByRole('heading', { name: 'Second lot' })).toBeVisible();

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Second lot' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: /Projet/ })).toHaveValue('essai');
});

test('téléphone : « À faire pour moi » en premier', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seConnecter(page);
  const aFaire = page.getByRole('region', { name: 'À faire pour moi' });
  const bandeau = page.getByRole('region', { name: 'Prochaine action' });
  await expect(aFaire).toBeVisible();
  await expect(bandeau).toBeVisible();
  expect((await aFaire.boundingBox())!.y).toBeLessThan((await bandeau.boundingBox())!.y);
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
