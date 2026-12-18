/** Zone vide d'un onglet : dit dans quel lot son contenu sera construit. */
export function ZoneVide({ titre, lot }: { titre: string; lot: string }) {
  return (
    <section className="carte" aria-label={titre}>
      <h2 className="m-0 text-[17px] font-semibold text-encre">{titre}</h2>
      <p className="m-0 text-sm text-[#555D6B]">Cette page sera construite en {lot}.</p>
    </section>
  );
}
