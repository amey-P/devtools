-- Own tabpage: code window (left) + markdown panel (right). Never touches the user's windows.
local M = {}
local api = vim.api

local function core() return require('nvimctl') end
local function tour() return require('nvimctl.tour') end

vim.api.nvim_set_hl(0, 'NvimctlStep', { default = true, link = 'CursorLine' })
vim.api.nvim_set_hl(0, 'NvimctlSign', { default = true, link = 'DiagnosticInfo' })

local group = api.nvim_create_augroup('nvimctl', { clear = true })

function M.open(S)
  S.prev_tab = api.nvim_get_current_tabpage()
  vim.cmd('tabnew')
  S.tab = api.nvim_get_current_tabpage()
  S.code_win = api.nvim_get_current_win()
  vim.bo[api.nvim_get_current_buf()].bufhidden = 'wipe'

  local panel = api.nvim_create_buf(false, true)
  vim.bo[panel].buftype = 'nofile'
  vim.bo[panel].bufhidden = 'wipe'
  vim.bo[panel].swapfile = false
  pcall(api.nvim_buf_set_name, panel, 'walkthrough://' .. S.tour.id)
  S.panel = panel
  S.panel_win = api.nvim_open_win(panel, false, {
    split = 'right', win = S.code_win, width = math.max(50, math.floor(vim.o.columns * 0.42)),
  })
  for k, v in pairs({ wrap = true, linebreak = true, number = false, relativenumber = false,
    signcolumn = 'no', winfixwidth = true, conceallevel = 2, cursorline = false, spell = false }) do
    vim.wo[S.panel_win][k] = v
  end
  vim.bo[panel].filetype = 'markdown'

  api.nvim_clear_autocmds({ group = group })
  api.nvim_create_autocmd('TabClosed', {
    group = group,
    callback = function()
      local T = core().tour_session()
      if T and not api.nvim_tabpage_is_valid(T.tab) then
        T.tab = nil
        core().stop()
      end
    end,
  })
end

function M.close(S)
  api.nvim_clear_autocmds({ group = group })
  if S.tab and api.nvim_tabpage_is_valid(S.tab) and #api.nvim_list_tabpages() > 1 then
    local nr = api.nvim_tabpage_get_number(S.tab)
    pcall(vim.cmd, 'tabclose ' .. nr)
  elseif S.panel and api.nvim_buf_is_valid(S.panel) then
    pcall(api.nvim_buf_delete, S.panel, { force = true })
  end
  if S.prev_tab and api.nvim_tabpage_is_valid(S.prev_tab) then api.nvim_set_current_tabpage(S.prev_tab) end
end

local function markview(buf)
  local ok, actions = pcall(require, 'markview.actions')
  if not ok then return end
  pcall(actions.attach, buf)
  pcall(actions.clear, buf)
  pcall(actions.render, buf)
end

local function quote(text, prefix)
  local out = {}
  for _, l in ipairs(vim.split(text, '\n', { plain = true })) do table.insert(out, prefix .. l) end
  return out
end

function M.render(S)
  if not (S.panel and api.nvim_buf_is_valid(S.panel)) then return end
  local P = S.placed[S.i]
  local L = {}
  local function add(...) for _, l in ipairs({ ... }) do table.insert(L, l) end end
  add('# ' .. S.tour.title, '')
  local loc = core().loc(P, S.tour.root)
  add(('**%d/%d · %s**'):format(S.i, #S.placed, P.step.title))
  if loc then add('`' .. loc .. '`') end
  if tour().maybe_stale(P) then
    local why = P.stale and 'anchor not found' or P.ref_drift and 'tour ref ≠ HEAD' or 'buffer modified'
    add('', '> [!WARNING]', '> May be stale: ' .. why)
  end
  if (P.matches or 0) > 1 then add('', '> [!NOTE]', ('> Pattern matched %d places; showing the first.'):format(P.matches)) end
  add('')
  vim.list_extend(L, vim.split(P.step.body, '\n', { plain = true }))
  if #P.thread > 0 then
    add('', '---', '')
    for _, m in ipairs(P.thread) do
      if m.who == 'you' then
        vim.list_extend(L, quote(m.text, '> **you:** '))
      else
        add('**agent:**')
        vim.list_extend(L, vim.split(m.text, '\n', { plain = true }))
      end
      add('')
    end
  end
  add('', '---', '`]w` next · `[w` prev · `gw` steps · `<leader>wa` ask · `<leader>wd` done · `q` close')
  vim.bo[S.panel].modifiable = true
  api.nvim_buf_set_lines(S.panel, 0, -1, false, L)
  vim.bo[S.panel].modifiable = false
  vim.bo[S.panel].modified = false
  markview(S.panel)
end

function M.panel_bottom(S)
  if S.panel_win and api.nvim_win_is_valid(S.panel_win) then
    api.nvim_win_set_cursor(S.panel_win, { api.nvim_buf_line_count(S.panel), 0 })
  end
end

local function highlight(S, P)
  for _, Q in ipairs(S.placed) do
    if Q.buf and api.nvim_buf_is_valid(Q.buf) then api.nvim_buf_clear_namespace(Q.buf, core().ns_hl, 0, -1) end
  end
  local r = tour().range(P)
  if not r then return end
  local last = api.nvim_buf_get_lines(P.buf, r[2] - 1, r[2], false)[1] or ''
  api.nvim_buf_set_extmark(P.buf, core().ns_hl, r[1] - 1, 0, {
    end_row = r[2] - 1, end_col = #last, hl_group = 'NvimctlStep', hl_eol = true, priority = 50,
  })
  for row = r[1] - 1, r[2] - 1 do
    api.nvim_buf_set_extmark(P.buf, core().ns_hl, row, 0, { sign_text = '▍', sign_hl_group = 'NvimctlSign' })
  end
  return r
end

function M.show(S, i)
  S.i = i
  local P = S.placed[i]
  if not (S.code_win and api.nvim_win_is_valid(S.code_win)) then error('walkthrough window was closed') end
  if P.buf and api.nvim_buf_is_valid(P.buf) then
    api.nvim_win_set_buf(S.code_win, P.buf)
    require('nvimctl.keys').attach_buf(P.buf)
    local r = highlight(S, P)
    if r then
      api.nvim_win_set_cursor(S.code_win, { r[1], 0 })
      api.nvim_win_call(S.code_win, function()
        local h = api.nvim_win_get_height(0)
        vim.cmd(r[2] - r[1] + 1 < h - 4 and 'normal! zz' or 'normal! zt')
        if r[2] - r[1] + 1 < h - 4 then
          -- center the whole range, not just its first line
          local mid = math.floor((r[1] + r[2]) / 2)
          vim.fn.winrestview({ topline = math.max(1, mid - math.floor(h / 2)) })
        end
      end)
    end
  end
  M.render(S)
  if S.panel_win and api.nvim_win_is_valid(S.panel_win) then api.nvim_win_set_cursor(S.panel_win, { 1, 0 }) end
end

return M
