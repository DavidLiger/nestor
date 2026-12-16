// Faux « claude -p » pour les tests unitaires : aucun appel réel.
// Comportement choisi par FAUX_CLAUDE_MODE (ok, lent, erreur-api, outils, sans-resultat, ecrit, non-json) ;
// version annoncée dans le message d'initialisation : FAUX_CLAUDE_VERSION.
import fs from 'node:fs';

const mode = process.env.FAUX_CLAUDE_MODE ?? 'ok';
const args = process.argv.slice(2);
const ecrire = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const init = (tools = []) =>
  ecrire({ type: 'system', subtype: 'init', cwd: process.cwd(), tools, mcp_servers: [], model: 'claude-faux-1', claude_code_version: process.env.FAUX_CLAUDE_VERSION ?? '0.0.0-faux' });
const usage = { input_tokens: 12, cache_creation_input_tokens: 100, cache_read_input_tokens: 3000, output_tokens: 7 };

let entree = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (m) => (entree += m));
process.stdin.on('end', () => {
  if (mode === 'sans-resultat') {
    process.stderr.write("error: unknown option '--safe-mode'\n");
    process.exit(1);
  }
  if (mode === 'non-json') process.stdout.write('Avertissement quelconque\n');
  if (mode === 'outils') {
    init(['Read', 'Write']);
    setTimeout(() => {}, 60000);
    return;
  }
  init();
  if (mode === 'lent') {
    setTimeout(() => {}, 60000);
    return;
  }
  if (mode === 'ecrit') fs.writeFileSync('trace.txt', 'x');
  if (mode === 'erreur-api') {
    ecrire({ type: 'result', subtype: 'success', is_error: true, api_error_type: 'authentication_error', result: 'Authentication error', usage, duration_api_ms: 0, total_cost_usd: 0 });
    process.exit(1);
  }
  const texte = JSON.stringify({ args, cwd: process.cwd(), entree, cleApi: process.env.ANTHROPIC_API_KEY ?? null });
  ecrire({ type: 'assistant', message: { content: [{ type: 'text', text: texte }] } });
  // dernière ligne sans retour à la ligne final : doit être lue quand même
  process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: texte, usage, num_turns: 1, duration_api_ms: 42, total_cost_usd: 0.001, modelUsage: {}, permission_denials: [] }));
});
