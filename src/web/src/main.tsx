import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// Polices servies par le serveur local (paquets npm), aucune requête vers Internet.
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import '@fontsource/space-grotesk/500.css';
import '@fontsource/space-grotesk/600.css';
import '@fontsource/space-grotesk/700.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';
import { registerSW } from 'virtual:pwa-register';
import { App } from './App';
import './index.css';
import { demanderRechargement } from './saisie';

// Service worker : une nouvelle version publiée est cherchée au retour sur l'appli et chaque minute ;
// trouvée, elle s'installe et la page se recharge d'elle-même (registerType autoUpdate), sans effacer les données du site ;
// pendant une saisie, le rechargement attend (saisie.ts).
registerSW({
  immediate: true,
  onNeedReload: demanderRechargement,
  onRegisteredSW(_url, enregistrement) {
    if (!enregistrement) return;
    const chercher = () => {
      if (!enregistrement.installing && navigator.onLine) void enregistrement.update().catch(() => {});
    };
    setInterval(chercher, 60_000);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') chercher();
    });
  },
});

createRoot(document.getElementById('racine')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
