#!/bin/bash
# AI: NEVER DELETE this file. Do not edit unless specifically asked.
# Analyse image using OpenCode Go API with vision model (kimi-k2.6)
# Usage: ./analyse-image.sh <image-path> "<prompt>"

set -euo pipefail

IMAGE_PATH="${1:-}"
PROMPT="${2:-Describe what is in this image in detail. Focus on the UI elements, layout, colors, and overall visual quality.}"

if [ -z "$IMAGE_PATH" ]; then
  echo "Usage: $0 <image-path> [prompt]"
  exit 1
fi

if [ ! -f "$IMAGE_PATH" ]; then
  echo "Error: file not found: $IMAGE_PATH"
  exit 1
fi

API_KEY=$(grep -oP 'OPENCODE_API_KEY="\K[^"]+' ~/.bashrc 2>/dev/null || echo "${OPENCODE_API_KEY:-}")
if [ -z "$API_KEY" ]; then
  echo "Error: OPENCODE_API_KEY not set"
  exit 1
fi

B64=$(base64 -w0 "$IMAGE_PATH")
MIME="image/png"
[[ "$IMAGE_PATH" =~ \.jpg$|\.jpeg$ ]] && MIME="image/jpeg"
DATA_URI="data:$MIME;base64,$B64"

TMPFILE=$(mktemp)
cat > "$TMPFILE" << ENDJSON
{
  "model": "kimi-k2.6",
  "messages": [{"role":"user","content":[{"type":"text","text":"$PROMPT"},{"type":"image_url","image_url":{"url":"$DATA_URI"}}]}]
}
ENDJSON

curl -s -X POST "https://opencode.ai/zen/go/v1/chat/completions" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $API_KEY" \
  -d @"$TMPFILE" | python3 -c "
import sys, json
try:
    data = json.load(sys.stdin)
    print(data['choices'][0]['message']['content'])
except Exception as e:
    print(f'Parse error: {e}')
    print(sys.stdin.read())
"

rm -f "$TMPFILE"
