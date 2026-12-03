#!/usr/bin/env bash
# 把 skill/game-forge 安装到 DSH 技能目录：
#   ${DSH_HOME:-$HOME/.dsh}/skills/game-forge
#
#   bash scripts/install-skill.sh            # 复制（默认，稳定，适合正式安装）
#   bash scripts/install-skill.sh --link     # 符号链接（开发技能本身时用，改仓库即生效）
#   bash scripts/install-skill.sh --force    # 覆盖已安装的旧版本
#   bash scripts/install-skill.sh --uninstall
#   bash scripts/install-skill.sh --dry-run  # 只打印将要做什么
#
# 安装后 DSH 会在新会话里发现 game-forge 技能；用户说"做游戏/加关卡/加敌人/像素资产"时会命中。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC="$ROOT/skill/game-forge"
DSH_HOME="${DSH_HOME:-$HOME/.dsh}"
DEST="$DSH_HOME/skills/game-forge"
MODE="copy"
FORCE=0
DRY_RUN=0
ACTION="install"

usage() {
  sed -n '2,15p' "$0" | sed 's/^# {0,1}//'
}

for arg in "$@"; do
  case "$arg" in
    --link) MODE="link" ;;
    --copy) MODE="copy" ;;
    --force) FORCE=1 ;;
    --dry-run) DRY_RUN=1 ;;
    --uninstall) ACTION="uninstall" ;;
    -h|--help) usage; exit 0 ;;
    *)
      echo "[skill] 未知参数: $arg" >&2
      echo "        用 --help 查看用法" >&2
      exit 2
      ;;
  esac
done

echo "[skill] 仓库:   $ROOT"
echo "[skill] 目标:   $DEST"

if [ ! -f "$SRC/SKILL.md" ]; then
  echo "[skill] 找不到 $SRC/SKILL.md，请在本仓库根目录运行。" >&2
  exit 1
fi

# 删除前必须确认目标就是技能目录，防止变量为空时误删。
case "$DEST" in
  "$DSH_HOME"/skills/game-forge) ;;
  *)
    echo "[skill] 目标路径异常，拒绝操作: $DEST" >&2
    exit 1
    ;;
esac
if [ -z "$DSH_HOME" ] || [ "$DSH_HOME" = "/" ]; then
  echo "[skill] DSH_HOME 不能为空或 /。" >&2
  exit 1
fi

if [ "$ACTION" = "uninstall" ]; then
  if [ -L "$DEST" ] || [ -d "$DEST" ]; then
    if grep -q "name: game-forge" "$DEST/SKILL.md" 2>/dev/null; then
      if [ "$DRY_RUN" = "1" ]; then
        echo "[skill] (dry-run) 将删除 $DEST"
      else
        rm -rf "$DEST"
        echo "[skill] 已删除 $DEST"
      fi
    else
      echo "[skill] $DEST 看起来不是 game-forge 技能，拒绝删除。" >&2
      exit 1
    fi
  else
    echo "[skill] 未安装，无需删除。"
  fi
  exit 0
fi

if [ -e "$DEST" ] && [ "$FORCE" != "1" ]; then
  echo "[skill] 目标已存在。加 --force 覆盖，或先 --uninstall。" >&2
  exit 1
fi

if [ "$DRY_RUN" = "1" ]; then
  echo "[skill] (dry-run) 将把 $SRC 以 $MODE 方式安装到 $DEST"
  exit 0
fi

mkdir -p "$DSH_HOME/skills"
rm -rf "$DEST"
if [ "$MODE" = "link" ]; then
  ln -s "$SRC" "$DEST"
  echo "[skill] 已创建符号链接。"
else
  cp -R "$SRC" "$DEST"
  echo "[skill] 已复制技能文件。"
fi

# 安装后自检：SKILL.md、frontmatter、参考文件都必须在位。
if ! grep -q "^name: game-forge" "$DEST/SKILL.md"; then
  echo "[skill] 安装结果异常：SKILL.md 的 name 不是 game-forge。" >&2
  exit 1
fi
REF_COUNT=$(find "$DEST/references" -name '*.md' 2>/dev/null | wc -l | tr -d ' ')
for ref in engine-api add-content asset-guide iterate deploy; do
  if [ ! -f "$DEST/references/$ref.md" ]; then
    echo "[skill] 安装结果异常：缺少 references/$ref.md" >&2
    exit 1
  fi
done

echo "[skill] 完成：$DEST（$REF_COUNT 个参考文件）"
echo "[skill] 新的 DSH 会话会自动发现它；当前会话可直接读 $DEST/SKILL.md。"
echo "[skill] 卸载：bash scripts/install-skill.sh --uninstall"
