#!/usr/bin/env bash
# Keeps the hand (hand/Home.swift) at work on one phone. One that fell goes on after the command it fell at.
#   hand.sh <device id>
work=/tmp/tab; here=$(cd "$(dirname "$0")" && pwd)
echo $$ > "$work/hand/pid"
while [ ! -f "$work/over" ]; do
  n=$(find "$work/hand/said" -type f | wc -l | tr -d ' ')
  if [ "$n" -gt 0 ] && [ -f "$work/hand/cmd/$n" ]; then echo "THE HAND FELL" > "$work/hand/said/$n"; fi
  TEST_RUNNER_OS_ACTIVITY_MODE=disable TEST_RUNNER_HAND_FOLDER="$work/hand" xcodebuild -project "$here/hand/Home.xcodeproj" -scheme Home -destination "platform=iOS Simulator,id=$1" \
    -derivedDataPath "$work/hand/build" test-without-building
  sleep 1
done
