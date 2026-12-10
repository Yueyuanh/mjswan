# Pikachu XR 使用与调试说明

Pikachu XR 把皮卡丘机器人仿真放进头显：你可以用精灵球菜单控制机器人，
移动观察位置，也可以用手触碰、推动和抓起机器人。

本文面向 **Apple Vision Pro + Linux 电脑**，介绍局域网调试、日志保存和画面录制。
所有终端命令都从 `mjswan` 仓库根目录运行，另有说明的除外。

## 1. 分支与目录

| 名称 | 用途 |
| --- | --- |
| `pikachu_xr` | XR 开发分支，后续 WebXR 修改先放这里 |
| `gh/pikachu_xr` | XR 静态发布分支，保存构建好的网站文件 |
| `pikachu_site` | Pikachu 网站原有开发分支 |
| `gh/pikachu_site` | Pikachu 网站原有静态发布分支 |
| `pikachu/dist/` | 本地构建的网站，调试服务器从这里读取文件 |
| `pikachu/.cache/xr_tls/` | 本地 HTTPS 证书和私钥 |
| `pikachu/.cache/xr_logs/` | 从头显传回 Linux 的日志 |
| `pikachu/.cache/xr_release/` | 准备 XR 发布文件时使用的独立工作目录 |
| `pikachu/browser/xr_dev.mjs` | 使用 Vite 提供 HTTPS 前端热更新 |

`pikachu_xr` 从 `pikachu_site` 创建，`gh/pikachu_xr` 从 `gh/pikachu_site` 创建。
本地创建分支后，远程发布和托管平台切换仍需单独执行。

开始修改前查看当前分支：

```sh
git branch --show-current
```

输出应为 `pikachu_xr`。需要切换时运行 `git switch pikachu_xr`。

## 2. 准备与构建

需要 Vision Pro、Linux 电脑、同一个局域网，以及已经准备好的 Python 环境、
机器人模型、策略和皮肤资源。构建使用旁边的 `../mjlab_pikachu` 项目。
机器人版本和资源准备详见 [Pikachu 主说明](pikachu/README.md)。

如果 `pikachu/dist/` 已有可用的网站，可以直接启动下一节的调试服务。
修改前端代码后，重新构建：

```sh
env -u VIRTUAL_ENV PYTHONPATH=src:../mjlab_pikachu/src \
  uv run --project ../mjlab_pikachu --no-sync \
  python -m pikachu.browser.main --build-only
```

默认构建 V038 Pilot 和 V0375 两个版本。需要只构建一个版本时，
在命令末尾添加 `--version v038_pilot` 或 `--version v0375`。

## 3. 让 Vision Pro 连上 Linux

可以把 Linux 电脑理解成一个临时网站服务器，Vision Pro 用 Safari 打开这个网站。
WebXR 需要受信任的 HTTPS 连接。使用本节的局域网 IP 直连方案时，
先在头显上安装本地证书；使用带公开可信证书的 HTTPS 网站时，可以直接访问。

### 查找电脑的局域网地址

```sh
hostname -I
```

电脑可能显示多个地址。选择与头显所在 Wi-Fi 对应的地址。
本文使用 `192.168.0.28` 举例，操作时替换成电脑当前的局域网地址。
访客 Wi-Fi 的设备隔离功能可能阻止头显访问电脑。

### 安装本地证书

