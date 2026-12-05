#!/usr/bin/env bash
# LeRobot Launch Lab -- local helper installer.
#
# Run with:
#   curl -fsSL https://pearllelab.web.app/install.sh | bash
#
# What this does, in order:
#   1. Installs `uv` (Python package/version manager) if it's not already present.
#   2. Clones (or updates) the app into ~/lerobot-launch-lab.
#   3. Installs dependencies.
#   4. Adds the `PearllerobotApp` command, which opens Launch Lab from any terminal
#      without reinstalling anything, and starts it, opening your browser to it.
#
# This script itself never needs sudo -- it only touches ~/lerobot-launch-lab and
# ~/.local/bin (uv's own installer target), both undone by deleting those two
# directories, plus one PATH line in your shell's startup file if ~/.local/bin isn't
# on PATH yet. It may still prompt for your password once, to fix ownership of the
# venv if an earlier run left root-owned files in it (see the check below).

set -euo pipefail

REPO_URL="https://github.com/Pearl-Labs-Uganda/PearllerobotApp.git"
INSTALL_DIR="${LAUNCH_LAB_INSTALL_DIR:-$HOME/lerobot-launch-lab}"
BIN_DIR="$HOME/.local/bin"
COMMAND_NAME="PearllerobotApp"
# PATH as the user's own terminal has it, before this script adds to it.
USER_PATH="$PATH"

# Writes $BIN_DIR/PearllerobotApp: opens the installed Launch Lab, nothing more.
install_command() {
  mkdir -p "$BIN_DIR"
  local launcher="$BIN_DIR/$COMMAND_NAME"
  {
    echo '#!/usr/bin/env bash'
    echo '# PearllerobotApp: opens Launch Lab. Written by https://pearllelab.web.app/install.sh,'
    echo '# which is also how to update it.'
    printf 'INSTALL_DIR=%q\n' "$INSTALL_DIR"
    cat <<'EOF'
if [ ! -x "$INSTALL_DIR/.venv/bin/python" ]; then
  echo "Launch Lab is not installed in $INSTALL_DIR. Install it with:"
  echo "  curl -fsSL https://pearllelab.web.app/install.sh | bash"
  exit 1
fi
export PATH="$HOME/.local/bin:$PATH"
if ! command -v uv >/dev/null 2>&1; then
  echo "uv is missing. Reinstall with: curl -fsSL https://pearllelab.web.app/install.sh | bash"
  exit 1
fi
cd "$INSTALL_DIR" || exit 1
# --no-sync: open what's installed, offline and without touching the venv.
LAUNCH_LAB_OPEN_BROWSER=1 exec uv run --no-sync lerobot-launch-lab "$@"
EOF
  } > "$launcher"
  chmod +x "$launcher"
}

# Makes sure new terminals have $BIN_DIR on PATH. uv's own installer usually did
# this already; this covers a uv that came from somewhere else (e.g. Homebrew).
ensure_on_path() {
  case ":$USER_PATH:" in *":$BIN_DIR:"*) return 0 ;; esac
  local rc
  case "$(basename "${SHELL:-}")" in
    zsh) rc="$HOME/.zshrc" ;;
    bash) if [ "$(uname)" = "Darwin" ]; then rc="$HOME/.bash_profile"; else rc="$HOME/.bashrc"; fi ;;
    *)
      echo "-- Add $BIN_DIR to your PATH to use the $COMMAND_NAME command."
      return 0
      ;;
  esac
  if [ -f "$rc" ] && grep -q '\.local/bin' "$rc"; then
    return 0
  fi
  printf '\n# Added by the Launch Lab installer, for the %s command.\nexport PATH="$HOME/.local/bin:$PATH"\n' "$COMMAND_NAME" >> "$rc"
}

echo "== LeRobot Launch Lab installer =="

if ! command -v git >/dev/null 2>&1; then
  echo "git is required but wasn't found. Install it first (e.g. 'sudo apt install git' or 'brew install git'), then re-run this."
  exit 1
fi

if ! command -v uv >/dev/null 2>&1; then
  echo "-- Installing uv (Python package manager)..."
  curl -LsSf https://astral.sh/uv/install.sh | sh
  # The installer drops uv in ~/.local/bin; make it available in this script without
  # requiring the user to open a new shell.
  export PATH="$HOME/.local/bin:$PATH"
fi

# The repo's only Git LFS files are test fixtures the app never reads. Skipping them
# keeps the download small, and a clone doesn't fail when their storage can't be reached.
export GIT_LFS_SKIP_SMUDGE=1
if [ -d "$INSTALL_DIR/.git" ]; then
  echo "-- Updating existing install at $INSTALL_DIR..."
  # Installs made before the app moved to this repository still point at the old one.
  git -C "$INSTALL_DIR" remote set-url origin "$REPO_URL"
  # `uv sync` may rewrite uv.lock in place; that local copy must not block the update.
  git -C "$INSTALL_DIR" checkout -- uv.lock 2>/dev/null || true
  git -C "$INSTALL_DIR" pull --ff-only
else
  echo "-- Cloning into $INSTALL_DIR..."
  git clone --depth 1 "$REPO_URL" "$INSTALL_DIR"
fi
unset GIT_LFS_SKIP_SMUDGE

cd "$INSTALL_DIR"

# Older versions of this app ran some steps under sudo and could leave root-owned
# files inside .venv that `uv sync` then can't clean up as your normal user
# ("Permission denied" removing a __pycache__ dir). Reclaim ownership first if that's
# happened; a no-op, no password prompt, on a venv that's already fine.
if [ -d "$INSTALL_DIR/.venv" ] && find "$INSTALL_DIR/.venv" -not -user "$(whoami)" -print -quit 2>/dev/null | grep -q .; then
  echo "-- Fixing ownership of some root-owned files left in .venv by an earlier run (needs your password)..."
  sudo chown -R "$(whoami)" "$INSTALL_DIR/.venv"
fi

echo "-- Installing dependencies (first run downloads a few GB -- torch, opencv, etc. Grab a coffee.)"
# feetech: the SO-101 motor SDK. core_scripts: datasets, cameras, recording.
# training: accelerate + wandb for the Train page.
uv sync --quiet --extra feetech --extra core_scripts --extra training

install_command
ensure_on_path

echo ""
echo "Installed. From now on, open Launch Lab by typing  $COMMAND_NAME  in a terminal."
case ":$USER_PATH:" in
  *":$BIN_DIR:"*) ;;
  *) echo "(Open a new terminal window first: this one doesn't know the command yet.)" ;;
esac
echo ""
echo "-- Starting Launch Lab..."
exec "$BIN_DIR/$COMMAND_NAME"
