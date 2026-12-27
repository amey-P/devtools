#!/bin/bash
# Headless tests against a real Neovim and your installed diffview.
#   run.sh           every group, in parallel
#   run.sh GROUP     one of: keys draw send fail
# NVIM_CONFIG is the Neovim config to test, by default the live one. To test a change before applying it:
#   NVIM_CONFIG=~/dotfiles/home/dot_config/nvim run.sh
export NVIM_CONFIG=${NVIM_CONFIG:-${XDG_CONFIG_HOME:-$HOME/.config}/nvim}
[ -f "$NVIM_CONFIG/lua/nvim_review.lua" ] || { echo "no lua/nvim_review.lua in $NVIM_CONFIG"; exit 1; }
export HERE; HERE=$(cd "$(dirname "$0")" && pwd -P)
SKILL=$(dirname "$HERE")
if [ -z "$1" ]; then
  out=$(mktemp -d); for g in keys draw send fail; do "$0" $g > "$out/$g" 2>&1 & done; wait
  cat "$out"/*; echo; echo "$(cat "$out"/* | grep -c '^ok') ok, $(cat "$out"/* | grep -c '^FAIL') failed"
  [ "$(grep -l '^done$' "$out"/* | wc -l)" -eq 4 ] && ! grep -q '^FAIL' "$out"/*; exit
fi

export DIR HC_TERMINAL_ID=tFAKE; DIR=$(cd "$(mktemp -d)" && pwd -P); S=$DIR/nvim.sock; N=$SKILL/bin/nvim-review
ok() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1: got [$2] want [$3]"; fi; }
json() { python3 -I -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
lua() { nvim --server "$S" --remote-expr "luaeval('$1')"; }
keys() { nvim --server "$S" --remote-send "$1"; sleep 0.25; }
go() { "$N" goto "{\"path\":\"$1\",\"side\":\"$2\",\"line\":$3}" > /dev/null; }
cursor() { "$N" state | json "(d.get('path'),d.get('side'),d['line'])"; }
# `state` of every note without `list`, which hands queued notes over
notes() { nvim --server "$S" --remote-expr 'luaeval("vim.json.encode(NOTES())")' | json "$1"; }
thread() { notes "[(m['by'],m['body'],m.get('sent')) for n in d if n['id']==$1 for m in n['thread']]"; }
shown() { nvim --server "$S" --remote-expr 'luaeval("vim.json.encode(vim.tbl_map(function(d) return d.message end, vim.diagnostic.get(0)))")'; }
onscreen() { lua 'screen()' | grep -c "$1"; }

sh "$HERE/mkrepo.sh" "$DIR/repo"; cd "$DIR/repo" || exit 1
PATH=$HERE/fake:$PATH nvim --clean --headless --listen "$S" -u "$HERE/init.lua" -c 'DiffviewOpen main...HEAD --imply-local' > "$DIR/log" 2>&1 & nvim=$!
trap 'kill $nvim 2>/dev/null' EXIT
for _ in $(seq 60); do "$N" state 2>/dev/null | grep -q '"path":"add.txt"' && break; sleep 0.1; done

case $1 in
keys)
  for c in 'mod.txt new 31' 'mod.txt old 20' 'del.txt old 1' 'add.txt new 1' 'ren_new.txt new 3' 'ren_new.txt old 3'; do
    set -- $c; go $1 $2 $3; ok "goto $c" "$(cursor)" "('$1', '$2', $3)"
  done
  go mod.txt new 10; keys ' rc'; keys 'first<CR>second'; keys '<C-s>'
  ok "rc adds a note" "$(thread 1)" "[('user', 'first\nsecond', False)]"
  "$N" add '[{"reply_to":1,"body":"agent reply"}]' > /dev/null
  ok "an agent reply joins the thread" "$(shown)" '["user: first\nsecond\nagent: agent reply"]'
  keys ' rc'; keys 'and this<C-s>'
  ok "rc on a note replies" "$(thread 1)" "[('user', 'first\nsecond', False), ('agent', 'agent reply', None), ('user', 'and this', False)]"
  keys ' re'; keys 'ggdGiedited<C-s>'
  ok "re edits your last message" "$(thread 1)" "[('user', 'first\nsecond', False), ('agent', 'agent reply', None), ('user', 'edited', False)]"
  keys ' rc'; keys 'dropped<Esc>q'; ok "q cancels" "$(notes "len(d[0]['thread'])")" 3
  go mod.txt old 20; keys 'Vj rc'; keys 'range<C-s>'
  ok "a selection on the old side" "$(notes "[(n['side'],n['line'],n['end_line']) for n in d if n['id']==2]")" "[('old', 20, 21)]"
  go mod.txt new 10; keys 'V rc'; keys 'separate<C-s>'
  ok "a selection always starts a new note" "$(notes "[n['id'] for n in d if n['line']==10]")" "[1, 3]"
  lua '(function() PICK = 2 end)()' > /dev/null; keys ' rd'
  ok "rd asks which of two notes" "$(notes "[n['id'] for n in d]")" "[1, 2]"
  go mod.txt new 1; keys ']r'; ok "]r next note" "$(cursor)" "('mod.txt', 'new', 10)"
  go far.txt new 5; keys ' rl'; sleep 0.3
  ok "rl jumps to a note in another file" "$(cursor)" "('mod.txt', 'old', 20)"
  ok "rl shows place and last message" "$(lua 'table.concat(offered, [[|]])')" "mod.txt:10 user: edited|mod.txt:20 user: range"
  "$N" add '{"path":"mod.txt","line":31,"body":"agent"}' > /dev/null; "$N" rm '[1,2,4]' > /dev/null
  ok "an agent cannot remove yours" "$(notes "[n['id'] for n in d]")" "[1, 2]"
  ;;
draw)
  go mod.txt new 10; keys ' rc'; keys 'yours<C-s>'; go mod.txt old 20; keys ' rc'; keys 'old side<C-s>'
  go mod.txt new 35; keys ' rc'; keys 'temporary<C-s>'
  ok "saving redraws the other side too" "$(onscreen 'user: old side')" 1; keys ' rd'
  "$N" add '[{"path":"mod.txt","line":31,"body":"agent note, long enough that it has to wrap onto a second row in a window this narrow, so padding must count both","col":0,"end_col":5}]' > /dev/null
  go mod.txt new 1; keys ' ra'; ok "ra hides agent notes only" "$(onscreen 'agent note')$(onscreen 'user: yours')" 01
  keys ' ra'; ok "ra shows them again" "$(onscreen 'agent note')" 1
  { echo top1; echo top2; cat mod.txt; } > t && cat t > mod.txt; rm t; "$N" state > /dev/null; sleep 0.3
  ok "notes follow their line after an edit on disk" "$(notes "[(n['id'],n['line']) for n in d]")" "[(1, 12), (2, 20), (4, 33)]"
  sed -i.bak 's/^line ten changed$/fixed/' mod.txt; rm mod.txt.bak; "$N" state > /dev/null; sleep 0.3
  ok "outdated when the line is gone" "$(shown | grep -c '(outdated) user: yours')" 1
  # every unchanged line sits beside its twin
  level() { lua 'screen()' | python3 -I -c "
import re,sys
rows=[l.rstrip('\n').split('│') for l in sys.stdin]; line=lambda s: re.fullmatch(r'\s+line \d+\s*', s)
pairs=[(r[1],r[2]) for r in rows if len(r)>2 and line(r[1]) and line(r[2])]
print(len(pairs)>5 and all(a.strip()==b.strip() for a,b in pairs))"; }
  go mod.txt new 12; ok "both sides level" "$(level)" True; keys ' ra'; ok "and with agent notes hidden" "$(level)" True
  keys ' ra'; lua 'vim.cmd([[set columns=100 | wincmd =]])' > /dev/null; sleep 0.3
  ok "level after the window narrows and the note wraps further" "$(level)" True
  "$N" add '{"path":"far.txt","line":50,"body":"unopened"}' > /dev/null
  { echo top; cat far.txt; } > t && cat t > far.txt; rm t; go far.txt new 1
  ok "a note on an unopened file keeps its line" "$(notes "[n['line'] for n in d if n['path']=='far.txt']")" "[51]"
  ;;
send)
  go mod.txt new 10; keys ' rc'; keys 'first<C-s>'; keys '2j rc'; keys 'second<C-s>'
  ok "list shows drafts as unsent" "$("$N" list | json "[m['sent'] for n in d for m in n['thread']]")" "[False, False]"
  echo 1 > "$DIR/hc.exit"; keys ' rs'; sleep 0.4; ok "hc fails: stays unsent" "$(thread 2)" "[('user', 'second', False)]"
  "$N" wait > "$DIR/w"; ok "the next wait gets them at once" "$(json "[n['id'] for n in d]" < "$DIR/w")" "[1, 2]"
  ok "then they are sent" "$(thread 2)" "[('user', 'second', True)]"
  rm "$DIR/hc.log"; "$N" wait > "$DIR/w" & w=$!; sleep 0.8; keys ' rc'; keys 'more<C-s>'; keys ' rs'; wait $w
  ok "a waiting agent wakes with exit 0" $? 0; ok "with only the new thread" "$(json "[n['id'] for n in d]" < "$DIR/w")" "[2]"
  sleep 2; ok "and hc is not used" "$(cat "$DIR/hc.log" 2>/dev/null)" ""
  "$N" wait > "$DIR/old" & o=$!; sleep 0.8; "$N" wait > /dev/null & w=$!; wait $o
  ok "a newer wait releases the older" "$(cat "$DIR/old")" "[]"
  echo 0 > "$DIR/hc.exit"; kill -STOP $w; go mod.txt new 40; keys ' rc'; keys 'third<C-s>'; keys ' rs'
  ok "a suspended waiter does not block Neovim" "$(cursor)" "('mod.txt', 'new', 40)"; sleep 2.4
  ok "its notes go to hc" "$(cat "$DIR/hc.log")" 'send tFAKE Review notes 3 are ready in Neovim. Read them with `nvim-review list` (nvim-review skill).'
  ok "and are sent" "$(thread 3)" "[('user', 'third', True)]"; kill -9 $w; wait $w 2>/dev/null
  ;;
fail)
  bad() { "$N" "$2" "$3" > /dev/null 2> "$DIR/err"; ok "$1 exits 2" $? 2; }
  bad "a note without a place" add '[{"body":"x"}]'; bad "broken JSON" add '{bad'; bad "an unknown command" nope '{}'
  bad "an unknown path" add '{"path":"nope.txt","line":1,"body":"x"}'; bad "a line past the end" add '{"path":"mod.txt","line":999,"body":"x"}'
  bad "the old side of an added file" add '{"path":"add.txt","side":"old","line":1,"body":"x"}'; bad "an unknown note" goto '{"id":9}'
  bad "one bad note in a list" add '[{"path":"mod.txt","line":1,"body":"good"},{"path":"nope","line":1,"body":"x"}]'
  ok "and adds none of the list" "$(notes 'len(d)')" 0
  go mod.txt new 5; keys 'i'; ok "typing: goto does not move you" "$("$N" goto '{"path":"far.txt","line":1}')" '{"moved":false}'; keys '<Esc>'
  keys 'Aunsaved<Esc>'; sleep 1; echo disk >> mod.txt; "$N" state > /dev/null
  ok "unsaved edits raise no prompt" "$(grep -c W12 "$DIR/log")" 0; keys ':e!<CR>'; git checkout -q mod.txt
  keys 'f'; "$N" state 2> /dev/null; ok "a pending key exits 3" $? 3; keys '<Esc>'
  echo untracked > unt2.txt; "$N" open '{"args":""}' > /dev/null; sleep 0.6
  ok "open switches the diff" "$("$N" state | json "sorted(f['path'] for f in d['files'])")" "['unt.txt', 'unt2.txt']"
  go far.txt new 5; ok "goto a file outside the diff" "$(cursor)" "('far.txt', 'new', 5)"
  "$N" wait > /dev/null 2>&1 & w=$!; sleep 0.8; kill $nvim; wait $w; ok "Neovim closing ends wait with 5" $? 5
  "$N" state 2> /dev/null; ok "no Neovim exits 5" $? 5
  ;;
esac
grep -i 'error\|traceback' "$DIR/log" | sed 's/^/FAIL nvim: /'
echo done
