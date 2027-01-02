// Faux serveur compatible OpenAI, lancé par la « commande » d'un fournisseur : node faux-openai.mjs <port> <trace>
// Chaque lancement ajoute « 1 » à la trace ; arrêt seul après 15 s.
import fs from 'node:fs';
import http from 'node:http';

const [port, trace] = process.argv.slice(2);
fs.appendFileSync(trace, '1');
http
  .createServer((req, rep) => {
    req.resume();
    rep.setHeader('content-type', 'application/json');
    rep.end(JSON.stringify({ model: 'faux', choices: [{ message: { content: 'lancé' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
  })
  .listen(Number(port), '127.0.0.1');
setTimeout(() => process.exit(0), 15_000);
