// Kevin 22-12: de ID van een nieuwe kaart maakt de editor zelf bij ✓ Maken (1 klik, nooit dubbel, niet in beeld).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

test("nieuwe kaart: ID niet in beeld, ✓ Maken maakt hem zelf (uniek) en werkt in 1 klik", () => {
  const src = fs.readFileSync(new URL("../apps/web/public/editor/werkbank-docs.js", import.meta.url), "utf8");
  assert.match(src, /if \(isNew && key === spec\.idField\) continue;/, "het ID-vak staat niet in een nieuwe kaart");
  assert.match(src, /if \(spec\.idField && !freeDocId\(kind, body\[spec\.idField\]\)\) body\[spec\.idField\] = freshDocId\(kind, body\);/);
  assert.match(src, /bench\.docs\(kind, true\)\.some\(\(doc\) => doc\.docKey === kind \+ ":" \+ id\)/, "ook gearchiveerde kaarten tellen als bezet");
  assert.match(src, /create\.addEventListener\("pointerdown"/, "Maken reageert al bij indrukken (het open vak telt mee)");
  assert.match(src, /active\.blur\(\)/);
  // Zelfde regel als de server (kinds.js ID_PATTERN).
  const kinds = fs.readFileSync(new URL("../src/shared/authoring/kinds.js", import.meta.url), "utf8");
  const server = /const ID_PATTERN = (\/.*\/);/.exec(kinds)[1];
  assert.ok(src.includes("const DOC_ID_PATTERN = " + server + ";"), "editor en server gebruiken dezelfde ID-regel");
});
