/** Mascotte de Nestor : petit robot majordome (antenne, nœud papillon, monocle), dessiné en SVG. */
export function Mascotte({ taille = 38 }: { taille?: number }) {
  return (
    <svg
      role="img"
      aria-label="Nestor, le robot majordome"
      width={taille}
      height={taille}
      viewBox="0 0 64 64"
      style={{ flexShrink: 0 }}
    >
      <path d="M32 6 V12" stroke="#C9962E" strokeWidth="2.5" strokeLinecap="round" />
      <circle cx="32" cy="5" r="3" fill="#C9962E" />
      <rect x="8" y="22" width="5" height="10" rx="2" fill="#C9962E" />
      <rect x="51" y="22" width="5" height="10" rx="2" fill="#C9962E" />
      <rect x="12" y="12" width="40" height="30" rx="12" fill="#F3EFE6" stroke="#1E2A44" strokeWidth="2.5" />
      <rect x="18" y="18" width="28" height="18" rx="8" fill="#1E2A44" />
      <circle cx="26" cy="27" r="3.5" fill="#7FE3C4" />
      <circle cx="38" cy="27" r="3.5" fill="#7FE3C4" />
      <circle cx="38" cy="27" r="6" fill="none" stroke="#C9962E" strokeWidth="1.8" />
      <path d="M44 29 Q47 34 45 40" fill="none" stroke="#C9962E" strokeWidth="1.2" />
      <path d="M27 32 Q32 35 37 32" fill="none" stroke="#7FE3C4" strokeWidth="2" strokeLinecap="round" />
      <rect x="28" y="41" width="8" height="4" fill="#555D6B" />
      <path d="M16 60 L18 47 Q32 41 46 47 L48 60 Z" fill="#1E2A44" />
      <path d="M26 45 L32 55 L38 45 Z" fill="#FFFFFF" />
      <path d="M27 45 L32 48 L27 51 Z M37 45 L32 48 L37 51 Z" fill="#C9962E" />
    </svg>
  );
}
