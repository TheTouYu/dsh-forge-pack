#!/usr/bin/env bash
# 把 meta-forge 技能安装到 DSH（默认 copy；--link 软链；--uninstall 卸载）
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SRC="$ROOT/skill/meta-forge"
DSH_HOME="${DSH_HOME:-$HOME/.dsh}"
DEST="$DSH_HOME/skills/meta-forge"
MODE="copy"
FORCE=0
DRY=0

for arg in "$@"; do
  case "$arg" in
    --link) MODE="link" ;;
    --force) FORCE=1 ;;
    --dry-run) DRY=1 ;;
    --uninstall) MODE="uninstall" ;;
    -h|--help)
      echo "用法: scripts/install-skill.sh [--link] [--force] [--dry-run] [--uninstall]"
      echo "安装目标: $DSH_HOME/skills/meta-forge（DSH_HOME 默认 ~/.dsh）"
      exit 0 ;;
    *) echo "未知参数: $arg" >&2; exit 2 ;;
  esac
done

if [ ! -f "$SRC/SKILL.md" ]; then echo "错误：找不到 $SRC/SKILL.md" >&2; exit 1; fi
if [ "$MODE" = "uninstall" ]; then
  if [ -e "$DEST" ]; then
    if [ "$DRY" = "1" ]; then echo "[dry-run] rm -rf $DEST"; else rm -rf "$DEST"; echo "已卸载 $DEST"; fi
  else
    echo "未安装：$DEST"
  fi
  exit 0
fi
if [ -e "$DEST" ] && [ "$FORCE" != "1" ]; then
  echo "错误：目标已存在 $DEST（用 --force 覆盖）" >&2; exit 1
fi
if [ "$DRY" = "1" ]; then echo "[dry-run] $MODE $SRC -> $DEST"; exit 0; fi
mkdir -p "$DSH_HOME/skills"
if [ -e "$DEST" ]; then rm -rf "$DEST"; fi
if [ "$MODE" = "link" ]; then ln -s "$SRC" "$DEST"; echo "已软链 $DEST -> $SRC";
else cp -R "$SRC" "$DEST"; echo "已复制 $DEST"; fi
