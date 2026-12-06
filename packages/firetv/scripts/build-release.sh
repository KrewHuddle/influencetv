#!/usr/bin/env bash
# Build a release APK (and AAB) for Fire TV / the Amazon Appstore.
# Prereqs: JDK 17, Android SDK (ANDROID_HOME), `pnpm install` at the repo root.
# Signing: set APEX_UPLOAD_* in ~/.gradle/gradle.properties (see
# android/gradle.properties). Without them the build is debug-signed.
set -euo pipefail

cd "$(dirname "$0")/../android"

# The React Native Gradle plugin bundles the JS itself for release builds.
./gradlew assembleRelease # APK → app/build/outputs/apk/release
./gradlew bundleRelease   # AAB → app/build/outputs/bundle/release

echo "Release artifacts in android/app/build/outputs/"
