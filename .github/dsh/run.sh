#!/usr/bin/env bash
# 执行一次任务。两种没写完就停的情况，都接着同一次对话让它继续：
# 1. 模型把工具调用写成了普通文字，DSH 就当它答完了，活只干了一点。检查要看到「【检查写完】」才算完，写代码只看是不是停在工具调用上。
# 2. 模型那边临时出错（SERVER: 5xx、upstream_error、连接断了），等一分钟再接着。密钥不对、找不到模型这些不重试。
# 3. 明确说额度或余额用完了：换备用的密钥（SPARE_KEY）接着做，只换一次。备用的也用完就停。
# 4. 检查用的 Kimi K3.2 Flash 报找不到模型：换成 Eco 从头来（用户 2026-12-28 同意）。
# 用法：run.sh <dsh 程序> <报告文件> <任务文件> [dsh 的其他参数…]；ROLE=review 或 write
set -o pipefail
dsh=$1 report=$2 task=$3
shift 3
part="$report.part"
err="$report.err"
: > "$report"
# 备用密钥只留在这个脚本里，换的时候才给 dsh
spare=${SPARE_KEY:-}
unset SPARE_KEY

# 最后的报错是不是明确说额度或余额用完。只看 dsh 自己报的那几行。
# 同时跑得太多（concurrency）、一时太快、密钥不对，都不算
no_quota() {
  local last
  last=$(tail -n 5 "$err" | grep -E '^dsh: [A-Z_]+: ' | tail -n 1)
  [ -n "$last" ] || return 1
  grep -qiE 'concurren' <<< "$last" && return 1
  grep -qE '^dsh: (QUOTA|ACCOUNT_QUOTA): ' <<< "$last" && return 0
  grep -qE '^dsh: [A-Z_]+: 402\b' <<< "$last" && return 0
  grep -qiE 'insufficient[ _-]*(quota|balance|credit|fund)|(quota|usage[ _-]*limit|credits?|balance)[ _-]*(is |has been |have been |are )?(exceeded|exhausted|reached|depleted|used up)|recharge|(5|five|7|seven)[ _-]?(h|hour|d|day)s?[ _-]*(window|limit|quota|usage)|weekly[ _-]*(limit|quota)|(额度|余额|用量).*(用完|不足|耗尽|上限)' <<< "$last"
}

# 最后的报错是不是模型那边临时出错
temporary() {
  tail -n 5 "$err" | grep -E '^dsh: [A-Z_]+: ' | tail -n 1 \
    | grep -qiE '^dsh: SERVER: 5[0-9][0-9]|upstream_error|\b50[234]\b|retry later|ECONNRESET|ETIMEDOUT|fetch failed|socket hang up|stream (ended|closed|error)'
}

unfinished() {
  # 最后几行停在工具调用上，就是没写完
  tail -n 3 "$part" | grep -q '^\[Called tool' && return 0
  [ "$ROLE" = review ] && ! grep -q '【检查写完】' "$part"
}

# 从标准输入读要说的话，跑一次；回答接到报告后面
ask() {
  "$dsh" --profile headless "$@" --approval-policy never - 2> >(tee "$err" >&2) | tee "$part"
  local code=$?
  sleep 1
  { echo; cat "$part"; } >> "$report"
  return "$code"
}

first() {
  {
    cat "$task"
    if [ "$ROLE" = review ]; then
      printf '\n\n---\n全部查完、最后的报告也写完以后，在报告最后单独写一行：【检查写完】。没查完不要写这一行。\n'
    fi
  } | ask "$@"
}
first "$@"
code=$?
patch="$(dirname "$task")/review.patch.yml"
if [ "$code" -ne 0 ] && [ "$ROLE" = review ] && tail -n 5 "$err" | grep -q 'model_not_found' && grep -q 'model: kimi-k3.2-flash$' "$patch"; then
  echo "::notice::找不到 Kimi K3.2 Flash，换成 Eco 从头来"
  sed -i 's/model: kimi-k3.2-flash$/model: kimi-k3.2-flash-eco/' "$patch"
  rm -rf "$DSH_HOME/sessions"
  printf '\n【换成了 Kimi K3.2 Flash Eco】\n' > "$report"
  first "$@"
  code=$?
fi

# 最早建的那个会话就是这次的（子代理的会话后建）
session=$(find "$DSH_HOME/sessions" -mindepth 2 -maxdepth 2 -name 'session-*' -printf '%B@ %f\n' | sort -n | head -n 1 | cut -d' ' -f2)

server_errors=0
for n in $(seq 1 40); do
  if [ "$code" -ne 0 ] && no_quota; then
    if [ -z "$spare" ]; then
      echo "::error::额度用完了，没有备用可以换"
      printf '\n\n【额度用完了，没有备用可以换，停在这里】\n' >> "$report"
      exit 1
    fi
    [ -n "$session" ] || exit 1
    export OPENDESIGN_KEY="$spare"
    spare=''
    server_errors=0
    echo "::notice::换了备用"
    printf '\n\n【换了备用】\n' >> "$report"
  elif [ "$code" -ne 0 ]; then
    server_errors=$((server_errors + 1))
    if [ -z "$session" ] || [ "$server_errors" -gt 5 ] || ! temporary; then exit 1; fi
    echo "::notice::模型那边临时出错，等一分钟再接着做（第 $server_errors 次）"
    sleep "${RETRY_WAIT:-60}"
  elif unfinished; then
    echo "::notice::没写完就停了，第 $n 次让它接着做"
  else
    exit 0
  fi
  {
    echo '你刚才停在半路了：可能是把工具调用写成了普通文字，工具没有运行，也可能是网络断了一下。请从停下的地方接着做，直接调用工具，不要把调用写成文字，也不要写 <thinking>。前面做完的不用重做。'
    if [ "$ROLE" = review ]; then
      echo '每查完一条就追加到仓库根目录的 检查报告.md。如果其实都查完了，就给出完整的最终报告，最后单独写一行：【检查写完】。'
    fi
  } | ask "$@" --session-id "$session"
  code=$?
done
[ "$code" -eq 0 ] || exit 1
unfinished && echo "::warning::接着做了 40 次还是没写完"
exit 0
