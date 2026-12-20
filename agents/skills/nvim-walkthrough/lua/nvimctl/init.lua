-- nvimctl: walkthrough state owner. Every dispatch is a Session transition.
--
---@alias Anchor {kind:"range", file:string, start:integer, ["end"]:integer}
---            | {kind:"pattern", file:string, pattern:string, span?:integer}
---@class Step {id:string, title:string, body:string, anchor?:Anchor}
---@class Tour {id:string, title:string, ref?:string, root:string, steps:Step[]}
---@class Placed {step:Step, buf?:integer, mark?:integer, stale:boolean, matches?:integer, thread:{who:string, text:string}[]}
---@alias Session {state:"idle"}
---            | {state:"touring", tour:Tour, placed:Placed[], i:integer, tab:integer, prev_tab:integer, code_win:integer, panel:integer, panel_win:integer}
---            | {state:"asking", prev:Session, q:{prompt:string, options:string[]}}

local M = {}

M.ns = vim.api.nvim_create_namespace('nvimctl')
M.ns_hl = vim.api.nvim_create_namespace('nvimctl_hl')
M.ns_note = vim.api.nvim_create_namespace('nvimctl_note')

-- survives `--reload`
_G.__nvimctl = _G.__nvimctl or { S = { state = 'idle' }, noted = {} }
local G = _G.__nvimctl

function M.session() return G.S end
function M.set(S) G.S = S end
function M.noted() return G.noted end

---@return Session touring session or nil
function M.tour_session()
  local S = G.S
  if S.state == 'asking' then S = S.prev end
  if S.state == 'touring' then return S end
end

local tour = function() return require('nvimctl.tour') end
local view = function() return require('nvimctl.view') end
local keys = function() return require('nvimctl.keys') end
local inbox = function() return require('nvimctl.inbox') end

