#!/bin/bash
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
OUT_DIR="$(dirname "$DIR")"
TEAM_TAG="${1:-组号待填}"
ZIP_PATH="$OUT_DIR/03_${TEAM_TAG}_行访_决赛提交.zip"
STAGE_DIR="$(mktemp -d)"

trap 'rm -rf "$STAGE_DIR"' EXIT

echo "1/4 运行全量自动化单元测试（109 项）..."
cd "$DIR"
python3 -m unittest discover -s tests -q

echo "2/4 复制干净源码与交付物（自动排除 .env、缓存与临时文件）..."
mkdir -p "$STAGE_DIR/行访_决赛整合版"
rsync -a \
  --exclude='.env' \
  --exclude='.DS_Store' \
  --exclude='__pycache__' \
  --exclude='*.pyc' \
  --exclude='.git' \
  --exclude='打包决赛提交包.command' \
  "$DIR/" "$STAGE_DIR/行访_决赛整合版/"

echo "3/4 敏感密钥脱敏检查..."
if grep -rnE "sk-[A-Za-z0-9_-]{12,}|AGENTOS_(VISIT|COACH)?_API_KEY=.+" "$STAGE_DIR/行访_决赛整合版" --exclude='test_*.py' >/dev/null 2>&1; then
  echo "❌ 检测到疑似明文 API Key，已中止打包！请检查并移除后再试。"
  grep -rnE "sk-[A-Za-z0-9_-]{12,}|AGENTOS_(VISIT|COACH)?_API_KEY=.+" "$STAGE_DIR/行访_决赛整合版" --exclude='test_*.py' || true
  exit 1
fi

echo "4/4 生成提交压缩包..."
rm -f "$ZIP_PATH"
(cd "$STAGE_DIR" && zip -qr "$ZIP_PATH" "行访_决赛整合版")
echo "✅ 脱敏打包完成：$ZIP_PATH"
ls -lh "$ZIP_PATH"
