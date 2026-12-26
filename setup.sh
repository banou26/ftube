#!/usr/bin/env bash
# Brings a simulated tablet up, with a hand (XCUITest) and an inspector. DEVICE is its kind.
cd "$(dirname "$0")" || exit 1; work=/tmp/tab; mkdir -p $work/{hand/cmd,hand/said,hand/ask,hand/told,out,logs}; date +%s > $work/began; cp early.js $work/hand/early.js; export PHONE_WORK=$work
[ "${EARLY:-yes}" = yes ] || rm $work/hand/early.js
say() { echo "$(date '+%H:%M:%S') $*"; }
xcodebuild -version | tr '\n' ' '; xcrun simctl list runtimes | grep iOS; xcrun simctl list devicetypes | grep iPad | tail -12
runtime=$(xcrun simctl list runtimes | grep iOS | tail -1 | grep -oE 'com\.apple\.CoreSimulator\.SimRuntime\.[^ ]*')
id=$(xcrun simctl list devices available | grep -F "$DEVICE (" | tail -1 | grep -oE '[0-9A-F-]{36}'); [ -n "$id" ] || id=$(xcrun simctl create Tab "$DEVICE" "$runtime")
echo "$id" > $work/phone; say "device $id"
# a small machine: nothing that indexes, reports or listens to logs
sudo mdutil -a -i off > /dev/null 2>&1; sudo launchctl bootout system/com.apple.metadata.mds > /dev/null 2>&1; sudo launchctl bootout system/com.apple.spindump > /dev/null 2>&1; sudo launchctl disable system/com.apple.spindump
sudo launchctl bootout system/com.apple.softwareupdated > /dev/null 2>&1; launchctl bootout gui/$(id -u)/com.apple.photoanalysisd > /dev/null 2>&1
sysctl -n hw.ncpu hw.memsize machdep.cpu.brand_string | tr '\n' ' '
defaults write com.apple.iphonesimulator ConnectHardwareKeyboard -bool false
xcrun simctl boot "$id"
build() { xcodebuild -project hand/Home.xcodeproj -scheme Home -destination "platform=iOS Simulator,id=$id" -derivedDataPath $work/hand/build build-for-testing > $work/logs/build.log 2>&1; }
build || { say 'the pointer did not build'; grep -E 'error:' $work/logs/build.log | head; cp hand/Plain.txt hand/Home.swift; build; }; say "hand built: $?"
xcrun simctl bootstatus "$id" -b | tail -1; say booted
xcrun simctl spawn "$id" log config --mode 'level:off'; for one in apsd chronod photoanalysisd healthd suggestd assistantd siriactionsd spotlightknowledged searchd duetexpertd; do xcrun simctl spawn "$id" launchctl bootout user/501/com.apple.$one 2>/dev/null; xcrun simctl spawn "$id" launchctl bootout system/com.apple.$one 2>/dev/null; done
nohup bash -c "while true; do date +%T; uptime; sysctl -n vm.swapusage; top -l 2 -n 8 -o cpu -s 1 -stats command,cpu,mem | tail -8; sleep 20; done" > $work/logs/top.log 2>&1 &
nohup bash hand.sh "$id" > $work/logs/hand.log 2>&1 &
nohup bash -c "while true; do python3 -u inspect_pages.py $work/hand $id; sleep 3; done" > $work/logs/inspect.log 2>&1 &
for _ in $(seq 150); do [ -f $work/hand/said/0 ] && break; sleep 2; done; [ -f $work/hand/said/0 ] && say 'the hand is ready' || { say 'NO HAND'; tail -20 $work/logs/hand.log; }
tail -4 $work/logs/inspect.log
