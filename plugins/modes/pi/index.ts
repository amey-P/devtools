import { CONFIG_DIR_NAME, getAgentDir, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createModesExtension } from "./extension.mjs";

export default function modesExtension(pi: ExtensionAPI) {
  createModesExtension(pi, { agentDir: getAgentDir(), configDirName: CONFIG_DIR_NAME });
}