此前准备的证书位于 `pikachu/.cache/xr_tls/`，覆盖 `192.168.0.28`、
`127.0.0.1` 和 `localhost`。缓存目录中的文件只保存在当前电脑上。
新环境的证书生成命令见 [证书准备步骤](pikachu/doc/xr_debug.md#trusted-https)。

在一个终端中临时提供证书下载：

```sh
uv run --no-sync python -m pikachu.browser.xr_setup
```

然后在 Vision Pro 上完成以下三步。整个过程使用 Safari 和系统设置。

**第一步：下载证书描述文件。** Safari 地址栏只需输入 `192.168.0.28:8444`，
打开连接引导页，点击“安装调试证书”。弹出下载“配置描述文件”的提示时，选择“允许”。

**第二步：去系统设置安装。** 如果看到“已下载描述文件”或提示前往设置，
说明下载已经完成。离开 Safari，打开 Vision Pro 的“设置 → 已下载描述文件”，
点击“安装”，按提示输入设备密码并完成安装。
英文菜单为 **Settings → Profile Downloaded → Install**。
如果首页没有这个入口，进入 **Settings → General → VPN & Device Management**，
查找 **Pikachu XR Local Debug CA** 后选择 **Install**。

**第三步：开启证书信任。** 进入“设置 → 通用 → 关于本机 → 证书信任设置”，
找到 **Pikachu XR Local Debug CA**，开启完全信任。系统版本不同，菜单名称可能略有变化。
英文路径为 **Settings → General → About → Certificate Trust Settings**。

找不到“已下载描述文件”时，回到 Safari 的 `192.168.0.28:8444`，
重新点击“安装调试证书”并选择“允许”，随后立即打开设置安装。
下载后请在八分钟内安装，超时后系统会清除待安装的描述文件。
具体步骤也可参考 [Apple 的描述文件安装说明](https://support.apple.com/en-gb/102400)。

完成后，先按下一节启动 HTTPS 调试服务，再回到引导页，点击“打开 XR 调试网站”。
成功进入网站后，可在引导服务的终端按 `Ctrl+C` 关闭临时引导页。

引导服务会从当前公开证书生成安装描述文件，并设置 Safari 使用的文件类型。
它只提供引导页和公开证书安装文件，私钥保留在 Linux 上。
如果系统明确禁止下载或安装，请记录完整提示；受管理设备可能有安装限制。
电脑的局域网地址变化后，要为新地址重新签发服务器证书。
继续使用原有 CA 时，头显上已安装的 CA 可以保留。

### 启动 HTTPS 调试服务

```sh
uv run --no-sync python -m pikachu.browser.xr_debug \
  --cert pikachu/.cache/xr_tls/server.pem \
  --key pikachu/.cache/xr_tls/server-key.pem
```

保持这个终端运行，在 Vision Pro 的 Safari 中打开：

```text
https://192.168.0.28:8443
```

`8444` 用于临时下载证书，`8443` 用于实际运行和调试。
调试入口只需 HTTPS 地址和端口，日志会自动开启，无需手动输入查询参数。
手动输入 `8443` 的地址时请保留 `https://`，也可以从 `8444` 引导页点击进入。
使用 `8443` 静态入口时，修改 `xr_debug.js` 后刷新页面即可；修改网站前端源码后重新构建再刷新。

### 开发时使用热更新

调试 XR 功能时，可以使用 `8445` 热更新入口。保存前端代码后，Vite 会把改动传给浏览器。
它复用 `8443` 服务的机器人资源和日志接收功能，使用同一套 HTTPS 证书。

先保持上一节的 `8443` 服务运行，再打开另一个终端。

启动命令可以重复运行：同一仓库、资源目录和后端端口的服务已经运行时，
终端会显示 `XR hot-update service is already running` 和访问地址，然后正常结束。
原来的热更新服务继续运行，保存源码仍会自动更新。
如果端口由其他服务占用，或已有服务配置不同，命令会显示简短的占用提示。
需要检查时运行 `ss -ltnp '( sport = :8445 )'`。启动命令为：

```sh
src/mjswan/template/.nodeenv/bin/node pikachu/browser/xr_dev.mjs
```

在 Vision Pro 的 Safari 中打开：

```text
https://192.168.0.28:8445
```

| 修改内容 | 在头显上如何生效 |
| --- | --- |
| `template/src/` 中的样式、界面、XR 菜单和交互代码 | 保存后自动更新，按模块情况进行热替换或刷新 |
| XR 引擎、手部追踪等底层代码 | 更新可能重建仿真或刷新页面，随后需要重新进入 XR |
| `pikachu/browser/xr_debug.js` | 手动刷新网页 |
| `pikachu/browser/gate*.ts`、Python 构建配置、机器人和策略资源 | 按构建流程更新静态资源，再刷新；新增项目后重启热更新服务 |
| Python 调试服务、热更新启动脚本 | 重启对应服务 |

调试中保存 XR 交互代码前，先放下抓住的机器人并退出 XR，更新完成后再进入。
热更新会话中的操作、报错和录屏时间标记继续写入 `pikachu/.cache/xr_logs/`。
本机的文件监听额度已满，热更新入口使用每 300 毫秒检查文件变化的方式监听源码。

`8443` 用于检查构建后的版本，`8445` 用于修改前端时调试。准备发布时仍需重新构建网站。

### 加载速度

想尽快打开并体验时，使用 `https://192.168.0.28:8443`。这个入口使用打包后的文件；
`8445` 会加载开发模块，方便保存代码后立即查看变化。

网站会同时下载当前所选的场景、策略和皮卡丘外观，并提前下载策略运行库。
其余场景、动作和天空照片按使用情况加载。
本地服务会压缩运行库、脚本和配置文件，已经压缩过的场景包和照片直接发送。
刷新时，浏览器会询问文件有没有变化；内容没变就复用本地文件，有更新就重新下载。
入口页面和日志始终实时获取，热更新继续使用原来的方式。

修改 `xr_debug.py` 后，需要重启 `8443` 服务才能启用服务端优化。
证书已受信任时，浏览器可以正常使用缓存；仍有证书警告时，部分浏览器会跳过缓存。

在 Linux 桌面 Chrome 中，模拟 20 Mbps 下载速度和 40 ms 延迟，三次首次打开的平均耗时
从约 19.6 秒降到 11.7 秒，下载量从约 34.6 MB 降到 16.9 MB。
计时到场景与策略就绪为止；Vision Pro 的实际耗时会随设备和 Wi-Fi 状态变化。

## 4. 在头显中操作

网站检测到 VR 支持后，会展开 WebXR 设置、启用可用的手部追踪，并显示中文教程。
点击 **Enter VR** 进入。界面提供哪些 XR 模式，由设备和浏览器的实际支持情况决定。

进入后，抬起左手，让**左手手背朝向自己**，手背上会出现一个小精灵球。
用右手点击小球展开菜单，点击中央按钮收起。菜单跟随左手，正前方没有固定悬浮面板。
翻到掌心时菜单隐藏，再把手背翻回来，菜单会恢复成小精灵球，点击后展开。
放下左手或丢失左手追踪时，菜单会离开视野或隐藏；按住的移动指令会随隐藏释放。
用右手食指触碰按钮，或看着按钮并用右手捏合。触碰或捏合期间菜单会暂时稳定，方便操作。

| 操作 | 效果 |
| --- | --- |
| 按住方向按钮 | 持续移动，松开后停止 |
| `Stop` | 清除移动输入 |
| 点击菜单页名 | 在 `Robot`、`View`、`Actions`、`Sky 1/2` 和 `Sky 2/2` 之间切换 |
| 点击菜单中央的圆形按钮 | 折叠成小精灵球，释放手动移动；自动捡球继续 |
| 点击折叠后的精灵球 | 重新展开菜单 |
| `Hold Exit` | 持续按住一秒，退出 XR |

各菜单页分别负责：

| 页面 | 功能 |
| --- | --- |
| `Robot` | 前后移动、左右平移、转向、切换 `Biped` 和 `Crawl` |
| `View` | 移动虚拟观察位置，也提供 `Near robot` 和 `Reset` |
| `Actions` | 回到机器人附近、调整观察高度、切换皮肤显示、重置、退出 |
| `Sky 1/2` | 纯黑背景与七套 Field 天空背景 |
| `Sky 2/2` | Miramar 天空背景 |

`Skin view` 会切换并排显示、仅皮肤、Xray 和仅机器人。
进入 XR 时，皮肤会与机器人对齐；退出后恢复桌面显示方式。
视角移动改变虚拟观察位置，头显的房间边界仍由系统管理。

### 更换天空背景

天空背景与 `mjlab.sim2sim_gate --v038` 使用同一套照片，默认纯黑。
点击页名切换到 `Sky`，直接选择需要的场景：
`FishPond`、`Footballfield`、`Footballfield2`、`Meadow`、
`Sorsele`、`Sorsele2`、`Sorsele3` 或 `Miramar`。选择 `Black` 恢复纯黑。
桌面侧栏的 **Skybox → Background** 也可选择同样的背景，与 XR 菜单共用当前选择。

选择照片时，天空和地面会一起切换，地面使用同一张全景照片连续投影，并保留机器人阴影。
选择 **Black** 恢复纯黑背景和蓝色棋盘格。地形高度、摩擦力、灯光和机器人策略保持原设置。
在透视 AR 会话中，照片背景和地面会隐藏，让头显显示真实房间；离开后恢复所选场景。
全部照片和原作者授权说明保存在 `pikachu/skybox/`，随网站一起打包，可在局域网加载。
来源及重新同步命令见 [天空盒素材说明](pikachu/skybox/README.md)。

### 推动与抓取机器人

先关闭 **Enable Reference**，让物理仿真继续运行。参考动作播放会暂停物理和策略推理。

1. 用手碰到机器人的躯干，可以推动它。
2. 保持接触并捏合，抓住机器人。
3. 移动手或抬手，带动机器人。
4. 松开捏合，放下机器人。

手部追踪丢失时会释放抓取，重新定位视角前也会释放抓取。
接触位置由机器人的物理碰撞形状决定，皮肤外观可能与碰撞形状存在差异。

### 抛精灵球，让皮卡丘捡回来

素材使用仓库中的 `assets/pokeball/`，球直径约 9 厘米。先关闭 **Enable Reference**，
让机器人保持正常仿真，再把右手放在头显能看清的位置。

1. 先张开右手，再让**右手大拇指指尖碰中指指尖**，保持约 0.15 秒。球会放在掌心中央，跟随手掌朝向转动。
2. 持球时，皮卡丘会缓慢转头看球。追踪范围同时受关节限位和站立平衡范围约束。
3. 保持两指接触，向外挥手，再松开两指。系统会参考松手前约 0.18 秒内的横向挥手速度，允许先减速再松手。挥动距离至少约 6 厘米，横向速度达到约 0.65 米/秒后才能抛出；慢慢张手、只上下甩或轻微抖动会继续持球。
4. 球沿黄色抛物线飞行，落点距离主人约 1 至 4.7 米。有效的轻甩会获得少量助力，让球离开手边。落点过近或路线不安全时，球留在掌心，手指会闪红色。落地时弹起约 9 厘米并出现光圈，弹跳保持在同一个落点附近。
5. 蓝色路线出现后，机器人自动转向、行走，接近球时减速。停稳后，球通过拾取动画升到机器人**头顶上方**，悬浮着跟随返回。使用皮卡丘外观时，球心至少高出耳朵顶部约 18 厘米。
6. 机器人沿接近你的方向返回，目标距离约 0.55 米，通常在距你约 0.6 至 0.7 米处停稳。转头查看别处时，返回目标保持固定；你走动超过约 10 厘米后，目标会更新。机器人面对你并停稳约 0.4 秒后，头顶的球会出现绿色光圈和 **Take ball** 提示。看着球并捏合点击，或用食指触碰球，球就会回到你的右手。

如果球没抛出去，可以先用左手离开球一点，再碰一下球，将它收起。重新张开右手，再用拇指碰中指即可召唤。
左手碰球收起只作用于右手持球阶段；球飞出或机器人捡球时保持原流程。

把右手手背朝向自己并看向它，手指旁会短暂显示小标签：食指 **Select**、中指 **Ball / Throw**、
无名指 **Reset view**、小指 **Reset**。约 2 秒后自动消失，移开视线后再看回来可以再次查看。

右手拇指、中指、无名指和小指指尖的小球还会显示手势状态：
**黄色与逐渐填满的圆环**表示正在保持接触，**绿色**表示已准备好或操作已触发，
**红色短闪**表示本次抛球未通过，球仍在掌心。标签消失后，指尖提示仍然有效。

双足 **Biped** 和四足 **Crawl** 都支持完整捡球流程，开始前先切到需要的姿态。
送球时，如果你走开或机器人转向别处，接球提示会收起，机器人重新靠近并调整朝向。

右手手势如下。小指和无名指操作请只接触指定手指，其余手指张开：

| 右手手势 | 效果 |
| --- | --- |
| 拇指碰中指约 0.15 秒 | 召唤、持住精灵球；挥手并松开后抛出 |
| 拇指碰小指约 0.6 秒 | **Reset**，重置仿真，清除当前球和捡球流程 |
| 拇指碰无名指约 0.6 秒 | **Reset view**，重新定位到机器人附近，捡球继续 |

重置手势每次接触只触发一次，松开后才能再次触发。手部追踪恢复后，先张手再做手势。

拾取使用靠近后吸附的互动动画，行走由现有策略完成。球使用受控抛物线和弹跳，
支持连续、平缓地面上的路线；遇到陡坎或缺失地面会停止。当前没有绕障规划和学出来的抓球动作。

打开、收起、翻页、切换天空、切换皮肤和移动视角，会保留当前捡球流程。
点击 **Stop**、手动驾驶或修改速度、切换姿态、重置或退出 XR，会取消当前捡球流程。
Stop 或手动接管时，球会留在地面；重新张开右手，再用拇指碰中指即可召回手中。
机器人摔倒、路线受阻或长时间没有接近目标时也会停下。无名指或小指短暂丢失追踪时，球仍跟随掌心。
掌心追踪丢失时会隐藏球，超过 1 秒会取消持球；恢复后重新张手并做手势。
普通视角移动会保留持球，瞬移或重新定位后需重新张手准备抛球，视角移动本身不会产生抛球速度。

调试日志会记录 `pikachu-fetch-state`，包括 `held`、`flying`、`chasing`、`pickup`、
`returning`、`aligning`（对齐并停稳）、`handoff` 和取消原因，方便对照录屏定位卡在哪一步。

## 5. 自动保存日志

通过 HTTPS 调试服务打开网站后，页面左下角会显示日志状态。
每次重新加载页面，都会创建一个新的会话编号和对应的 `.jsonl` 文件。
JSONL 可以理解为“每一行保存一条记录”的文本日志。

| 页面状态 | 含义 |
| --- | --- |
| `XR logs` 后的编号 | 当前会话编号的前八位，用于查找日志文件 |
| `queued` | 还在等待发送的记录数 |
| `dropped` | 缓存装满后丢弃的记录数 |
| `upload failed` | 最近一次发送失败，采集器会继续重试 |

日志默认保存到：

```text
pikachu/.cache/xr_logs/<完整会话编号>.jsonl
```

记录内容包括启动信息、构建时间、网页报错、可用的控制台输出、XR 模式支持情况、
进入和退出 XR、选择与捏合相关事件、姿态切换进度，以及头部位置和朝向。
手腕与食指尖记录追踪是否可用；头部和手部追踪状态每秒采样两次。

在 Linux 上实时查看某次会话：

```sh
ls -lt pikachu/.cache/xr_logs/
tail -f pikachu/.cache/xr_logs/<完整会话编号>.jsonl
```

断网时最多暂存 512 条记录。页面关闭或崩溃时，尚未上传的记录可能丢失，
已经写入 Linux 的日志会保留。网络重试也可能产生重复序号。
正式构建可能移除部分 `console` 调用，运行时报错和采集器自己的 XR 记录仍会保存。

## 6. 录制画面并与日志对齐

日志采集器保存操作与追踪记录。画面使用 Vision Pro 系统的“录制我的视图”功能保存。
视频先保存在头显上，随后手动传到 Linux。

1. 打开 Vision Pro 控制中心，开始“录制我的视图”。
2. 回到网页，点击 **Mark video sync**。按钮显示的 UTC 时间会同时出现在录屏和日志中。
3. 进入 XR，复现问题。一次录制尽量围绕一个问题展开。
4. 退出 XR，可再点一次时间标记，等待 `queued` 变为 `0`。
5. 停止系统录制，把视频与本次会话日志放在一起。

例如，视频拍到点击标记后约十秒发生菜单抖动，就从日志的 `video.sync` 记录开始，
向后查看约十秒的追踪状态和输入事件。标记使用 UTC，换算为北京时间时加八小时。

透视房间画面由头显系统合成，实际录制内容取决于 XR 模式和系统录制规则。
网页采集器没有透视摄像头视频录制功能。先录十秒左右的短片，
检查是否包含需要的机器人、手部和房间画面，再开始较长的调试。

保存问题材料时，建议一起记录机器人版本、具体操作、预期效果、实际效果和视频时间点。

## 7. 常见问题

| 现象 | 建议检查 |
| --- | --- |
| 头显打不开网站 | 确认 HTTPS 服务运行，输入 `https://192.168.0.28:8443`；检查同一局域网、防火墙、证书信任和 Wi-Fi 设备隔离 |
| 出现证书提示 | 确认已安装 CA 并开启完全信任；检查证书覆盖的 IP 是否与访问地址一致 |
| 提示“已下载描述文件”或要求前往设置 | 下载已完成，打开“设置 → 已下载描述文件 → 安装”，随后开启证书完全信任 |
| 设置里找不到“已下载描述文件” | 回到 `192.168.0.28:8444` 重新点击安装按钮并允许下载，在八分钟内前往设置安装 |
| 系统明确禁止下载或安装 | 记录弹窗完整文字，检查设备是否存在描述文件安装限制 |
| 没有进入 XR 的按钮 | 检查 HTTPS 和设备权限；查看日志的 `xr.support` 与 `xr.request.error` |
| 找不到菜单 | 抬起左手，让手背朝向自己，点击手背上的小精灵球；确认已进入 XR、手部追踪开启且左手被头显看见 |
| 天空背景加载失败 | 检查 `8443` 是否运行、`pikachu/dist/skybox/` 是否包含照片，以及 `Skybox` 区域的状态文字 |
| 按钮或抓取突然松开 | 查看是否发生追踪丢失、输入源变化或 XR 可见性变化 |
| 机器人推不动 | 关闭 `Enable Reference`，确认物理运行，再触碰机器人躯干 |
| 落地后整个仿真卡住，日志出现 `Cannot enlarge memory` | 刷新整个页面加载修复版本，再进入 XR；内存耗尽的旧会话需要重新加载。当前版本会释放手部碰撞检查中的接触表，避免持续占用仿真内存 |
| 改了代码，页面仍是旧效果 | 重新构建 `pikachu/dist/`，再刷新头显页面 |
| 找不到刚才的日志 | 用页面左下角编号匹配文件名；检查 `queued` 和 `upload failed` |
| 视频里缺少透视房间 | 检查系统录制结果和 XR 模式；日志的 `xr.start` 会记录混合模式 |
| 提示端口被占用 | 检查是否已经启动服务，或用 `--port 8445` 换端口并修改访问地址 |
| 热更新显示 `already running` | 已有同一套热更新服务，直接打开显示的地址 |
| 热更新提示端口占用或服务无法验证 | 用 `ss -ltnp '( sport = :8445 )'` 检查；确认已有服务配置和证书，或用 `--port 8448` 启动其他端口；`8446` 留给图片预览，`8447` 留给动作同步 |

## GitHub Pages

XR 网站仓库使用 `Yueyuanh/pikachu_xr`，发布分支为 `gh/pikachu_xr`，目录选择根目录 `/`。
公开访问地址为 `https://yueyuanh.github.io/pikachu_xr/`，Pages 自动提供 HTTPS，头显无需安装局域网证书。

GitHub Pages 提供静态网页。需要采集头显日志、对齐录屏时间或热更新时，继续使用本机 `8443` / `8445` 调试入口。
后续更新先准备 `gh/pikachu_xr` 发布目录，通过 `/pikachu_xr/` 路径的资源与浏览器启动检查，再推送该分支。
Pages 的发布来源始终保持 `gh/pikachu_xr` 和 `/`。

### 电脑动作同步，端口 8447

电脑打开 **<https://localhost:8447>**，同一局域网的其他电脑打开 **<https://192.168.0.28:8447>**。
头显保持原来的 `8443` 或 `8445` 页面，刷新后再进入 XR。

此页面通过 WebSocket 接收姿态数据，电脑加载同一套模型和皮肤，显示机器人、精灵球、
落地点、轨迹、送球提示及天空。跟随模式采用头显左眼的位置、转向和视野范围，画面按比例留边。
点击“切换自由观察”后，可用鼠标从旁边旋转、缩放查看动作；再次点击可恢复跟随。
这里绘制虚拟场景，真实房间背景由头显系统管理。

电脑端保持暂停，只更新姿态，不运行控制策略。数据发送上限约每秒 30 次，慢网络下丢弃旧数据，
断开后保留最后姿态并提示等待恢复。首次打开会下载场景和皮肤，之后只传动作数据。
关闭所有 `8447` 预览页后，头显停止发送姿态。测试此模式时可关闭 `8446`，减少头显截图工作。
手部菜单、手指标签和按压进度尚未接入这个动作同步页面。

在项目根目录启动独立服务，复用现有证书：

```bash
env -u VIRTUAL_ENV uv run --project ../mjlab_pikachu --no-sync python -m pikachu.browser.xr_sync
```

该命令使用旁边 `mjlab_pikachu` 环境中已有的 `websockets`，无需改动依赖锁文件。
`8443` 的数据和日志服务、`8445` 热更新服务继续按原方式使用。

### 电脑图片预览，端口 8446

启动 `pikachu.browser.xr_debug` 时，会同时开启本地预览服务，无需另外安装软件。
在 Linux 电脑浏览器打开：

```text
http://localhost:8446
```

同一局域网内的其他电脑可打开 `http://192.168.0.28:8446`。
Vision Pro 保持原来的 `https://192.168.0.28:8443` 或 `https://192.168.0.28:8445` 页面，
刷新一次以加载预览功能。电脑预览页打开后会自动接收画面。

预览显示头显中同一场仿真的机器人动作、球、手部提示和天空。
进入 XR 后采用左眼的视角，跟随头部转动、移动和 Reset view 后的位置；
预览页右上角显示“XR 左眼”。显示“桌面视角”时，当前收到的是网页场景相机的画面。
传输上限约 8 帧/秒、最长边 640 像素，慢网络下会跳过旧帧。
快速转头时，电脑画面会有短暂延迟；静止后应与头显左眼看到的虚拟物体位置一致。
关闭电脑预览页后，头显停止截图和上传；预览断开不会停止仿真或捡球。
同时打开多个网页时，活跃 XR 会话的画面优先。画面只在内存中保留最新一张。

这里同步的是虚拟场景。真实房间透视视频由 visionOS 合成，Safari 页面无法直接读取；
Apple 为原生应用提供的透视录屏能力需要专用权限，见
[Apple 的透视录屏说明](https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.developer.screen-capture.include-passthrough)。

修改调试服务后请重启 `8443` 服务。若需要关闭预览端口，启动时增加 `--mirror-port 0`；
若 `8446` 被占用，可用 `--mirror-port 8448` 修改预览端口；`8447` 留给动作同步。

## 8. 验证与发布

改动日志采集或发布准备工具时，运行对应的定向检查：

```sh
uv run --no-sync pytest pikachu/tests/test_xr_debug.py pikachu/tests/test_xr_mirror.py pikachu/tests/test_build_release.py -q
src/mjswan/template/.nodeenv/bin/node pikachu/tests/test_xr_debug.mjs
src/mjswan/template/.nodeenv/bin/node pikachu/tests/test_xr_dev.mjs
src/mjswan/template/.nodeenv/bin/node pikachu/tests/test_xr_dev_start.mjs
src/mjswan/template/.nodeenv/bin/node pikachu/tests/test_browser_loading.mjs
src/mjswan/template/.nodeenv/bin/node pikachu/tests/test_browser_xr_mirror.mjs
src/mjswan/template/.nodeenv/bin/node pikachu/tests/test_browser_xr_skybox.mjs
src/mjswan/template/.nodeenv/bin/node pikachu/tests/test_browser_xr_throw.mjs
src/mjswan/template/.nodeenv/bin/node pikachu/tests/test_browser_xr_fetch.mjs
PIKACHU_TEST_POSTURE=crawl src/mjswan/template/.nodeenv/bin/node pikachu/tests/test_browser_xr_fetch.mjs
PIKACHU_TEST_POSTURE=crawl PIKACHU_TEST_SCENE=crawl src/mjswan/template/.nodeenv/bin/node pikachu/tests/test_browser_xr_fetch.mjs
```

Node 检查需要先启动 `8443` 端口的 HTTPS 调试服务，使用模拟 XR 输入检查日志、
时间标记与发送重试。头显上的手势、菜单位置、舒适度和录屏效果还需要实机检查。
本次日志工具的定向检查、浏览器采集验证和网站启动检查已经通过。
已有 XR 交互验证范围见 [XR 验证记录](pikachu/doc/xr_interaction_validation_20261203.md)。
热更新检查需要 `8443` 和 `8445` 都在运行，会验证网站启动、CSS/JavaScript 自动更新、
页面保留和日志回传。检查使用独立的临时探针文件，结束时自动删除。

本地确认后，准备 XR 静态发布文件：

```sh
uv run --no-sync python -m pikachu.browser.build_release --branch gh/pikachu_xr
```

命令会把 `pikachu/dist/` 中的网站复制到 `pikachu/.cache/xr_release/`，
保留托管配置。工具遇到发布目录有未提交修改时会停止。
必须传入 `--branch gh/pikachu_xr`；省略该参数时，默认目标为 `gh/pikachu_site`。
准备操作完成后，提交、推送和托管平台配置按发布流程另行执行。

本地日志、私钥和调试采集器保留在源码与缓存中，静态发布文件来自 `pikachu/dist/`。
更换策略时遵循 [ONNX 发布验证要求](pikachu/README.md#onnx-promotion)。

## 9. 修改代码时查哪里

| 路径 | 内容 |
| --- | --- |
| `pikachu/browser/xr_debug.py` | HTTPS 服务与日志接收 |
| `pikachu/browser/xr_mirror.py`、`xr_mirror.html` | 8446 实时预览服务与电脑页面 |
| `pikachu/browser/xr_sync.py` | 8447 WebSocket 姿态转发与电脑动作预览入口 |
| `pikachu/browser/xr_setup.py` | 简短连接引导页与证书描述文件下载 |
| `pikachu/browser/xr_dev.mjs` | HTTPS 热更新入口，连接 Vite、现有资源和日志服务 |
| `pikachu/browser/xr_debug.js` | 浏览器日志采集和视频时间标记 |
| `src/mjswan/template/src/teleop/xrTeleop.ts` | XR 菜单如何控制机器人与更换天空 |
| `src/mjswan/template/src/teleop/xrPages.ts` | 菜单页面与按钮 |
| `src/mjswan/template/src/teleop/xrGuide.ts` | 中文空间操作提示 |
| `src/mjswan/template/src/core/xr/` | XR 会话、手部追踪、精灵球菜单和透视显示 |
| `src/mjswan/template/src/core/xr/pokeball.ts` | 精灵球菜单的红白外观 |
| `src/mjswan/template/src/core/xr/wristPose.ts` | 左手手背位置、朝向与掌心隐藏判断 |
| `src/mjswan/template/src/core/xr/fetchTool.ts` | 持球、抛球、追球、拾取、返回和交接流程 |
| `src/mjswan/template/src/core/xr/fetchMotion.ts` | 手势判定、抛物线、距离限制和行走速度 |
| `src/mjswan/template/src/teleop/pokeballFetch.ts` | 精灵球素材加载、机器人控制和人工接管 |
| `src/mjswan/template/src/teleop/xrMirror.ts` | 按需捕获并上传虚拟场景画面 |
| `src/mjswan/template/src/core/xr/viewCapture.ts` | 独立渲染左眼视角并恢复 XR 渲染状态 |
| `src/mjswan/template/src/teleop/xrSync.ts`、`xrSyncViewer.ts` | 发送姿态，电脑端暂停仿真并绘制同步场景 |
| `assets/pokeball/` | 精灵球 OBJ、贴图与原始 MuJoCo 素材 |
| `src/mjswan/template/src/core/scene/background.ts` | 背景纹理加载、切换和释放 |
| `src/mjswan/template/src/core/scene/photoGround.ts` | 照片地面投影、阴影和原地面恢复 |
| `pikachu/skybox/` | 八套天空背景、目录与授权说明 |
| `pikachu/browser/sync_skyboxes.py` | 复用原生转换方法同步天空背景 |
| `pikachu/browser/build_release.py` | 准备静态发布目录 |

修改前先阅读 [前端开发约定](context/frontend.md)，
发布相关修改同时参考 [CI 与发布约定](context/ci.md)。
