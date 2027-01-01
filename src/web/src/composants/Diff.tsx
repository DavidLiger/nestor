/** Patch en vue diff : ajouts en vert, retraits en rouge, en-têtes repérés. */
const style = (l: string) =>
  l.startsWith('diff --git')
    ? { background: '#1E2A44', color: '#FFFFFF', fontWeight: 700 }
    : l.startsWith('@@')
      ? { background: '#E8EEF8', color: '#2B4C8C' }
      : l.startsWith('+') && !l.startsWith('+++')
        ? { background: '#E7F3EC', color: '#1F5C39' }
        : l.startsWith('-') && !l.startsWith('---')
          ? { background: '#FDECEA', color: '#8F1D14' }
          : { color: '#3F4652' };

export function Diff({ texte }: { texte: string }) {
  return (
    <div role="region" aria-label="Patch" style={{ overflow: 'auto', maxHeight: '70vh', border: '1px solid #E6E1D6', borderRadius: 10, fontFamily: "'JetBrains Mono', monospace", fontSize: 12, lineHeight: 1.6 }}>
      <div style={{ minWidth: 'max-content' }}>
        {texte.split('\n').map((l, i) => (
          <div key={i} style={{ ...style(l), padding: '0 10px', whiteSpace: 'pre' }}>
            {l || ' '}
          </div>
        ))}
      </div>
    </div>
  );
}
