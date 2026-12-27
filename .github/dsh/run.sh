#!/usr/bin/env bash
# 执行一次任务。模型有时把工具调用写成了普通文字，DSH 就当它答完了，活只干了一点。
# 所以没写完就接着同一次对话让它继续：检查要看到「【检查写完】」，写代码只看是不是停在工具调用上。
# 用法：run.sh <dsh 程序> <报告文件> <任务文件> [dsh 的其他参数…]；ROLE=review 或 write
set -o pipefail
dsh=$1 report=$2 task=$3
shift 3
part="$report.part"
: > "$report"

unfinished() {
  # 最后几行停在工具调用上，就是没写完
  tail -n 3 "$part" | grep -q '^\[Called tool' && return 0
  [ "$ROLE" = review ] && ! grep -q '【检查写完】' "$part"
}

{
  cat "$task"
  if [ "$ROLE" = review ]; then
    printf '\n\n---\n全部查完、最后的报告也写完以后，在报告最后单独写一行：【检查写完】。没查完不要写这一行。\n'
  fi
} | "$dsh" --profile headless "$@" --approval-policy never - | tee "$part" || { cat "$part" >> "$report"; exit 1; }
cat "$part" >> "$report"

# 最早建的那个会话就是这次的（子代理的会话后建）
session=$(find "$DSH_HOME/sessions" -mindepth 2 -maxdepth 2 -name 'session-*' -printf '%B@ %f\n' | sort -n | head -n 1 | cut -d' ' -f2)

for n in 1 2 3 4 5 6 7 8; do
  unfinished || exit 0
  echo "::notice::没写完就停了，第 $n 次让它接着做"
  {
    echo '你刚才停在半路了：把工具调用写成了普通文字，工具没有运行。请从停下的地方接着做，直接调用工具，不要把调用写成文字。前面做完的不用重做。'
    if [ "$ROLE" = review ]; then
      echo '每查完一条就追加到仓库根目录的 检查报告.md。如果其实都查完了，就给出完整的最终报告，最后单独写一行：【检查写完】。'
    fi
  } | "$dsh" --profile headless "$@" --session-id "$session" --approval-policy never - | tee "$part" || { cat "$part" >> "$report"; exit 1; }
  { echo; cat "$part"; } >> "$report"
done
unfinished && echo "::warning::接着做了 8 次还是没写完"
exit 0
