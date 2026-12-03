# VIBE MOTO

[English](#english) | [简体中文](#简体中文)

**Play Online / 在线试玩:** **https://bestk.github.io/vibe-moto/**
Private Room / 自定义房间: `https://bestk.github.io/vibe-moto/?room=<name>`

---

## English

Cel-shaded open-world 3D multiplayer Road Rash on a 2400m cyclic Chinese national highway — featuring instant **HD Cel-Shaded ↔ Retro Pixel** switching, **Bike Garage Upgrades**, **11 Highway Melee Weapons**, **10 GLSL Fantasy Skills**, **Co-op Relic Defense Roguelite**, and **On-Foot Voxel Building with Roadside Passive Income**. Built with Three.js, a zero-dependency native WebSocket MQTT 3.1.1 client, and an optional Go persistence server.

### Screenshots

![Enraged Meituan delivery rider pursuit and blasted overloaded cargo truck scattering crates](docs/screenshots/delivery-rage-truck-blast.png)

| Chinese Gas Station (`中国加油`) & Delivery Riders | Overloaded Tarp Freight Truck & `国道饭店` Diner |
| :---: | :---: |
| ![Chinese gas station canopy, 24H store, delivery riders and crossing dog alert](docs/screenshots/china-gas-station.png) | ![Overloaded tarp cargo truck closeup and roadside Chinese diner ahead](docs/screenshots/china-truck-diner.png) |
| **Mobile Dual Joysticks, Pixel Icons & Wide Standings** | **Room Lobby, Password Rooms & Live `EN / 中` i18n** |
| ![Mobile landscape dual virtual joysticks, pixel SVG icons and expanded standings](docs/screenshots/mobile-dual-joysticks.png) | ![In-game Room Lobby modal with password protection and live English i18n](docs/screenshots/room-lobby-password.png) |
| **Instant-Play Highway & Pixel Avatars** | **EMQX 5m Pack Spawn & Custom Avatar Sync** |
| ![Instant-play HD-pixel highway with code-generated pixel avatars](docs/screenshots/gameplay-avatars.png) | ![Dual-client EMQX 5m pack spawn with synced custom avatar](docs/screenshots/multiplayer-5m-spawn.png) |

### Features

- **Zelda Cel-Shaded Open World ↔ Retro Pixel Toggle (`P`)** — Switch live between cel-shaded 3D visuals (volumetric wind-swept grass, cloud shadows, metallic car lacquer with smoked glass, dynamic high-speed FOV + Mach exhaust flames + radial speed lines, and 5 deterministic weather modes) and classic crisp pixel-art arcade mode.
- **Bike Garage Upgrades (`B` → Garage)** — Spend earned coins on 4 permanent vehicle upgrades (Lv.0 → Lv.3, synced with the Go backend or persisted locally for guests):
  - 🔥 **Turbo Engine** (`+6%` top speed / `+8%` acceleration per level + boosted exhaust flames)
  - ⚡ **Nitro Tank** (`-14%` drain / `+18%` regen per level)
  - 🛡️ **Crash Guard** (`+25` Max HP / `-15%` damage taken / `-15%` wipeout recovery + visible 3D side crash bars)
  - 🏍️ **Racing Tires** (`+10%` grip / `+12%` off-road speed / weather slip resistance)
- **11 Highway Melee Weapons (4 Starter + 7 Unlockable)** — Start with **Fist**, **Spiked Bat**, **Steel Chain**, and **Magic Wand**. Unlock gear in `B` → Garage and switch weapons with `Tab`, riding or on foot:
  - **Shandong Scallion** (`4.15m` longest reach, `0.31s` fast whip)
  - **Folding Stool** (`44` DMG, `19.5` side knockback)
  - **Cast-Iron Frying Pan** (`42` DMG, metallic clang, `+6` bonus N2O on hit)
  - **Insulated Delivery Box** (`52` highest burst DMG)
  - **Feather Duster** (`160` coins; fast `0.26s` cooldown)
  - **Soup Ladle** (`280` coins; `40` DMG with a steel clang)
  - **Palm Fan** (`240` coins; `17.5` side knockback)
- **10 GLSL Skills & Nitro-Melee Combat Loop (`1–9/0`, `F`, Middle-Click)** — Cast 10 custom-shader abilities (Rift Sever, Solar Phoenix, Gravity Singularity, Worldroot Bloom, Frost Lance, Storm Lance, Cinder Fall, Nova Beam, Voltaic Snare, Glacial Crown). On the highway, casting skills consumes Nitro so close-quarters melee hits, near misses, and wheelie slams fuel your ultimates; in Relic Defense and On-Foot modes, skills are free to cast.
- **Co-op Relic: Last Stand Roguelite (`L`)** — Press `L` anytime to summon an ancient Relic Crystal onto the nearest off-road grass meadow (safe from highway traffic), fend off escalating monster waves with 3-choice roguelite upgrade cards, and broadcast one-click teleport co-op invites to everyone in the room.
- **On-Foot Open-World Building, AI Builder & Roadside Passive Income (`G`)** — Ride off the shoulder into 360° open terrain or press `G` to dismount in 1st/3rd person, mine wild resource nodes, place destructible voxels (glass shatters on impact, asphalt acts as speed ramps), save/rebuild blueprints, generate structures with AI Builder, and earn **automatic passive coins every 60s** from your roadside blocks and named service areas (`+25%` bonus while Build Shield is active).
- **Chinese National Highway Ecosystem** — Cruise past `中国加油 92# 95#` Gas Stations (`+25% N2O` refill) and `国道饭店` Diners; race alongside `美团·小哥` and `饿了么·骑士` (attack them to trigger **Enraged Revenge Mode**); jump over crossing cows, sheep, dogs, boars, and geese; and blast overloaded freight trucks to scatter dodgeable tumbling cargo crates.
- **8 Pickable Powerups, World Shop, Marketplace & Intruder Radar** — Smash `?` crates for RPG, Airstrike, Sniper, Police Pull, Turbo Shield, Spike Trap, Magnet, and Banana Peel; stash permanent items in your Item Bag (`T`), trade blocks on the Player Marketplace, protect bases with Build Shields, and track/teleport to building intruders on the World Map (`N`).
- **Police Pursuit (solo)** — Trigger a one-star pursuit by assaulting AI bots, vandalizing buildings, or repelling a Police Pull cruiser that boxed you in (riding or on foot). On foot, face the cruiser and use `J`, left-click, or tap Break / Attack on mobile. Mounting and dismounting don't clear your stars. Keep committing offenses or repel reinforcements to reach three stars, or pull away from every patrol to escape.
- **10 Modeled 3D Avatars + AI Avatar Studio** — Pick from 10 distinct rigged 3D avatars (including `DOUBAO`), upload a custom portrait, or craft a custom skin/accessory set in the Avatar Studio.
- **Mobile Dual Virtual Joysticks & Unified Pixel HUD** — Responsive 6-tier layout (`LayoutManager`) with dual multi-touch joysticks, optional `🧭` gyroscope steering, and zero-overlap mobile telemetry.

### Controls

| Input | Action |
| :--- | :--- |
| `W` `A` `S` `D` / `Arrow Keys` | Throttle / Steer / Brake (or Move On-Foot) |
| `Shift` | Nitro Boost (or Sprint On-Foot) |
| `Space` (tap / hold & release) | Hop Animals & Hazards / Hold Wheelie Boost → Release Charge-Slam (over-hold = flip) / Jump On-Foot |
| `Left-Click` / `J` / `Q` | Riding: Attack Left · On-Foot: Break Block / Melee |
| `Right-Click` / `K` | Riding: Attack Right · On-Foot: Place Block (or Quick-Cast in Skill Mode) |
| `F` / `Middle-Click` | Quick-Cast Selected GLSL Skill |
| `1`–`9`, `0` / `Scroll Wheel` | Riding: Select & Cast 10 GLSL Skills · On-Foot: Select Blocks (press `Z` to toggle Skills/Build) |
| `Tab` | Cycle Unlocked Melee Weapons (Riding & On-Foot) |
| `R` / `X` / Click Item Slot | Use Active Powerup (`1`–`5` / `Esc` to lock/cancel Sniper) |
| `T` | Stash Active Powerup into Permanent Item Bag |
| `G` | Dismount to On-Foot Building / Remount Bike |
| `H` | Return to Main Highway Track |
| `E` | Context Interact (Harvest Resource / Blueprint / Computer Terminal) |
| `L` | Start / Stop Co-op Relic Defense Roguelite |
| `B` | Open World Shop, Bike Garage, Marketplace, Bag & Blueprints |
| `N` | Open World Map, Teleport, Markers & Intruder Tracker |
| `V` | Cycle Dynamic Weather (synced across room) |
| `C` | Cycle Camera (`CHASE` / `LOW` / `HOOD` or `1P` / `3P` / `Selfie` On-Foot) |
| `P` | Toggle `HD Cel-Shaded` ↔ `Retro Pixel` Mode |
| `M` | Toggle Audio Mute |

### Quick Start

```bash
pnpm install
pnpm dev
pnpm build
pnpm run test:e2e
```

Optional Go persistence server (accounts, garage sync, building passive income, world voxels, marketplace & WebSSH proxy):

```bash
cd server
go test ./...
go run ./cmd/server
```

---

## 简体中文

基于 Three.js、零依赖原生 WebSocket MQTT 3.1.1 客户端与可选 Go 持久化服务端打造的 2400 米中国国道开放世界 3D 多人《暴力摩托》——支持 **塞尔达卡通高清 ↔ 复古像素** 无缝热切换、**摩托改装车库**、**11 把含国风搞笑彩蛋的近战武器**、**10 种 GLSL 奇幻技能**、**遗迹守卫多人肉鸽** 以及 **下车体素建造与路边服务区被动收益**。

### 在线试玩

- 公共大厅：**https://bestk.github.io/vibe-moto/**
- 自定义联机房间：`https://bestk.github.io/vibe-moto/?room=<房间名>`

### 游戏特性

- **塞尔达卡通高清 ↔ 复古像素实时切换（`P`）** — 默认高清模式拥有风浪草地、流动云影、金属车漆+烟熏玻璃轿车、200+ km/h 动态 FOV + 双排马赫环尾焰 + 边缘速度线，以及 5 种确定性联机动态天气；按 `P` 一键切回硬朗复古街机像素风。
- **摩托改装车库（`B` → 改装）** — 用赚取的金币升级 4 大永久改装件（Lv.0 → Lv.3，登录账号实时同步 Go 后端、游客本地持久保存）：
  - 🔥 **涡轮引擎**（每级极速 `+6%`、加速 `+8%`，强化氮气尾焰视觉）
  - ⚡ **氮气钢瓶**（每级氮气消耗 `-14%`、自然与动作回气 `+18%`）
  - 🛡️ **防摔护杠**（每级最大血量 `+25 HP`、受伤减免 `15%`、翻车速起 `15%`，车身两侧实时装上 **3D 实体防摔护杠**）
  - 🏍️ **竞速轮胎**（每级转向抓地 `+10%`、越野极速 `+12%`、雨雪防打滑）
- **11 把近战武器（4 把基础 + 7 把可解锁）** — 初始拥有**拳脚 / 狼牙棒 / 铁链 / AV棒**。按 `B` → 改装用金币解锁，骑车和徒步时均可按 `Tab` 切换：
  - **山东大葱**（`4.15m` 最长攻距 · `0.31s` 连抽）
  - **折叠凳**（`44` 伤害 · `19.5` 击退）
  - **平底锅**（`42` 伤害 · 金属敲击声 · 命中额外 `+6` 氮气）
  - **外卖箱**（`52` 最高单发伤害）
  - **鸡毛掸子**（`160` 金币 · `0.26s` 短冷却）
  - **汤勺**（`280` 金币 · `40` 伤害 · 清脆钢勺敲击声）
  - **蒲扇**（`240` 金币 · `17.5` 击退）
- **10 种 GLSL 奇幻技能与公路氮气博弈（`1–9/0`、`F`、中键）** — 包含虚空裂隙、烈日凤凰、引力奇点、世界树绽放、寒冰枪阵、雷霆之枪、焚天陨石、新星光束、雷电牢笼、冰霜之冠。常规公路骑行施法消耗氮气，形成“贴身近战 / 擦车 / 翘头猛压攒氮气 → 放终极技能”的正循环；遗迹守卫与徒步建造模式保持免费畅快施法。
- **开放世界遗迹守卫肉鸽（`L`）** — 单人每波出怪逐渐加密，清波后可以继续移动，在角落点选一张强化卡（键盘 `Alt+1/2/3`）。选完有 2 秒喘息时间；同房间玩家仍可一键加入协防。
- **战斗手感** — 命中按轻击、重击、终结分级，连续命中或拾取会升调；快速连发技能会积累热量，过热时只锁技能，不锁移动和近战。武器按钮长按开轮盘，短按或 `Tab` 循环切换；慢放和残血保护只用于单人。
- **360° 自由漫游、下车建造与路边建筑被动金币收益（`G`）** — 冲出路肩自由越野或按 `G` 下车进入第一/第三人称建造，采集野外资源点、放置可破坏物理方块（玻璃可高速撞碎、赛道砖可当加速坡道）、保存/复建蓝图或使用 AI 建造；在路边放置 `≥4` 块自建方块或命名服务区建筑，每 **60 秒自动结算被动金币收益**（开启建筑防护盾收益额外 `+25%`），打通“盖路边服务区 → 买盾护收益 → 赚币改摩托买武器”闭环。
- **中国国道特色生态** — 途经 `中国加油 92# 95#` 加油站（补给 `+25%` 氮气）与 `国道饭店`；惹毛 `美团·小哥` / `饿了么·骑士` 将触发狂暴追杀；可按 `Space` 跳越横穿牛羊狗猪鹅；全道具可与满载大货车联动（RPG/空袭炸散满地翻滚货箱）。
- **8 种公路道具 · 世界商店 · 交易行 · 道具袋 · 入侵者追踪** — 撞 `?` 宝箱拾取 RPG、空袭、狙击枪、警车拦截、超级加速、路钉陷阱、磁铁、香蕉皮；按 `T` 存入道具袋防过期，在世界地图（`N`）使用传送卡追击建筑入侵者。
- **警车通缉（单人）** — 殴打/击倒 AI 车手、破坏建筑或反击夹逼你的道具警车均可触发一星通缉（骑车与徒步通用）。骑车用 `J` 向左、`K` 向右；徒步面向警车，按 `J`、鼠标左键或点按手机的「破坏 / 攻击」。上下车不会清除通缉，持续作案或反击增援可升到三星，甩开所有追兵即可解除。
- **10 款 3D 角色模型 + AI 头像工坊 + 统一硬朗像素 HUD** — 内置 10 款独立骨骼 3D 角色（含 `DOUBAO`）与自定义皮肤/配饰工坊；全站桌面端与移动端 6 档响应布局统一硬朗像素描边风，零重叠稳跑 60 FPS。

### 操作按键

| 按键 / 操作 | 功能 |
| :--- | :--- |
| `W` `A` `S` `D` / 方向键 | 骑行加速 / 转向 / 刹车（徒步移动） |
| `Shift` | 氮气加速（徒步冲刺） |
| `Space`（短按 / 长按松开） | 跳过动物与路障 / 长按翘头提速、松手蓄力猛压（超时后空翻）/ 徒步跳跃 |
| `鼠标左键` / `J` / `Q` | 骑行：向左挥击 · 徒步：破坏方块 / 近战 |
| `鼠标右键` / `K` | 骑行：向右挥击 · 徒步：放置方块（技能栏模式下快捷施法） |
| `F` / `鼠标中键` | 快捷施放当前选中的 GLSL 技能 |
| `1`–`9`, `0` / `滚轮` | 骑行：选/放 10 个 GLSL 技能 · 徒步：选方块（按 `Z` 切技能栏/建造栏） |
| `Tab` | 循环切换已解锁近战武器（骑行与徒步通用） |
| `R` / `X` / 点击道具槽 | 使用当前道具（狙击瞄准时 `1`–`5` 锁人 / `Esc` 取消） |
| `T` | 将当前拾取道具存入永久道具袋 |
| `G` | 下车进入徒步建造 / 上车继续骑行 |
| `H` | 一键返回国道主赛道 |
| `E` | 情境交互（采集野外资源 / 放置蓝图 / 打开电脑终端） |
| `L` | 开启 / 退出开放世界遗迹守卫肉鸽模式 |
| `B` | 打开世界商店 / 摩托改装车库 / 交易行 / 道具袋 / 蓝图 |
| `N` | 打开世界地图 / 传送 / 标记 / 入侵者追踪 |
| `V` | 切换动态天气（全房间同步） |
| `C` | 切换视角（骑行 `追尾 / 低视角 / 车头` · 徒步 `1P / 3P / 自拍`） |
| `P` | 切换 `高清卡通` ↔ `复古像素` 模式 |
| `M` | 静音开关 |

### 本地开发

```bash
pnpm install
pnpm dev
pnpm build
pnpm run test:e2e
```

可选启动 Go 持久化后端（支持账号、车库改装云同步、建筑被动收益、世界体素持久化、交易行与 WebSSH 代理）：

```bash
cd server
go test ./...
go run ./cmd/server
```
