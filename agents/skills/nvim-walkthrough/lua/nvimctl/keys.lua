-- Buffer-local keymaps on tour buffers; any buffer-local map they shadow is saved and restored.
local M = {}
local api = vim.api

local function core() return require('nvimctl') end
local function inbox() return require('nvimctl.inbox') end

local G = _G.__nvimctl
G.maps = G.maps or {} -- buf -> { {mode, lhs, saved?} }

local function go(to)
  return function()
    local T = core().tour_session()
    if not T then return end
    local ok, err = pcall(core().dispatch, 'go', { to = to }, {})
    if not ok then vim.notify(err, vim.log.levels.WARN) end
  end
end

local function pick()
  local T = core().tour_session()
  if not T then return end
  local items = {}
  for k, P in ipairs(T.placed) do items[k] = { i = k, label = ('%d. %s'):format(k, P.step.title) } end
  vim.ui.select(items, { prompt = T.tour.title, format_item = function(x) return x.label end }, function(x)
    if x then require('nvimctl.view').show(T, x.i) end
  end)
end

local function maps(panel)
  local m = {
    { 'n', ']w', go('next'), 'walkthrough: next step' },
    { 'n', '[w', go('prev'), 'walkthrough: previous step' },
    { 'n', 'gw', pick, 'walkthrough: pick step' },
    { 'n', '<leader>wa', function() inbox().ask(false) end, 'walkthrough: ask the agent' },
    { 'x', '<leader>wa', function() inbox().ask(true) end, 'walkthrough: ask the agent about selection' },
    { 'n', '<leader>wd', function() inbox().done() end, 'walkthrough: tell the agent this step is understood' },
  }
  if panel then
    table.insert(m, { 'n', 'q', function() core().dispatch('clear', {}, {}) end, 'walkthrough: close' })
  end
  return m
end

function M.attach_buf(buf, panel)
  if G.maps[buf] or not api.nvim_buf_is_valid(buf) then return end
  local list = {}
  for _, m in ipairs(maps(panel)) do
    local mode, lhs, fn, desc = m[1], m[2], m[3], m[4]
    local saved = api.nvim_buf_call(buf, function() return vim.fn.maparg(lhs, mode, false, true) end)
    if not (saved and saved.buffer == 1) then saved = nil end
    vim.keymap.set(mode, lhs, fn, { buffer = buf, desc = desc, nowait = true })
    table.insert(list, { mode, lhs, saved })
  end
  G.maps[buf] = list
end

function M.attach(S)
  M.attach_buf(S.panel, true)
  for _, P in ipairs(S.placed) do
    if P.buf then M.attach_buf(P.buf) end
  end
end

function M.detach()
  for buf, list in pairs(G.maps) do
    if api.nvim_buf_is_valid(buf) then
      for _, it in ipairs(list) do
        pcall(vim.keymap.del, it[1], it[2], { buffer = buf })
        if it[3] then api.nvim_buf_call(buf, function() vim.fn.mapset(it[1], false, it[3]) end) end
      end
    end
  end
  G.maps = {}
end

return M
