-- .tour (CodeTour subset) → Tour, and Step → Placed (anchor resolved to an extmark).
local M = {}
local api = vim.api

local function ns() return require('nvimctl').ns end

local function resolve_file(file, root, tour_dir)
  if file:sub(1, 1) == '/' then return file end
  for _, base in ipairs({ root, vim.fs.dirname(tour_dir), tour_dir }) do
    local p = vim.fs.normalize(base .. '/' .. file)
    if vim.uv.fs_stat(p) then return p end
  end
  return vim.fs.normalize(root .. '/' .. file)
end

---@return Tour
function M.load(path, root)
  local fd = assert(io.open(path, 'r'), 'cannot read ' .. path)
  local raw = vim.json.decode(fd:read('a'))
  fd:close()
  local dir = vim.fs.dirname(path)
  local steps = {}
  for k, s in ipairs(raw.steps or {}) do
    local step = { id = s.id or tostring(k), title = s.title or ('Step ' .. k), body = s.description or '' }
    if s.file then
      local file = resolve_file(s.file, root, dir)
      if s.selection then
        step.anchor = { kind = 'range', file = file, start = s.selection.start.line, ['end'] = s.selection['end'].line }
      elseif s.line then
        step.anchor = { kind = 'range', file = file, start = s.line, ['end'] = s.line + (s.span or 1) - 1 }
      elseif s.pattern then
        step.anchor = { kind = 'pattern', file = file, pattern = s.pattern, span = s.span }
      else
        step.anchor = { kind = 'range', file = file, start = 1, ['end'] = 1 }
      end
    end
    steps[k] = step
  end
  return {
    id = raw.id or vim.fn.fnamemodify(path, ':t:r'),
    title = raw.title or vim.fn.fnamemodify(path, ':t:r'),
    ref = raw.ref,
    root = root,
    steps = steps,
  }
end

local function find_pattern(buf, pattern)
  local lines = api.nvim_buf_get_lines(buf, 0, -1, false)
  local ok, re = pcall(vim.regex, '\\v' .. pattern)
  local first, n = nil, 0
  for i, l in ipairs(lines) do
    local hit = l:find(pattern, 1, true) or (ok and re:match_str(l))
    if hit then
      n = n + 1
      first = first or i
    end
  end
  return first, n
end

local head_cache = {}
local function head(root)
  if head_cache[root] == nil then
    local r = vim.system({ 'git', '-C', root, 'rev-parse', 'HEAD' }, { text = true }):wait()
    head_cache[root] = r.code == 0 and vim.trim(r.stdout) or false
  end
  return head_cache[root]
end

---@param step Step
---@param T Tour
---@return Placed
function M.place(step, T)
  local P = { step = step, stale = false, thread = {} }
  local a = step.anchor
  if not a then return P end
  if not vim.uv.fs_stat(a.file) then
    P.stale = true
    return P
  end
  local buf = vim.fn.bufadd(a.file)
  -- A leftover swap file would raise E325 and block the RPC call; a
  -- tour only reads, so load without one.
  local ok, err = pcall(vim.cmd, ('noswapfile call bufload(%d)'):format(buf))
  if not ok then error(err) end
  P.buf = buf
  local n = api.nvim_buf_line_count(buf)
  local s, e
  if a.kind == 'pattern' then
    local hit, count = find_pattern(buf, a.pattern)
    P.matches = count
    if not hit then
      P.stale = true
      s, e = 1, 1
    else
      s, e = hit, hit + (a.span or 1) - 1
    end
  else
    s, e = a.start, a['end']
  end
  if s > n or e > n then P.stale = true end
  s = math.max(1, math.min(s, n))
  e = math.max(s, math.min(e, n))
  local last = api.nvim_buf_get_lines(buf, e - 1, e, false)[1] or ''
  P.mark = api.nvim_buf_set_extmark(buf, ns(), s - 1, 0, { end_row = e - 1, end_col = #last })
  if T.ref and head(T.root) and not vim.startswith(head(T.root), T.ref) then P.ref_drift = true end
  return P
end

--- current 1-based inclusive line range of a placed step, following edits
function M.range(P)
  if not (P.buf and P.mark and api.nvim_buf_is_valid(P.buf)) then return nil end
  local m = api.nvim_buf_get_extmark_by_id(P.buf, ns(), P.mark, { details = true })
  if not m[1] then return nil end
  return { m[1] + 1, (m[3].end_row or m[1]) + 1 }
end

function M.maybe_stale(P)
  return P.stale or P.ref_drift or (P.buf and vim.bo[P.buf].modified) or false
end

return M
