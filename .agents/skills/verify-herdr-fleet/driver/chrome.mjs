import { find, nodeOf, textOf } from "./element.mjs";

export function viewIs(run, view, state) {
  const mode = run.byId("fleet-mode");
  return Boolean(mode) && (textOf(mode).split(" ")[0] === view || (textOf(mode) === "z"
    && nodeOf(mode).tooltip.includes(view === "Space" ? "one space" : "the overview")))
    && textOf(run.byId("fleet-footer")).trim().endsWith(state);
}

export function toggleIs(run, name, checked) {
  const button = run.byId(`fleet-${name}`);
  const action = checked ? "Hide" : "Show";
  const icon = checked ? "/check.svg" : "/box.svg";
  return Boolean(button) && nodeOf(button).tooltip.startsWith(`${action} ${name}`)
    && Boolean(nodeOf(button).styles.bg) === checked
    && Boolean(find(button, (_e, n) => n.calls.some(([k, v]) => k === "src" && v.endsWith(icon))));
}
