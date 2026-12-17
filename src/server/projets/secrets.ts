/** Masque jetons et identifiants avant tout log, toute preuve ou tout message d'erreur. */
export function masquerSecrets(texte: string): string {
  return texte
    .replace(/\b(https?:\/\/)[^\s/@]+@/gi, '$1***@')
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{16,})/g, '***')
    .replace(/\b(authorization\s*:\s*)(?:(?:bearer|basic|token)\s+)?\S+/gi, '$1***')
    .replace(/\b((?:GH|GITHUB|GITLAB|GLAB)_[A-Z_]*TOKEN\s*[=:]\s*)\S+/g, '$1***');
}
