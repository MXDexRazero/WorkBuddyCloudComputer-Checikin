# WorkBuddyCloudComputer-Checikin

> WorkBuddy 每日积分全自动工具：每日签到 + 派猫猫出行 + 开启盲盒 + 连登奖励兑换 + 抽奖，支持作为 Skill 交给 Agent 自动创建定时任务。
>
> 灵感来源于 [Coco-katarina/workbuddy-checkin](https://github.com/Coco-katarina/workbuddy-checkin)。
>
> **关联关键词**：workbuddy、自动签到、工作伙伴、签到、skill

## 功能

- **每日签到**：自动领取 Buddy 加油站每日积分（100 积分/天，连续 7 天额外奖励），脚本幂等，已签到自动跳过。
- **派猫猫出行**：`arrived` 状态先领取旅行奖励；`idle` 且未达每日上限时自动读取地点并派出；`traveling` 只报告预计返回时间。
- **开启盲盒**：消耗能量开启 Buddy 盲盒（10 能量/次），猫猫在家且能量足够时按 `max_open_count` 自动开启并汇报获得的 Buddy 与稀有度。
- **连登奖励兑换**：自动查询连续登录活跃地图，兑换状态为 `available` 的 7d / 14d / 28d 档位，`locked` / `claimed` 跳过。
- **抽奖**：查询抽奖机会，抽奖模块开启且有机会时使用幂等 `client_token` 自动抽完。
- **新版登录态兼容**：支持 WorkBuddy 桌面端 `$wbEncrypted` 字段加密（`suite 1 / sym-v1`），自动从本机桌面端读取静态 at-rest 密钥解密，不硬编码令牌。
- **定时任务**：可选 09:00 / 12:00 / 15:00 / 18:00 / 21:00 多次触发，脚本天然幂等，适合交给 WorkBuddy 自动化或系统 cron。

## 目录结构

```
WorkBuddyCloudComputer-Checikin/
├── SKILL.md                     # Skill 规范与完整说明
├── README.md                    # 本文件
├── CHANGELOG.md
├── LICENSE
├── references/
│   └── dependencies.md
├── images/
└── scripts/
    ├── decrypt-token.js         # 读取/解密本机登录态（明文 + $wbEncrypted 字段）
    ├── checkin.sh               # 每日签到（macOS / Linux / Git Bash）
    ├── growth.js                # 派猫猫出行 / 开启盲盒 / 连登兑换 / 抽奖
    ├── daily.sh                 # 每日任务统一入口：签到 + 成长计划
    ├── checkin.ps1              # Windows 签到脚本
    ├── setup.sh                 # macOS / Linux 环境检查
    └── setup.ps1                # Windows 环境检查
```

## 环境要求

| 依赖 | 说明 |
|---|---|
| WorkBuddy 桌面端 | 已安装并登录（v5.3.8+；新版字段加密同样支持） |
| Node.js | 18+，推荐 20/22（`growth.js` 使用内置 `fetch`） |
| curl | macOS / Linux 自带，Windows Git Bash 自带 |
| python3 | 可选，`checkin.sh` 解析 JSON 使用 |
| Git | 安装/更新 Skill 时使用 |

> 登录态文件位置（脚本会自动探测）：
>
> - macOS：`~/Library/Application Support/CodeBuddyExtension/Data/Public/auth/workbuddy-desktop.info`
> - Windows：`%LOCALAPPDATA%\CodeBuddyExtension\Data\Public\auth\workbuddy-desktop.info`
> - Linux：`~/.local/share/CodeBuddyExtension/Data/Public/auth/workbuddy-desktop.info`（兼容 `~/.config/...` 回退）

## 安装方式

### 方式一：安装为 WorkBuddy Skill（推荐）

```bash
# macOS / Linux / Git Bash
git clone https://github.com/MXDexRazero/WorkBuddyCloudComputer-Checikin.git ~/.codebuddy/skills/workbuddy-checkin
cd ~/.codebuddy/skills/workbuddy-checkin
chmod +x scripts/*.sh scripts/growth.js scripts/decrypt-token.js
```

Windows 同样建议使用 Git Bash 执行以上命令；也可以直接下载本仓库压缩包，解压到 `%USERPROFILE%\.codebuddy\skills\workbuddy-checkin`。

安装后新开一个 WorkBuddy 对话，Skill 会被自动识别；也可以直接对 Agent 下达下面的一句话命令。

### 方式二：仅命令行使用

```bash
git clone https://github.com/MXDexRazero/WorkBuddyCloudComputer-Checikin.git
cd WorkBuddyCloudComputer-Checikin
chmod +x scripts/*.sh scripts/growth.js scripts/decrypt-token.js

# 先验证登录态是否能读取（不会打印 token 原文）
node scripts/decrypt-token.js 2>/dev/null | head -n 3 | cut -d: -f1

# 运行完整流程
bash scripts/daily.sh
```

## 在 Linux 沙箱中安装 WorkBuddy Desktop 并登录

> 适用场景：当前环境只有命令行 / 无桌面，需要让 Agent 在沙箱内安装 WorkBuddy 桌面端、完成登录，再运行签到脚本。

### 步骤 1：安装官方桌面端（.deb）

```bash
sudo apt-get update
sudo apt-get install -y curl ca-certificates
URL=$(curl -fsSL "https://www.workbuddy.cn/v2/update?platform=workbuddy-linux-x64-deb" \
  | python3 -c "import sys,json; print(json.load(sys.stdin)['url'])")
echo "$URL"
curl -fL "$URL" -o /tmp/workbuddy.deb
sudo apt-get install -y /tmp/workbuddy.deb
```

安装完成后确认：

```bash
ls -l /opt/WorkBuddy/workbuddy /usr/bin/workbuddy
```

### 步骤 2：无头环境启动应用

```bash
sudo apt-get install -y xvfb xdotool xclip
Xvfb :0 -screen 0 1440x900x24 -nolisten tcp &
DISPLAY=:0 /opt/WorkBuddy/workbuddy --no-sandbox --disable-gpu &
```

说明：
- 以 root 运行 Electron 必须加 `--no-sandbox`；虚拟显示下建议加 `--disable-gpu`；
- 等待 15–20 秒让登录页加载完成；如果窗口空白，可删除/备份 `~/.workbuddy/app` 缓存后重试；
- 确认进程和窗口：

```bash
pgrep -af '/opt/WorkBuddy/workbuddy'
DISPLAY=:0 xwininfo -root -tree | grep -i workbuddy | head -3
```

### 步骤 3：登录（二选一）

#### 方式 A：扫码登录（推荐 Agent 配合用户完成）

1. 在应用登录页点击 **Sign In**；
2. 在弹出的提示框中点击 **Copy Login Link**，登录链接会被写入剪贴板；
3. Agent 读取剪贴板并交给用户（或打开链接截图二维码给用户）：

```bash
# 读取登录链接（xclip 需要 DISPLAY=:0）
DISPLAY=:0 xclip -o -selection clipboard > /tmp/wb_login_url.txt
cat /tmp/wb_login_url.txt
```

4. 让用户在**自己的电脑浏览器**打开该链接，用微信扫描页面二维码并在手机上点「确认登录」；
5. 二维码有效期约 2 分钟，应用等待约 5 分钟；过期后重新点击 Sign In 生成新链接即可；
6. 登录成功后检查认证文件是否生成：

```bash
ls -la ~/.local/share/CodeBuddyExtension/Data/Public/auth/workbuddy-desktop.info
```

#### 方式 B：复用已登录电脑的认证文件（最省事，沙箱推荐）

如果本机（Windows / macOS）已经登录 WorkBuddy 桌面端，可直接复制该认证文件到沙箱：

- Windows：`%LOCALAPPDATA%\CodeBuddyExtension\Data\Public\auth\workbuddy-desktop.info`
- macOS：`~/Library/Application Support/CodeBuddyExtension/Data/Public/auth/workbuddy-desktop.info`

把文件上传到沙箱后放到 **Linux 实际使用路径**（注意不是 `~/.config`）：

```bash
mkdir -p ~/.local/share/CodeBuddyExtension/Data/Public/auth
cp /root/uploads/workbuddy-desktop.info \
  ~/.local/share/CodeBuddyExtension/Data/Public/auth/workbuddy-desktop.info
chmod 600 ~/.local/share/CodeBuddyExtension/Data/Public/auth/workbuddy-desktop.info
```

然后重新启动桌面端（先结束旧进程再启动）：

```bash
pkill -f '/opt/WorkBuddy/workbuddy' || true
DISPLAY=:0 /opt/WorkBuddy/workbuddy --no-sandbox --disable-gpu > /tmp/workbuddy.log 2>&1 &
```

等待约 15–20 秒，桌面端会直接进入已登录界面。新版桌面端 `workbuddy-desktop.info` 中的令牌是 `$wbEncrypted` 字段加密格式，本仓库 `scripts/decrypt-token.js` 已兼容解密，无需降级旧版。

### 步骤 4：验证登录态

```bash
cd ~/.codebuddy/skills/workbuddy-checkin
node scripts/decrypt-token.js 2>/dev/null | awk -F: '/^DECRYPT_RESULT:/{print "token_ok len=" length($2)}'
node scripts/decrypt-token.js 2>/dev/null | grep -E '^ACCOUNT_UID:'
```

看到 `token_ok len=...` 和 `ACCOUNT_UID:...` 即表示登录成功；随后可直接：

```bash
bash scripts/daily.sh
```

### 给 Agent 的一句话命令（沙箱安装 + 登录）

> 请在当前 Linux 沙箱中安装并登录 WorkBuddy 桌面端：从 `https://www.workbuddy.cn/v2/update?platform=workbuddy-linux-x64-deb` 获取官方 `.deb` 并用 apt 安装，启动 `Xvfb :0` 后运行 `/opt/WorkBuddy/workbuddy --no-sandbox --disable-gpu`；若我上传了 `workbuddy-desktop.info`，把它放到 `~/.local/share/CodeBuddyExtension/Data/Public/auth/` 并重启应用，否则在应用里点击 Sign In 复制登录链接发给我扫码；确认登录态文件生成后，在 `~/.codebuddy/skills/workbuddy-checkin` 运行 `bash scripts/daily.sh` 验证签到、派猫猫出行、开启盲盒、连登兑换和抽奖都能通过。

## 给 Agent 的一句话命令

将下面整句发给 WorkBuddy Agent，即可完成“安装并配置技能 + 实测一次 + 创建每日定时任务”：

> 请把 https://github.com/MXDexRazero/WorkBuddyCloudComputer-Checikin 克隆到 ~/.codebuddy/skills/workbuddy-checkin 并安装为 WorkBuddy 技能，实测一次每日签到、派猫猫出行、开启盲盒、连登奖励兑换和抽奖，然后创建每天 09:00、12:00、15:00、18:00、21:00 执行的定时任务。

如果技能已经安装，只需说：

> 请加载 ~/.codebuddy/skills/workbuddy-checkin/SKILL.md，帮我执行一次 WorkBuddy 每日积分任务（签到 + 派猫猫出行 + 开启盲盒 + 连登兑换 + 抽奖）并汇报结果。

## 使用方法

### 完整流程（推荐）

```bash
bash scripts/daily.sh
```

依次执行：
1. `checkin.sh`：查询今日签到状态，未签到则领取，已签到幂等跳过；
2. `growth.js`：猫猫旅行状态机（领奖）→ 开启盲盒（能量开 Buddy 盲盒）→ 派出旅行 → 连登兑换 → 抽奖。

### 单独运行

```bash
# 只签到
bash scripts/checkin.sh

# 只执行成长计划（猫猫出行 / 开启盲盒 / 连登兑换 / 抽奖）
node scripts/growth.js
```

### 定时任务

推荐每天 **09:00 / 12:00 / 15:00 / 18:00 / 21:00** 各触发一次 `bash scripts/daily.sh`：

- 09:00 领取前一天的旅行奖励，并可派出新一趟；
- 12:00 / 15:00 / 18:00 / 21:00 自动领取已到达的旅行奖励；到达后若当日仍可派出则继续派出；
- 连登档位解锁、抽奖次数到账后，会在后续触发中自动兑换/抽奖；能量攒够且猫猫在家时会自动开盲盒；
- 所有写操作都有服务端状态校验，重复触发不会重复领奖。

WorkBuddy 自动化任务可直接使用上面的“给 Agent 的一句话命令”创建；也可使用系统 cron（替换为实际路径）：

```cron
0 9,12,15,18,21 * * * /bin/bash /path/to/WorkBuddyCloudComputer-Checikin/scripts/daily.sh >> /path/to/checkin.log 2>&1
```

## 接口说明（简化）

| 功能 | 方法 | 路径 |
|---|---|---|
| 签到状态 | POST | `/v2/billing/meter/checkin-activity-status` |
| 每日签到 | POST | `/v2/billing/meter/daily-checkin` |
| 旅行状态 | GET | `/v2/activity/growth/buddy/travel/status` |
| 旅行配置/地点 | GET | `/v2/activity/growth/buddy/travel/config` |
| 领取旅行奖励 | POST | `/v2/activity/growth/buddy/travel/claim` |
| 派出旅行 | POST | `/v2/activity/growth/buddy/travel/depart` |
| 盲盒额度（能量/可开次数） | GET | `/v2/activity/growth/buddy/quota` |
| 开启 Buddy 盲盒 | POST | `/v2/activity/growth/buddy/open` |
| 连登兑换状态 | GET | `/v2/activity/growth/redeem/summary` |
| 连登兑换 | POST | `/v2/activity/growth/redeem` |
| 抽奖状态 | GET | `/v2/activity/growth/lottery/summary` |
| 抽奖 | POST | `/v2/activity/growth/lottery/draw` |

- 读接口走 `www.codebuddy.cn`，写接口走 `www.codebuddy.cn`（环境变量 `WORKBUDDY_GROWTH_DOMAIN` / `WORKBUDDY_GROWTH_WRITE_DOMAIN` 可覆盖）。
- 兑换、抽奖与开盲盒请求携带 UUID 形式的 `client_token`，保证幂等。
- 所有请求只使用本机登录态中的 `accessToken`、`X-User-Id`，不向任何第三方发送凭据。

## 安全说明

- **令牌不落盘、不回显、不写入日志**：`decrypt-token.js` 仅在内存中输出令牌给调用方管道消费。
- **严禁提交/分享令牌**：`workbuddy-desktop.info` 等同于你的账号密码，请勿上传到仓库或聊天工具。
- **脚本只访问 WorkBuddy 官方接口**：`copilot.tencent.com`、`www.codebuddy.cn`、`www.workbuddy.cn`。
- 定时任务只记录签到/旅行/盲盒/兑换/抽奖的结果（积分、天数、奖品、Buddy），不记录 token。

## 致谢

- 灵感来源于 [Coco-katarina/workbuddy-checkin](https://github.com/Coco-katarina/workbuddy-checkin)（原始 Skill 作者：cat-xierluo）。
- 成长计划接口（猫猫旅行 / 连登兑换 / 抽奖）参考 [MXDexRazero/workbuddy-checkin](https://github.com/MXDexRazero/workbuddy-checkin) 的公开实现与接口说明。

## License

MIT
