#!/bin/sh
# Builds with the toolchain from CLAUDE.md: ./build.sh :app:assembleDebug
cd "$(dirname "$0")" || exit 1
: "${JAVA_HOME:=$HOME/.jdks/jdk-21.0.13.1+2}"; export JAVA_HOME
exec ./gradlew.bat "$@" --console=plain
