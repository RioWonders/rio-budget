// Bundles third-party libraries into ../vendor as browser ES modules.
// The app itself has no build step; only these vendored files are generated.
// Run: cd nutrition/tools && npm ci && npm run build
import { build } from "esbuild";
import { copyFileSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const vendor = join(here, "..", "vendor");
const tmp = join(here, ".entries");

mkdirSync(vendor, { recursive: true });
mkdirSync(tmp, { recursive: true });

// Claude SDK + zod + the beta zod output-format helper, as one module.
writeFileSync(
  join(tmp, "anthropic-entry.mjs"),
  `export { default as Anthropic } from "@anthropic-ai/sdk";
export { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
export * as z from "zod/v4";
`,
);

// Barcode Detection API ponyfill (ZXing compiled to WebAssembly).
// The .wasm file is served from ../vendor instead of a CDN.
writeFileSync(
  join(tmp, "barcode-entry.mjs"),
  `import { BarcodeDetector, prepareZXingModule } from "barcode-detector/ponyfill";
prepareZXingModule({
  overrides: {
    locateFile: (path, prefix) =>
      path.endsWith(".wasm") ? new URL("./zxing_reader.wasm", import.meta.url).href : prefix + path,
  },
});
export { BarcodeDetector };
`,
);

const common = {
  bundle: true,
  format: "esm",
  platform: "browser",
  target: ["es2020", "safari15"],
  minify: true,
  legalComments: "eof",
  absWorkingDir: here,
};

await build({ ...common, entryPoints: [join(tmp, "anthropic-entry.mjs")], outfile: join(vendor, "anthropic.js") });
await build({ ...common, entryPoints: [join(tmp, "barcode-entry.mjs")], outfile: join(vendor, "barcode.js") });

const wasm = join(here, "node_modules", "zxing-wasm", "dist", "reader", "zxing_reader.wasm");
copyFileSync(wasm, join(vendor, "zxing_reader.wasm"));

rmSync(tmp, { recursive: true, force: true });
console.log("vendor bundles written to", vendor);
