-- The Neovim under test: nvim_review.lua from your Neovim config, plus your installed diffview.
local lazy = vim.env.NVIM_LAZY or vim.fn.stdpath('data') .. '/lazy'
for _, dir in ipairs({ vim.env.NVIM_CONFIG, lazy .. '/diffview.nvim', lazy .. '/nvim-web-devicons' }) do vim.opt.rtp:append(dir) end
vim.o.columns, vim.o.lines, vim.o.swapfile, vim.o.shada, vim.g.mapleader = 170, 55, false, '', ' '
require('diffview').setup({})
require('nvim_review').setup()
vim.ui.select = function(items, opts, done) -- picks PICK, and logs what was offered
  _G.offered = vim.tbl_map(opts.format_item, items)
  done(items[_G.PICK or 1])
end
function _G.screen()
  vim.cmd('redraw!')
  local rows = {}
  for r = 1, vim.o.lines do
    local cells = {}
    for c = 1, vim.o.columns do cells[c] = vim.fn.screenstring(r, c) end
    rows[r] = (table.concat(cells):gsub('%s+$', ''))
  end
  return table.concat(rows, '\n')
end
-- the module's note table, without `list`, which hands queued notes over
function _G.NOTES()
  for i = 1, 20 do
    local name, value = debug.getupvalue(require('nvim_review').pick, i)
    if name == 'notes' then return value end
  end
end
