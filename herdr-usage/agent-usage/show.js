// Whether the usage widget is shown, from the layout's options (herdr.layoutOptions()).
// Only a literal false hides it: other layouts have no show_usage option, and missing options count as shown.

/** @param {Record<string, unknown> | null | undefined} options @returns {boolean} */
export function usageShown(options) {
  return options?.show_usage !== false;
}
