#!/usr/bin/env bash
# batch.sh <nn>: takes the batch of that number from the branch once it is there
cd "$(dirname "$0")" || exit 1; n=$1; work=/tmp/tab; [ -f $work/over ] && exit 0
until file=$(ls batches/$n-*.py 2>/dev/null | head -1) && [ -n "$file" ]; do
  [ $(($(date +%s) - $(cat $work/began))) -gt ${LONG:-5000} ] && { touch $work/over; echo 'no time is left'; exit 0; }
  sleep 3; git fetch -q --depth 1 origin "$GITHUB_REF_NAME" && git checkout -q --force FETCH_HEAD
done
case $file in *-last.py) touch $work/over; exit 0 ;; esac
python3 -u live.py "$file" || true; cp $work/logs/top.log $work/out/$n/top.txt; tail -30 $work/logs/inspect.log > $work/out/$n/inspect.txt; true
