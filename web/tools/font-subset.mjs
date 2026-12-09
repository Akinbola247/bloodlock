// Builds a three.js typeface JSON (FontLoader format) holding only the glyphs the 3D logo needs,
// from the Anton webfont (SIL OFL 1.1). Run: node tools/font-subset.mjs
import fs from "node:fs";
import opentype from "opentype.js";
const src = "node_modules/@fontsource/anton/files/anton-latin-400-normal.woff";
const buf = fs.readFileSync(src);
const font = opentype.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-.!?·247";
const glyphs = {};
const r = (n) => Math.round(n);
for (const ch of new Set(chars)) {
  const g = font.charToGlyph(ch);
  const p = g.getPath(0, 0, font.unitsPerEm);
  let o = "";
  for (const c of p.commands) {
    // opentype y is down in getPath; typeface y is up
    if (c.type === "M") o += `m ${r(c.x)} ${r(-c.y)} `;
    else if (c.type === "L") o += `l ${r(c.x)} ${r(-c.y)} `;
    else if (c.type === "Q") o += `q ${r(c.x)} ${r(-c.y)} ${r(c.x1)} ${r(-c.y1)} `;
    else if (c.type === "C") o += `b ${r(c.x)} ${r(-c.y)} ${r(c.x1)} ${r(-c.y1)} ${r(c.x2)} ${r(-c.y2)} `;
    else if (c.type === "Z") o += "z ";
  }
  const bb = g.getBoundingBox();
  glyphs[ch] = { ha: r(g.advanceWidth), x_min: r(bb.x1), x_max: r(bb.x2), o: o.trim() };
}
const out = {
  glyphs,
  familyName: "Anton",
  ascender: font.ascender,
  descender: font.descender,
  underlinePosition: font.tables.post.underlinePosition,
  underlineThickness: font.tables.post.underlineThickness,
  boundingBox: { xMin: font.tables.head.xMin, yMin: font.tables.head.yMin, xMax: font.tables.head.xMax, yMax: font.tables.head.yMax },
  resolution: font.unitsPerEm,
  original_font_information: { license: "SIL Open Font License 1.1", copyright: "Anton by Vernon Adams" },
  cssFontWeight: "normal",
  cssFontStyle: "normal",
};
fs.writeFileSync("src/game/menu/anton.typeface.json", JSON.stringify(out));
console.log("glyphs", Object.keys(glyphs).length, "bytes", JSON.stringify(out).length);
