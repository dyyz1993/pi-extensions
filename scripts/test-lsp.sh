#!/usr/bin/env bash
set -eo pipefail

TIMEOUT=10
LOG_DIR="/tmp/pi-lsp-test-$(date +%Y%m%d-%H%M%S)"
mkdir -p "$LOG_DIR"

SERVER_NAMES=(
  "typescript-language-server"
  "vscode-eslint-language-server"
  "rust-analyzer"
  "gopls"
  "clangd"
  "pyright-langserver"
  "lua-language-server"
)

SERVER_CMDS=(
  "typescript-language-server --stdio"
  "vscode-eslint-language-server --stdio"
  "rust-analyzer"
  "gopls"
  "clangd"
  "pyright-langserver --stdio"
  "lua-language-server"
)

build_request() {
  local id="$1"
  local method="$2"
  local params="$3"
  local json='{"jsonrpc":"2.0","id":'"$id"',"method":"'"$method"'","params":'"$params"'}'
  local len
  len=$(printf '%s' "$json" | wc -c | tr -d ' ')
  printf 'Content-Length: %s\r\n\r\n%s' "$len" "$json"
}

test_server() {
  local name="$1"
  local cmd="$2"
  local log="$LOG_DIR/${name}.log"

  read -ra cmd_parts <<< "$cmd"

  if ! command -v "${cmd_parts[0]}" &>/dev/null; then
    printf "  %-35s ⏭  SKIP (not installed)\n" "$name"
    return 0
  fi

  printf "  %-35s " "$name"

  local tmpdir
  tmpdir=$(mktemp -d)
  local input_fifo="$tmpdir/input"
  mkfifo "$input_fifo"

  "${cmd_parts[@]}" < "$input_fifo" > "$tmpdir/stdout" 2> "$tmpdir/stderr" &
  local pid=$!

  {
    build_request 1 initialize '{"processId":'"$$"',"rootUri":"file:///tmp","capabilities":{},"clientInfo":{"name":"pi-lsp-test","version":"0.1.0"}}'
    sleep 3
    build_request 2 shutdown 'null'
    sleep 0.5
    build_request 99 exit 'null' | sed 's/"id":99,//'
    sleep 0.5
  } > "$input_fifo" &

  local writer_pid=$!

  local waited=0
  while [ $waited -lt $TIMEOUT ]; do
    if ! kill -0 "$pid" 2>/dev/null; then
      break
    fi
    sleep 1
    waited=$((waited + 1))
  done

  if kill -0 "$pid" 2>/dev/null; then
    kill "$pid" 2>/dev/null || true
  fi
  wait "$pid" 2>/dev/null || true
  kill "$writer_pid" 2>/dev/null || true
  wait "$writer_pid" 2>/dev/null || true

  local stdout_content=""
  [ -f "$tmpdir/stdout" ] && stdout_content=$(cat "$tmpdir/stdout" 2>/dev/null || true)

  {
    echo "=== Command: ${cmd_parts[*]} ==="
    echo "=== PID: $pid ==="
    echo "=== STDOUT ==="
    cat "$tmpdir/stdout" 2>/dev/null || true
    echo ""
    echo "=== STDERR ==="
    cat "$tmpdir/stderr" 2>/dev/null || true
    echo ""
  } > "$log"

  local result="FAIL (no output)"
  if [ -n "$stdout_content" ]; then
    if echo "$stdout_content" | grep -q '"result"'; then
      local server_info=""
      server_info=$(echo "$stdout_content" | grep -o '"name":"[^"]*"' | head -1 | cut -d'"' -f4 || true)
      [ -n "$server_info" ] && result="OK ($server_info)" || result="OK"
    elif echo "$stdout_content" | grep -q '"error"'; then
      local error_msg=""
      error_msg=$(echo "$stdout_content" | grep -o '"message":"[^"]*"' | head -1 | cut -d'"' -f4 || true)
      result="ERROR ($error_msg)"
    else
      result="FAIL (unexpected output)"
    fi
  fi

  case "$result" in
    OK*) printf "✅ %s\n" "$result" ;;
    ERROR*) printf "⚠️  %s\n" "$result" ;;
    *) printf "❌ %s\n" "$result" ;;
  esac

  rm -rf "$tmpdir"
}

echo "============================================"
echo "  LSP Server Smoke Test"
echo "  Logs: $LOG_DIR"
echo "============================================"
echo ""

for i in "${!SERVER_NAMES[@]}"; do
  test_server "${SERVER_NAMES[$i]}" "${SERVER_CMDS[$i]}"
done

echo ""
echo "============================================"
echo "  Done. Detailed logs in: $LOG_DIR"
echo "============================================"
