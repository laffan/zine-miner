/**
 * The bundled typefaces (public/fonts, all SIL OFL or Apache 2.0). Each has
 * the four styles the booklet uses; display faces have one, which stands in
 * for all four. Fonts the user uploads join this list as `custom:<id>`.
 */
export type StyleKey = "regular" | "bold" | "italic" | "boldItalic";

export interface FontFamilyDef {
  id: string;
  label: string;
  category: "serif" | "sans" | "mono" | "display" | "custom";
  files: Partial<Record<StyleKey, string>>;
}

const four = (dir: string, prefix: string): Partial<Record<StyleKey, string>> => ({
  regular: `${dir}/${prefix}-Regular.ttf`,
  bold: `${dir}/${prefix}-Bold.ttf`,
  italic: `${dir}/${prefix}-Italic.ttf`,
  boldItalic: `${dir}/${prefix}-BoldItalic.ttf`,
});

export const BUNDLED_FONTS: FontFamilyDef[] = [
  { id: "spectral", label: "Spectral", category: "serif", files: four("spectral", "Spectral") },
  { id: "crimson", label: "Crimson Text", category: "serif", files: four("crimson", "CrimsonText") },
  { id: "ptserif", label: "PT Serif", category: "serif", files: four("ptserif", "PT_Serif-Web") },
  { id: "plexserif", label: "IBM Plex Serif", category: "serif", files: four("plexserif", "IBMPlexSerif") },
  { id: "gentium", label: "Gentium Book Plus", category: "serif", files: four("gentium", "GentiumBookPlus") },
  { id: "ptsans", label: "PT Sans", category: "sans", files: four("ptsans", "PT_Sans-Web") },
  { id: "atkinson", label: "Atkinson Hyperlegible", category: "sans", files: four("atkinson", "AtkinsonHyperlegible") },
  { id: "plexmono", label: "IBM Plex Mono", category: "mono", files: four("plexmono", "IBMPlexMono") },
  { id: "courierprime", label: "Courier Prime", category: "mono", files: four("courierprime", "CourierPrime") },
  { id: "spacemono", label: "Space Mono", category: "mono", files: four("spacemono", "SpaceMono") },
  { id: "archivoblack", label: "Archivo Black", category: "display", files: { regular: "archivoblack/ArchivoBlack-Regular.ttf" } },
  { id: "abrilfatface", label: "Abril Fatface", category: "display", files: { regular: "abrilfatface/AbrilFatface-Regular.ttf" } },
  { id: "specialelite", label: "Special Elite", category: "display", files: { regular: "specialelite/SpecialElite-Regular.ttf" } },
];

export function bundledFont(id: string): FontFamilyDef | undefined {
  return BUNDLED_FONTS.find((f) => f.id === id);
}
