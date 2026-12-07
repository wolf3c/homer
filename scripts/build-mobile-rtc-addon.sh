#!/bin/bash
# Rebuilds the native addon for macOS desktop or a Linux ARM64 review host.
set -euo pipefail
cd "$(dirname "$0")/.."
root=$PWD
if [[ $(node --version) != v22.22.0 || $# -lt 1 || $# -gt 2 ]]; then
  printf 'Usage with Node 22.22.0: %s /absolute/OpenSSL-3-prefix-or-- [/absolute/fresh/output]\n' "$0" >&2
  exit 1
fi
openssl_root=$1
platform=$(uname -s)/$(uname -m)
case "$platform" in
  Darwin/arm64)
    [[ "$openssl_root" = /* && -f "$openssl_root/lib/libssl.a" && -f "$openssl_root/lib/libcrypto.a" ]]
    platform_args=(-DCMAKE_OSX_ARCHITECTURES=arm64 -DCMAKE_OSX_DEPLOYMENT_TARGET=27.0 -DOPENSSL_USE_STATIC_LIBS=TRUE '-DCMAKE_SHARED_LINKER_FLAGS=-undefined dynamic_lookup');;
  Darwin/x86_64)
    [[ "$openssl_root" == - ]]
    platform_args=(-DCMAKE_OSX_ARCHITECTURES=x86_64 -DCMAKE_OSX_DEPLOYMENT_TARGET=13.0 -DOPENSSL_USE_STATIC_LIBS=TRUE '-DCMAKE_SHARED_LINKER_FLAGS=-undefined dynamic_lookup');;
  Linux/aarch64|Linux/arm64)
    [[ "$openssl_root" = /* && -f "$openssl_root/include/openssl/ssl.h" ]]
    platform_args=(-DCMAKE_POSITION_INDEPENDENT_CODE=ON);;
  *) printf 'Unsupported RTC build platform\n' >&2; exit 1;;
esac
node --input-type=commonjs - <<'NODE'
const assert = require('node:assert/strict');
assert.equal(require('./node_modules/node-datachannel/package.json').version, '0.33.6');
assert.equal(require('node-addon-api/package.json').version, '7.1.1');
NODE
if [[ $# == 2 ]]; then
  scratch=$2
  [[ "$scratch" = /* ]]
  mkdir -m 700 "$scratch"
else
  mkdir -p .codex/scratch
  scratch=$(mktemp -d "$root/.codex/scratch/mobile-rtc-addon.XXXXXXXX")
fi
printf 'RTC build directory %s\n' "$scratch"
rtc_phase() { printf 'RTC +%ss: %s\n' "$SECONDS" "$1"; }
if [[ "$platform" == Darwin/x86_64 ]]; then
  openssl_version=3.5.10
  archive="openssl-${openssl_version}.tar.gz"
  curl --fail --silent --show-error --location --proto '=https' --max-time 120 \
    "https://github.com/openssl/openssl/releases/download/openssl-${openssl_version}/$archive" -o "$scratch/$archive"
  (cd "$scratch" && printf '%s  %s\n' 809c73022dfbda5dc7c6c6908cb838d59cbbace61c02f4e6b5cbf0b3c456ca03 "$archive" | shasum -a 256 -c)
  rtc_phase "Build static OpenSSL"
  tar -xzf "$scratch/$archive" -C "$scratch"
  openssl_root="$scratch/openssl"
  (
    cd "$scratch/openssl-$openssl_version"
    export MACOSX_DEPLOYMENT_TARGET=13.0
    ./Configure darwin64-x86_64-cc no-shared no-module no-tests --prefix="$openssl_root" --libdir=lib
    make -j6 build_libs
    make install_dev
    cp LICENSE.txt "$scratch/OpenSSL-LICENSE"
  ) > "$scratch/openssl.log" 2>&1
  [[ -f "$openssl_root/lib/libssl.a" && -f "$openssl_root/lib/libcrypto.a" ]]
fi
rtc_phase "Fetch pinned libdatachannel and submodules"
source="$scratch/libdatachannel"
git clone --depth 1 --branch v0.24.6 --recurse-submodules --shallow-submodules https://github.com/paullouisageneau/libdatachannel.git "$source" > "$scratch/source.log" 2>&1
[[ $(git -C "$source" rev-parse HEAD) == 6b1e2e620f1e37f0eafeee702eaea0043cb305fd ]]
[[ $(git -C "$source/deps/libjuice" rev-parse HEAD) == b89c792e3612faf2f12cf35bcc56857313a06be3 ]]
git -C "$source/deps/libjuice" apply "$root/packaging/rtc/libjuice-ice-role.patch"
addon="$scratch/addon"
build="$scratch/build"
mkdir -p "$addon/node_modules" "$build/_deps"
cp node_modules/node-datachannel/CMakeLists.txt "$addon/"
cp -R node_modules/node-datachannel/src "$addon/"
ln -s "$root/node_modules/node-addon-api" "$addon/node_modules/node-addon-api"
ln -s "$source" "$build/_deps/libdatachannel-src"
node --input-type=module - "$addon/src/cpp/rtc-wrapper.cpp" <<'NODE'
import assert from 'node:assert/strict';
import {readFileSync, writeFileSync} from 'node:fs';
const file = process.argv[2];
const source = readFileSync(file, 'utf8');
const original = 'Napi::String::New(info.Env(), RTC_VERSION)';
assert.equal(source.split(original).length, 2);
writeFileSync(file, source.replace(original, 'Napi::String::New(info.Env(), RTC_VERSION "+homer-ice-role")'));
NODE
node_include=$(node -p 'require("node:path").resolve(process.execPath,"../../include/node")')
rtc_phase "Configure native RTC"
cmake -S "$addon" -B "$build" \
  -DCMAKE_BUILD_TYPE=Release "${platform_args[@]}" \
  -DCMAKE_POLICY_VERSION_MINIMUM=3.10 -DNO_EXAMPLES=ON -DNO_TESTS=ON \
  -DCMAKE_JS_INC="$node_include" \
  -DOPENSSL_ROOT_DIR="$openssl_root" -DFETCHCONTENT_SOURCE_DIR_LIBDATACHANNEL="$source" > "$scratch/configure.log" 2>&1
rtc_phase "Compile and link native RTC"
cmake --build "$build" --config Release --target node_datachannel --parallel 6 > "$scratch/build.log" 2>&1
if [[ "$platform" == Darwin/x86_64 ]]; then
  binary="$build/node_datachannel.node"
  [[ "$(lipo -archs "$binary")" == x86_64 ]]
  [[ "$(xcrun vtool -show-build "$binary" | awk '$1 == "minos" {print $2}')" == 13.0 ]]
  linked=$(otool -L "$binary")
  if grep -Eq '/lib(ssl|crypto)(\.|$)' <<< "$linked"; then
    printf 'Intel RTC must link OpenSSL statically\n' >&2
    exit 1
  fi
fi
rtc_phase "Run native ICE probe"
node packaging/rtc/check-ice-role.mjs "$build/node_datachannel.node"
cp "$build/node_datachannel.node" "$scratch/node_datachannel.node"
rtc_phase "Native RTC ready"
shasum -a 256 "$scratch/node_datachannel.node"
