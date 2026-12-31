#!/bin/bash
# WorkBuddy 每日任务入口：每日签到 + 猫猫旅行 + 开启盲盒 + 连登奖励兑换 + 抽奖
# 幂等：可一天多次触发；已完成的步骤会自动跳过。
set -u
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"

echo "===== 每日签到 ====="
bash "$SCRIPT_DIR/checkin.sh"
CHECK_RC=$?

echo "===== 成长计划（旅行/盲盒/连登/抽奖）====="
if [ "$CHECK_RC" -eq 0 ]; then
  node "$SCRIPT_DIR/growth.js"
  GROWTH_RC=$?
else
  echo "签到步骤失败（退出码 $CHECK_RC），跳过成长计划"
  GROWTH_RC=$CHECK_RC
fi

if [ "$CHECK_RC" -eq 0 ] && [ "$GROWTH_RC" -eq 0 ]; then
  echo "===== 全部完成 ====="
  exit 0
fi
echo "===== 部分步骤失败（签到=$CHECK_RC，成长=$GROWTH_RC）====="
exit 1
