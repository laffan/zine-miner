/**
 * @pdf-lib/fontkit's typings declare named exports, but its ES build only has
 * a default export (the object pdf-lib's registerFontkit wants). This bridges
 * the two so both the layout and the PDF writer get the real module.
 */
import fontkitDefault from "@pdf-lib/fontkit";
import type * as FontkitModule from "@pdf-lib/fontkit";

export const fontkit = fontkitDefault as unknown as typeof FontkitModule;
export type { Font } from "@pdf-lib/fontkit";
