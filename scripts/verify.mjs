import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";

const cwd = mkdtempSync(join(tmpdir(), "vol-pack-"));
const name = "multi-exchange-vol-smile-cli";
const run = (bin, args, dir = cwd) =>
  execFileSync(bin, args, { cwd: dir, encoding: "utf8" });
try {
  const packed = JSON.parse(
    run(
      "npm",
      ["pack", "--json", "--ignore-scripts", "--pack-destination", cwd],
      process.cwd(),
    ),
  )[0];
  const files = run("tar", ["-tzf", packed.filename]).trim().split("\n");
  for (const file of files) {
    assert.match(
      file,
      /^package\/(?:LICENSE|README\.md|package\.json|dist\/[\w-]+\.(?:js|d\.ts))$/,
    );
    const body = run("tar", ["-xOzf", packed.filename, file]);
    assert.doesNotMatch(
      body,
      /\/(?:home|workspace|Users|tmp)\/|[A-Z]:\\Users\\|-----BEGIN [^-]*PRIVATE KEY|(?:api[_-]?(?:secret|key|passphrase)|private[_-]?key|password|token)\s*[:=]\s*["'][^"'\n]{6,}|\b(?:ghp_|npm_)[a-zA-Z0-9]{20,}/i,
    );
  }
  writeFileSync(join(cwd, "package.json"), '{"private":true}');
  run("npm", [
    "install",
    "--no-audit",
    "--no-fund",
    "--ignore-scripts",
    "./" + packed.filename,
  ]);
  const help = run(join(cwd, "node_modules", ".bin", name), ["--help"]);
  assert.match(help, /dry-run/);
  run(process.execPath, [
    "--input-type=module",
    "-e",
    `import {scan,plan,venues,regime} from '${name}'; if(venues.length!==10||!scan||!plan||regime(1)!=='extreme')process.exit(1)`,
  ]);
  console.log(
    `Verified ${packed.filename} (${files.length} files), installation, CLI and ESM import`,
  );
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
