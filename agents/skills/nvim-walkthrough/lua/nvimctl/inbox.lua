-- nvim → agent: one-line Msg delivered with `hc send`, echoed into the panel thread.
-- wire: [nvim <kind> tour=<id> step=<i>/<n> <path>:<L1>-<L2>] <text>
local M = {}
local api = vim.api

local function core() return require('nvimctl') end

---@param msg {kind:string, text:string, loc?:string}
function M.send(msg)
  local agent = vim.g.nvimctl_agent
  local T = core().tour_session()
  local head = { 'nvim', msg.kind }
  if T then
    table.insert(head, 'tour=' .. T.tour.id)
    table.insert(head, ('step=%d/%d'):format(T.i, #T.placed))
  end
  if msg.loc then table.insert(head, msg.loc) end
  local line = '[' .. table.concat(head, ' ') .. '] ' .. msg.text:gsub('%s*\n%s*', ' ')
  if not agent then
    vim.notify('walkthrough: no agent address (vim.g.nvimctl_agent unset)', vim.log.levels.ERROR)
    return
  end
  vim.system({ 'hc', 'send', agent, line }, { text = true }, function(r)
    vim.schedule(function()
      if r.code ~= 0 then
        vim.notify('walkthrough: hc send failed: ' .. (r.stderr or r.stdout or ''), vim.log.levels.ERROR)
      end
    end)
  end)
  vim.notify('walkthrough → ' .. agent .. ': ' .. msg.text, vim.log.levels.INFO)
end

local function rel(buf)
  local T = core().tour_session()
  return core().rel(api.nvim_buf_get_name(buf), T and T.tour.root or vim.fn.getcwd())
end

-- location the user is pointing at: selection > cursor inside a code buffer > current step range
local function here(visual)
  local T = core().tour_session()
  local buf = api.nvim_get_current_buf()
  if T and buf == T.panel then
    return T and core().loc(T.placed[T.i], T.tour.root)
  end
  if visual then
    local a, b = vim.fn.line('v'), vim.fn.line('.')
    if a > b then a, b = b, a end
    return ('%s:%d-%d'):format(rel(buf), a, b)
  end
  if T then
    local P = T.placed[T.i]
    local r = require('nvimctl.tour').range(P)
    local line = api.nvim_win_get_cursor(0)[1]
    if r and P.buf == buf and line >= r[1] and line <= r[2] then return core().loc(P, T.tour.root) end
  end
  return ('%s:%d'):format(rel(buf), api.nvim_win_get_cursor(0)[1])
end

local function echo(text)
  local T = core().tour_session()
  if not T then return end
  table.insert(T.placed[T.i].thread, { who = 'you', text = text })
  require('nvimctl.view').render(T)
  require('nvimctl.view').panel_bottom(T)
end

function M.ask(visual)
  local loc = here(visual)
  if visual then api.nvim_feedkeys(api.nvim_replace_termcodes('<Esc>', true, false, true), 'nx', false) end
  vim.ui.input({ prompt = 'Ask agent (' .. (loc or '?') .. '): ' }, function(text)
    if not text or vim.trim(text) == '' then return end
    echo(text .. (loc and ('  `' .. loc .. '`') or ''))
    M.send({ kind = 'q', loc = loc, text = text })
  end)
end

function M.done()
  local T = core().tour_session()
  local loc = T and core().loc(T.placed[T.i], T.tour.root)
  echo('✓ understood')
  M.send({ kind = 'done', loc = loc, text = 'step understood' })
end

return M
