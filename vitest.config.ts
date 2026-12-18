import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Garde-fou : aucun test n'écrit dans les données réelles de Nestor (tests/unit/outils/garde-donnees.ts).
  test: { include: ['tests/unit/**/*.test.ts'], environment: 'node', globalSetup: ['tests/unit/outils/garde-donnees.ts'] },
});
