// Downloads the bundled typefaces (all SIL OFL or Apache 2.0) from the
// google/fonts repository into public/fonts. The files are committed, so this
// only needs running when the font list in src/booklet/fontList.ts changes.
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "..", "public", "fonts");
const BASE = "https://raw.githubusercontent.com/google/fonts/main";

// [folder in public/fonts, path in google/fonts, files..., license file]
const FAMILIES = [
  ["spectral", "ofl/spectral", ["Spectral-Regular.ttf", "Spectral-Bold.ttf", "Spectral-Italic.ttf", "Spectral-BoldItalic.ttf"], "OFL.txt"],
  ["crimson", "ofl/crimsontext", ["CrimsonText-Regular.ttf", "CrimsonText-Bold.ttf", "CrimsonText-Italic.ttf", "CrimsonText-BoldItalic.ttf"], "OFL.txt"],
  ["ptserif", "ofl/ptserif", ["PT_Serif-Web-Regular.ttf", "PT_Serif-Web-Bold.ttf", "PT_Serif-Web-Italic.ttf", "PT_Serif-Web-BoldItalic.ttf"], "OFL.txt"],
  ["plexserif", "ofl/ibmplexserif", ["IBMPlexSerif-Regular.ttf", "IBMPlexSerif-Bold.ttf", "IBMPlexSerif-Italic.ttf", "IBMPlexSerif-BoldItalic.ttf"], "OFL.txt"],
  ["gentium", "ofl/gentiumbookplus", ["GentiumBookPlus-Regular.ttf", "GentiumBookPlus-Bold.ttf", "GentiumBookPlus-Italic.ttf", "GentiumBookPlus-BoldItalic.ttf"], "OFL.txt"],
  ["ptsans", "ofl/ptsans", ["PT_Sans-Web-Regular.ttf", "PT_Sans-Web-Bold.ttf", "PT_Sans-Web-Italic.ttf", "PT_Sans-Web-BoldItalic.ttf"], "OFL.txt"],
  ["atkinson", "ofl/atkinsonhyperlegible", ["AtkinsonHyperlegible-Regular.ttf", "AtkinsonHyperlegible-Bold.ttf", "AtkinsonHyperlegible-Italic.ttf", "AtkinsonHyperlegible-BoldItalic.ttf"], "OFL.txt"],
  ["plexmono", "ofl/ibmplexmono", ["IBMPlexMono-Regular.ttf", "IBMPlexMono-Bold.ttf", "IBMPlexMono-Italic.ttf", "IBMPlexMono-BoldItalic.ttf"], "OFL.txt"],
  ["courierprime", "ofl/courierprime", ["CourierPrime-Regular.ttf", "CourierPrime-Bold.ttf", "CourierPrime-Italic.ttf", "CourierPrime-BoldItalic.ttf"], "OFL.txt"],
  ["spacemono", "ofl/spacemono", ["SpaceMono-Regular.ttf", "SpaceMono-Bold.ttf", "SpaceMono-Italic.ttf", "SpaceMono-BoldItalic.ttf"], "OFL.txt"],
  ["archivoblack", "ofl/archivoblack", ["ArchivoBlack-Regular.ttf"], "OFL.txt"],
  ["abrilfatface", "ofl/abrilfatface", ["AbrilFatface-Regular.ttf"], "OFL.txt"],
  ["specialelite", "apache/specialelite", ["SpecialElite-Regular.ttf"], "LICENSE.txt"],
];

for (const [folder, path, files, license] of FAMILIES) {
  await mkdir(join(out, folder), { recursive: true });
  for (const file of [...files, license]) {
    const res = await fetch(`${BASE}/${path}/${file}`);
    if (!res.ok) throw new Error(`${path}/${file}: HTTP ${res.status}`);
    await writeFile(join(out, folder, file), Buffer.from(await res.arrayBuffer()));
    console.log(`fonts/${folder}/${file}`);
  }
}
