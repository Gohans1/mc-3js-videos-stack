#!/bin/sh
# Builds dist/golden.exe. Pass --test to run the tests first.
set -e
cd "$(dirname "$0")"
. ./env.sh
mkdir -p dist
[ "$1" = "--test" ] && blood test
blood build blood/golden --release -o dist/golden.exe
