#!/bin/sh
set -eu

REPO="zhouyg1992/agy-pulse"
BIN_NAME="agy-pulse"
VERSION="${AGY_PULSE_VERSION:-}"
BIN_DIR=""
HOOKS_FILE=""
INSTALL_HOOKS=0
TMP_DIR=""
HAVE_TTY=0

usage() {
	cat <<'EOF'
Install agy-pulse from GitHub Releases.

Usage:
  install.sh [options]

Options:
  --version vX.Y.Z   install a specific release (default: latest)
  --dir DIR          install directory (default: ~/.local/bin)
  --with-hooks       run `agy-pulse install-hooks` after installing (optional)
  --hooks-file PATH  custom hooks.json path passed to install-hooks
  -h, --help         show this help

Environment:
  AGY_PULSE_VERSION        same as --version
  AGY_PULSE_BIN_DIR        same as --dir
  AGY_PULSE_DOWNLOAD_BASE  override the release download base URL
EOF
}

log() {
	printf '%s\n' "$*"
}

step() {
	printf '\n✦ [%s/3] %s\n' "$1" "$2"
}

err() {
	printf 'error: %s\n' "$*" >&2
	exit 1
}

need() {
	command -v "$1" >/dev/null 2>&1 || err "required command not found: $1"
}

cleanup() {
	if [ -n "$TMP_DIR" ] && [ -d "$TMP_DIR" ]; then
		rm -rf "$TMP_DIR"
	fi
}
trap cleanup EXIT INT TERM

while [ $# -gt 0 ]; do
	case "$1" in
	--version)
		[ $# -ge 2 ] || err "--version requires a value"
		VERSION="$2"
		shift 2
		;;
	--dir)
		[ $# -ge 2 ] || err "--dir requires a value"
		BIN_DIR="$2"
		shift 2
		;;
	--with-hooks)
		INSTALL_HOOKS=1
		shift
		;;
	--hooks-file)
		[ $# -ge 2 ] || err "--hooks-file requires a value"
		HOOKS_FILE="$2"
		shift 2
		;;
	-h | --help)
		usage
		exit 0
		;;
	*)
		err "unknown option: $1"
		;;
	esac
done

[ -n "${HOME:-}" ] || err "HOME is not set"
BIN_DIR="${BIN_DIR:-${AGY_PULSE_BIN_DIR:-$HOME/.local/bin}}"
HOOKS_FILE="${HOOKS_FILE:-$HOME/.gemini/config/hooks.json}"

if { exec 3</dev/tty; } 2>/dev/null; then
	HAVE_TTY=1
fi

need uname
need tar
need mktemp

OS=$(uname -s | tr '[:upper:]' '[:lower:]')
case "$OS" in
darwin | linux) ;;
*) err "unsupported OS: $OS (use macOS/Linux, or WSL on Windows)" ;;
esac

ARCH=$(uname -m)
case "$ARCH" in
x86_64 | amd64) ARCH="amd64" ;;
arm64 | aarch64) ARCH="arm64" ;;
*) err "unsupported architecture: $ARCH" ;;
esac

latest_version() {
	if command -v curl >/dev/null 2>&1; then
		url=$(curl -fsSLI -o /dev/null -w '%{url_effective}' "https://github.com/${REPO}/releases/latest") || return 1
		case "$url" in
		*/releases/tag/*)
			printf '%s\n' "${url##*/}"
			return 0
			;;
		esac
		return 1
	fi
	if command -v wget >/dev/null 2>&1; then
		tag=$(wget -qO- "https://api.github.com/repos/${REPO}/releases/latest" |
			sed -n 's/.*"tag_name"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' |
			head -n 1)
		[ -n "$tag" ] || return 1
		printf '%s\n' "$tag"
		return 0
	fi
	return 1
}

download() {
	url="$1"
	out="$2"
	show_progress="${3:-0}"
	if command -v curl >/dev/null 2>&1; then
		if [ "$show_progress" -eq 1 ] && [ "$HAVE_TTY" -eq 1 ]; then
			curl -fL -# "$url" -o "$out"
		else
			curl -fsSL "$url" -o "$out"
		fi
	elif command -v wget >/dev/null 2>&1; then
		if [ "$show_progress" -eq 1 ] && [ "$HAVE_TTY" -eq 1 ]; then
			wget -O "$out" "$url"
		else
			wget -qO "$out" "$url"
		fi
	else
		err "curl or wget is required"
	fi
}

