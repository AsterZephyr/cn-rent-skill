import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { pathToFileURL } from "node:url";
import { findExtensionDir } from "../src/bridge-server.js";
import { ALLOWED_EXTRACTORS } from "../src/webbridge.js";

describe("MV3 extension manifest and extractors contract", () => {
  it("enforces least-privilege permissions, strict localhost CSP, and valid PNG icons", () => {
    const extDir = findExtensionDir();
    const manifest = JSON.parse(readFileSync(join(extDir, "manifest.json"), "utf-8")) as {
      manifest_version: number;
      version: string;
      permissions: string[];
      host_permissions: string[];
      content_security_policy: { extension_pages: string };
      icons: Record<string, string>;
    };
    const pkg = JSON.parse(readFileSync(join(extDir, "..", "package.json"), "utf-8")) as {
      version: string;
    };

    assert.equal(manifest.manifest_version, 3);
    assert.equal(manifest.version, pkg.version);

    const forbiddenPerms = ["debugger", "webRequest", "cookies", "history", "bookmarks", "downloads"];
    for (const p of forbiddenPerms) {
      assert.ok(!manifest.permissions.includes(p), `forbidden permission present: ${p}`);
    }

    assert.deepEqual(
      [...manifest.host_permissions].sort(),
      [
        "https://*.ziroom.com/*",
        "https://www.douban.com/*",
        "https://www.wellcee.com/*",
      ],
    );

    const csp = manifest.content_security_policy.extension_pages;
    assert.ok(csp.includes("connect-src ws://127.0.0.1:* http://127.0.0.1:*"));
    assert.ok(!/unsafe-eval|unsafe-inline|kimi\.|volces\./i.test(csp));

    for (const rel of Object.values(manifest.icons)) {
      const full = join(extDir, rel);
      assert.ok(existsSync(full), `missing icon ${rel}`);
      const sig = readFileSync(full).subarray(0, 8);
      assert.deepEqual([...sig], [137, 80, 78, 71, 13, 10, 26, 10]);
    }
  });

  it("keeps EXTRACTOR_NAMES in sync with TypeScript ALLOWED_EXTRACTORS and contains zero eval", async () => {
    const extDir = findExtensionDir();
    const mod = (await import(pathToFileURL(join(extDir, "extractors.js")).href)) as {
      EXTRACTOR_NAMES: string[];
    };
    assert.deepEqual([...mod.EXTRACTOR_NAMES].sort(), [...ALLOWED_EXTRACTORS].sort());

    for (const file of ["background.js", "extractors.js", "popup.js"]) {
      const code = readFileSync(join(extDir, file), "utf-8");
      assert.ok(!/\beval\s*\(/.test(code), `${file} must not call eval()`);
      assert.ok(!/\bnew\s+Function\s*\(/.test(code), `${file} must not call new Function()`);
      assert.ok(!/chrome\.debugger/.test(code), `${file} must not access chrome.debugger`);
    }
  });
});
