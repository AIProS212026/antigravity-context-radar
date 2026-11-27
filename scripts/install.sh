#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TARGET_DIR="${HOME}/.gemini/config/plugins/usage-monitor"

mkdir -p "${TARGET_DIR}"

for f in plugin.json mcp_config.json hooks.json README.md; do
  if [ -f "${REPO_ROOT}/${f}" ]; then
    cp -f "${REPO_ROOT}/${f}" "${TARGET_DIR}/${f}"
  fi
done

for d in assets hooks skills dist widgets; do
  rm -rf "${TARGET_DIR:?}/${d}"
  if [ -d "${REPO_ROOT}/${d}" ]; then
    cp -R "${REPO_ROOT}/${d}" "${TARGET_DIR}/${d}"
  fi
done

echo "Installed usage-monitor plugin to: ${TARGET_DIR}"
