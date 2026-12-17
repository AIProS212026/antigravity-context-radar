#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TARGET_DIR="${HOME}/.gemini/config/plugins/context-radar"

mkdir -p "${TARGET_DIR}"

for f in plugin.json mcp_config.json hooks.json README.md LICENSE CHANGELOG.md; do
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

if [ -f "${TARGET_DIR}/widgets/floating_hud.py" ]; then
  chmod +x "${TARGET_DIR}/widgets/floating_hud.py"
fi

LEGACY_DATA_DIR="${HOME}/.gemini/antigravity/plugin_data/usage-monitor"
NEW_DATA_DIR="${HOME}/.gemini/antigravity/plugin_data/context-radar"
if [ -d "${LEGACY_DATA_DIR}" ]; then
  mkdir -p "${NEW_DATA_DIR}"
  for df in settings.json timings.jsonl conv_projects.json active_context.json; do
    if [ -f "${LEGACY_DATA_DIR}/${df}" ] && [ ! -f "${NEW_DATA_DIR}/${df}" ]; then
      cp -f "${LEGACY_DATA_DIR}/${df}" "${NEW_DATA_DIR}/${df}"
    fi
  done
fi

echo "Installed context-radar plugin to: ${TARGET_DIR}"
