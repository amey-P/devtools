#!/bin/sh
# usage: mkrepo.sh DIR: a branch with modified, added, deleted, renamed and untracked files
rm -rf "$1"; mkdir -p "$1"; cd "$1"; git init -q -b main .; git config user.email t@t; git config user.name t; git config commit.gpgsign false
i=1; while [ $i -le 60 ]; do echo "line $i" ; i=$((i+1)); done > mod.txt
cp mod.txt far.txt; echo gone > del.txt; seq 1 20 > ren_old.txt
git add -A; git commit -qm base; git checkout -qb feat
sed -i.bak -e 's/^line 10$/line ten changed/' -e '/^line 20$/d' -e 's/^line 30$/line 30\
added A\
added B/' mod.txt; sed -i.bak 's/^line 50$/line fifty/' far.txt
rm -f *.bak; git rm -q del.txt; git mv ren_old.txt ren_new.txt; echo new > add.txt; git add -A; git commit -qm feat; echo untracked > unt.txt
