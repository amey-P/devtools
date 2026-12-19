// Scenario registry for the Fleet headless driver.
import { overview } from "./overview.mjs";
import { dossier } from "./dossier.mjs";
import { spaceScope } from "./spaceScope.mjs";
import { messages } from "./messages.mjs";
import { filterAndNavigation } from "./filterAndNavigation.mjs";
import { liveUpdates } from "./liveUpdates.mjs";
import { navigation, preference } from "./navigation.mjs";
import { accuracy, authorship, unknown } from "./accuracy.mjs";
import { search, helpKeys } from "./search.mjs";
import { narrow, recovery, badges } from "./narrow.mjs";
import { inspector } from "./inspector.mjs";
import { freshness, steady, start } from "./freshness.mjs";

/** @type {Record<string, (run: import("../driver.mjs").Run) => Promise<void>>} */
export const SCENARIOS = {
  overview, dossier, spaceScope, messages, filterAndNavigation, liveUpdates,
  navigation, preference, accuracy, authorship, unknown, search, helpKeys,
  narrow, recovery, badges, inspector, freshness, steady, start,
};