local function rel(path, root)
  if root and path:sub(1, #root + 1) == root .. '/' then return path:sub(#root + 2) end
  return vim.fn.fnamemodify(path, ':~')
end
M.rel = rel

function M.loc(P, root)
  if not (P.buf and P.mark) then return nil end
  local r = tour().range(P)
  if not r then return nil end
  local name = rel(vim.api.nvim_buf_get_name(P.buf), root)
  if r[1] == r[2] then return ('%s:%d'):format(name, r[1]) end
  return ('%s:%d-%d'):format(name, r[1], r[2])
end

function M.summary()
  local S = G.S
  local out = { state = S.state }
  local T = M.tour_session()
  if T then
    out.tour = { id = T.tour.id, title = T.tour.title, step = T.i, n = #T.placed, steps = {} }
    for k, P in ipairs(T.placed) do
      out.tour.steps[k] = { id = P.step.id, title = P.step.title, loc = M.loc(P, T.tour.root) or vim.NIL,
        stale = P.stale, matches = P.matches or vim.NIL, thread = #P.thread }
    end
  end
  if S.state == 'asking' then out.asking = S.q end
  local win = vim.api.nvim_get_current_win()
  local buf = vim.api.nvim_win_get_buf(win)
  local pos = vim.api.nvim_win_get_cursor(win)
  local mode = vim.api.nvim_get_mode().mode
  out.mode = mode
  out.cursor = { file = vim.api.nvim_buf_get_name(buf), line = pos[1], col = pos[2] + 1 }
  if mode:match('^[vV\22]') then
    local a, b = vim.fn.line('v'), pos[1]
    out.selection = { file = out.cursor.file, start = math.min(a, b), ['end'] = math.max(a, b) }
  end
  out.cwd = vim.fn.getcwd(-1, -1)
  out.agent = vim.g.nvimctl_agent or vim.NIL
  out.spawned = vim.g.nvimctl_spawned or false
  return out
end

local H = {}

function H.state() end

function H.tour(args, ctx)
  local T = tour().load(args.path, ctx.root)
  M.start(T)
end

function H.explain(args, ctx)
  local a = args.anchor
  local step = {
    id = 'x' .. tostring(vim.uv.hrtime() % 1e6),
    title = args.title or (rel(a.file, ctx.root) .. ':' .. a.start .. '-' .. a['end']),
    body = args.body or '',
    anchor = { kind = 'range', file = a.file, start = a.start, ['end'] = a['end'] },
  }
  local T = M.tour_session()
  if T then
    table.insert(T.placed, tour().place(step, T.tour))
    view().show(T, #T.placed)
  else
    M.start({ id = 'explain', title = 'Explanations', root = ctx.root, steps = { step } })
  end
end

function H.go(args)
  local T = M.tour_session() or error('no tour running')
  local to, n = args.to, #T.placed
  local i
  if to == 'next' then i = math.min(T.i + 1, n)
  elseif to == 'prev' then i = math.max(T.i - 1, 1)
  elseif tonumber(to) then i = math.max(1, math.min(tonumber(to), n))
  else
    for k, P in ipairs(T.placed) do if P.step.id == to then i = k end end
    if not i then error('no step with id ' .. to) end
  end
  view().show(T, i)
end

function H.say(args, ctx)
  local T = M.tour_session()
  if not T then
    M.start({ id = 'notes', title = 'Notes', root = ctx.root, steps = { { id = 'notes', title = 'Agent', body = '' } } })
    T = M.tour_session()
  end
  table.insert(T.placed[T.i].thread, { who = 'agent', text = args.body })
  view().render(T)
  view().panel_bottom(T)
end

function H.note(args)
  local a = args.anchor
  local buf = vim.fn.bufadd(a.file)
  vim.fn.bufload(buf)
  local hl = ({ info = 'DiagnosticVirtualTextInfo', warn = 'DiagnosticVirtualTextWarn', q = 'DiagnosticVirtualTextHint' })[args.kind]
    or 'DiagnosticVirtualTextInfo'
  local icon = ({ info = '●', warn = '▲', q = '?' })[args.kind] or '●'
  local lines = {}
  for _, l in ipairs(vim.split(args.text, '\n', { plain = true })) do
    local w = 88
    while #l > w do
      local cut = l:sub(1, w):match('.*()%s') or w
      table.insert(lines, l:sub(1, cut))
      l = l:sub(cut + 1)
    end
    table.insert(lines, l)
  end
  local vl = {}
  for k, l in ipairs(lines) do vl[k] = { { (k == 1 and ('  ' .. icon .. ' ') or '    ') .. l, hl } } end
  local row = math.min(a.start, vim.api.nvim_buf_line_count(buf)) - 1
  vim.api.nvim_buf_set_extmark(buf, M.ns_note, row, 0, { virt_lines = vl, virt_lines_above = false })
  G.noted[buf] = true
end

function H.ask(args)
  local prev = G.S
  G.S = { state = 'asking', prev = prev, q = { prompt = args.prompt, options = args.options } }
  -- scheduled so the RPC request returns before any (possibly blocking) picker opens
  vim.schedule(function()
    vim.ui.select(args.options, { prompt = args.prompt }, function(choice)
      if G.S.state == 'asking' then G.S = G.S.prev end
      inbox().send({ kind = 'pick', text = (args.prompt .. ' → ' .. (choice or '<cancelled>')) })
    end)
  end)
end

function H.clear(args)
  M.stop()
  for buf in pairs(G.noted) do
    if vim.api.nvim_buf_is_valid(buf) then vim.api.nvim_buf_clear_namespace(buf, M.ns_note, 0, -1) end
  end
  G.noted = {}
  if args.quit and vim.g.nvimctl_spawned then vim.schedule(function() pcall(vim.cmd, 'qall') end) end
end

---@param T Tour
function M.start(T)
  M.stop()
  local placed = {}
  for k, step in ipairs(T.steps) do placed[k] = tour().place(step, T) end
  local S = { state = 'touring', tour = T, placed = placed, i = 1 }
  view().open(S)
  G.S = S
  keys().attach(S)
  view().show(S, 1)
end

function M.stop()
  local T = M.tour_session()
  if not T then G.S = { state = 'idle' } return end
  keys().detach()
  for _, P in ipairs(T.placed) do
    if P.buf and vim.api.nvim_buf_is_valid(P.buf) then
      vim.api.nvim_buf_clear_namespace(P.buf, M.ns, 0, -1)
      vim.api.nvim_buf_clear_namespace(P.buf, M.ns_hl, 0, -1)
    end
  end
  G.S = { state = 'idle' }
  view().close(T)
end

function M.dispatch(cmd, args, ctx)
  if ctx.agent and ctx.agent ~= vim.NIL then vim.g.nvimctl_agent = ctx.agent end
  if ctx.spawned then vim.g.nvimctl_spawned = true end
  local h = H[cmd] or error('unknown command ' .. tostring(cmd))
  h(args or {}, ctx)
  return M.summary()
end

return M
