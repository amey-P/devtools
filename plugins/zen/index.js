import { AssistantMessageComponent, ToolExecutionComponent, keyText } from "@earendil-works/pi-coding-agent";
import { Container, TruncatedText } from "@earendil-works/pi-tui";

export default function zen(pi) {
  let enabled;
  function setZen(ui, on) {
    enabled = on;
    ui.setWidget("zen", on ? tui => mount(tui, ui) : undefined);
  }

  pi.on("session_start", (_, ctx) => {
    if (ctx.mode === "tui") setZen(ctx.ui, true);
  });
  pi.registerShortcut("ctrl+alt+z", {
    description: "Toggle Zen and standard Pi chat",
    handler({ ui }) {
      setZen(ui, !enabled);
      if (enabled && ui.getToolsExpanded()) ui.setToolsExpanded(false);
    },
  });
}

// Pi 1.12 mounts [header, resources, chat] in both terminal modes. Replace only
// the display slot: Pi keeps updating the original chat, even while folded.
function mount(tui, ui) {
  const widget = { render: () => [], invalidate() {} };
  const document = tui.children?.[0];
  const chat = document?.children?.[2];
  if (document?.constructor !== Container || document.children.length !== 3 ||
      chat?.constructor !== Container || typeof ui.getToolsExpanded !== "function") return widget;

  const folded = new Container();
  let replies = new WeakMap();
  let active = chat;
  const view = {
    render(width) {
      active = ui.getToolsExpanded() ? chat : folded;
      if (active === folded) folded.children = collapse(chat.children, ui.theme, replies);
      return active.render(width);
    },
    handleMouse: event => active.handleMouse(event),
    invalidate() {
      replies = new WeakMap();
      chat.invalidate();
    },
  };
  document.children[2] = view;
  widget.dispose = () => {
    if (document.children[2] === view) document.children[2] = chat;
  };
  return widget;
}

function collapse(rows, theme, replies) {
  const visible = [];
  let work = false, calls = 0, failed = 0, interrupted = false;
  const flush = () => {
    if (!work) return;
    const label = calls ? `${calls} tool call${calls === 1 ? "" : "s"}` : "Thinking";
    const errors = failed ? theme.fg("error", ` · ${failed} failed`) : "";
    const hint = theme.fg("dim", `  ${keyText("app.tools.expand")}`);
    visible.push(new TruncatedText(theme.fg("muted", ` ▸ ${label}`) + errors + hint));
    work = false;
    calls = failed = 0;
  };

  for (let row of rows) {
    if (row instanceof ToolExecutionComponent && !interrupted) {
      if (!("result" in row)) return rows;
      work = true;
      calls++;
      if (row.result?.isError) failed++;
      continue;
    }
    if (row instanceof AssistantMessageComponent) {
      const message = row.lastMessage;
      if (!Array.isArray(message?.content)) return rows;
      // Pi can display an abort or request error on the tool itself.
      interrupted = ["error", "aborted", "length"].includes(message.stopReason);
      if (!interrupted && message.content.some(c => c.type === "toolCall")) {
        work = true;
        continue;
      }
      if (!interrupted && message.content.some(c => c.type === "thinking" && c.thinking?.trim())) {
        work = true;
        if (!message.content.some(c => c.type === "text" && c.text.trim())) continue;
        row = answerOnly(row, replies);
      }
    }
    flush();
    visible.push(row);
  }
  flush();
  return visible;
}

// Hide thinking inside a mixed reply without changing the original's Ctrl+T state.
function answerOnly(row, replies) {
  let answer = replies.get(row);
  if (!answer) {
    answer = new AssistantMessageComponent(undefined, true, row.markdownTheme, "",
      row.outputPad, row.markdownTransformers, row.messageId, row.timestamp);
    replies.set(row, answer);
  }
  if (row.isStreaming || answer.isStreaming || answer.lastMessage !== row.lastMessage) {
    answer.updateContent(row.lastMessage, row.isStreaming);
  }
  return answer;
}
