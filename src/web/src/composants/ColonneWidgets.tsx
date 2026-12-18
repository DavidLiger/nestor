/** Colonne de widgets à droite : vide dans ce lot. */
export function ColonneWidgets() {
  return (
    <aside
      aria-label="Widgets"
      className="flex flex-col gap-[18px]"
      style={{ flex: '1 1 320px', maxWidth: 400 }}
    />
  );
}
