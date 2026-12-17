// Module hook: maps the three host modules Fleet imports to the harness shims.
// Usage: node --import ./.agents/skills/verify-herdr-fleet/driver/loader.mjs <script> ...
import { registerHooks } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const MAP = {
  "gpui-kit": join(HERE, "fakes", "gpui-kit.mjs"),
  "gpui-base": join(HERE, "fakes", "gpui-base.mjs"),
  herdr: join(HERE, "fakes", "herdr.mjs"),
};

process.env.FLEET_HARNESS_LOADER = "1";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (Object.prototype.hasOwnProperty.call(MAP, specifier)) {
      return { url: pathToFileURL(MAP[specifier]).href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