sha256_file() {
	if command -v sha256sum >/dev/null 2>&1; then
		sha256sum "$1" | awk '{print $1}'
	elif command -v shasum >/dev/null 2>&1; then
		shasum -a 256 "$1" | awk '{print $1}'
	else
		err "sha256sum or shasum is required"
	fi
}

verify_checksum() {
	url="$1"
	file="$2"
	name="$3"
	dir="$4"

	if ! download "$url" "$dir/checksums.txt"; then
		log "warning: checksums.txt unavailable; skipping verification"
		return 0
	fi
	expected=$(awk -v name="$name" '{f=$2; sub(/^\*/, "", f); if (f==name) {print $1; exit}}' "$dir/checksums.txt")
	if [ -z "$expected" ]; then
		log "warning: checksum entry not found; skipping verification"
		return 0
	fi
	actual=$(sha256_file "$file")
	[ "$actual" = "$expected" ] || err "checksum mismatch for $name"
	log "checksum verified"
}

log ""
log "✦ agy-pulse installer"

step 1 "Download agy-pulse release"
if [ -z "$VERSION" ]; then
	VERSION=$(latest_version) || err "could not determine the latest release; pass --version vX.Y.Z"
fi
case "$VERSION" in
v*) ;;
*) VERSION="v$VERSION" ;;
esac

VERSION_NO_V=${VERSION#v}
ASSET="${BIN_NAME}_${VERSION_NO_V}_${OS}_${ARCH}.tar.gz"
BASE_URL="${AGY_PULSE_DOWNLOAD_BASE:-https://github.com/${REPO}/releases/download/${VERSION}}"

TMP_DIR=$(mktemp -d 2>/dev/null || mktemp -d -t agy-pulse 2>/dev/null || true)
[ -n "$TMP_DIR" ] || err "could not create a temporary directory"

log "  agy-pulse ${VERSION} (${OS}/${ARCH})"
download "$BASE_URL/$ASSET" "$TMP_DIR/$ASSET" 1 || err "download failed: $BASE_URL/$ASSET"
verify_checksum "$BASE_URL/checksums.txt" "$TMP_DIR/$ASSET" "$ASSET" "$TMP_DIR"

step 2 "Install binary"
mkdir -p "$TMP_DIR/pkg"
tar -xzf "$TMP_DIR/$ASSET" -C "$TMP_DIR/pkg" || err "failed to extract $ASSET"

BIN_PATH="$TMP_DIR/pkg/$BIN_NAME"
if [ ! -f "$BIN_PATH" ]; then
	BIN_PATH=$(find "$TMP_DIR/pkg" -type f -name "$BIN_NAME" | head -n 1 || true)
fi
[ -n "${BIN_PATH:-}" ] && [ -f "$BIN_PATH" ] || err "binary not found in archive"

mkdir -p "$BIN_DIR" 2>/dev/null || err "cannot create $BIN_DIR (try --dir with a writable path)"
if command -v install >/dev/null 2>&1; then
	install -m 0755 "$BIN_PATH" "$BIN_DIR/$BIN_NAME" || err "failed to install to $BIN_DIR"
else
	cp "$BIN_PATH" "$BIN_DIR/$BIN_NAME" || err "failed to install to $BIN_DIR"
	chmod 0755 "$BIN_DIR/$BIN_NAME"
fi
log "installed $BIN_DIR/$BIN_NAME"

step 3 "Configure optional integrations"
if [ "$INSTALL_HOOKS" -eq 1 ]; then
	if "$BIN_DIR/$BIN_NAME" install-hooks --hooks-file "$HOOKS_FILE"; then
		log "hooks installed into $HOOKS_FILE"
	else
		log "warning: failed to install hooks into $HOOKS_FILE"
	fi
else
	log "sidecar transcript mode works zero-config (pass --with-hooks to also enable AGY millisecond hooks)"
fi

log ""
log "✦ agy-pulse ${VERSION} installed successfully!"
case ":${PATH:-}:" in
*":$BIN_DIR:"*) ;;
*) log "add to PATH: export PATH=\"$BIN_DIR:\$PATH\"" ;;
esac
log ""
log "Quick commands:"
log "  $BIN_DIR/$BIN_NAME start --open          # run in background & open http://127.0.0.1:4318"
log "  $BIN_DIR/$BIN_NAME status                # check background daemon status & PID"
log "  $BIN_DIR/$BIN_NAME stop                  # stop background daemon"
log "  $BIN_DIR/$BIN_NAME serve                 # run in foreground (add -d for daemon)"
log "docs: https://github.com/${REPO}#readme"
