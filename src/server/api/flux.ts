/**
 * Flux des changements (SSE, lecture seule, générique).
 * Chaque événement du bus (changement de tâche, passage du moteur, changement fait par un autre processus)
 * est envoyé avec son type et, si connus, le projet et le lot concernés. Un battement régulier garde la connexion ouverte.
 * L'abonnement au bus est libéré à la déconnexion du client.
 */
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import type { BusEvenements, EvenementServeur } from '../evenements.js';

export interface OptionsFlux {
  bus: BusEvenements;
  /** Projet et lot d'une tâche (d'après son entrée), s'ils sont connus. */
  resoudre?: (tacheId: number) => { projet?: string; lot?: string } | undefined;
  battementMs?: number;
}

export function routesFlux({ bus, resoudre, battementMs = 15_000 }: OptionsFlux): Hono {
  const api = new Hono();

  api.get('/flux', (c) =>
    streamSSE(c, async (stream) => {
      const envoyer = (event: string, donnees: unknown) => {
        stream.writeSSE({ event, data: JSON.stringify(donnees) }).catch(() => {});
      };
      const fin = new Promise<void>((r) => stream.onAbort(() => r()));
      const libere = bus.abonner((e: EvenementServeur) => {
        let lien: { projet?: string; lot?: string } | undefined;
        try {
          lien = resoudre?.(e.tacheId);
        } catch {
          lien = undefined;
        }
        envoyer(e.type, { ...e, projet: lien?.projet ?? null, lot: lien?.lot ?? null });
      });
      const minuteur = setInterval(() => envoyer('battement', { le: Date.now() }), battementMs);
      try {
        envoyer('pret', {});
        await fin;
      } finally {
        clearInterval(minuteur);
        libere();
      }
    }),
  );

  return api;
}
