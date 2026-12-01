# CLAUDE.md — Vibe Moto Project Rules

## UI & Icon Rules (Strict)

- **禁止使用任何 Unicode Emoji 图标**：严禁在 UI 按钮、标签、弹窗、Toast、播报、i18n 文案、CSS `content` 或提示文字中使用任何 Unicode Emoji（如 `⚡`、`🧭`、`✏️`、`🗺️`、`🏠`、`📋`、`🎯`、`📌`、`🎰`、`🎫`、`⚠️`、`🪙`、`🏆`、`🔥` 等）。
- **统一使用自绘 SVG 图标系统**：所有图标一律通过 `src/ui/PixelIcons.ts` 的 `getPixelIconSvg(iconId, className)` 渲染（优先使用 24×24 `TACTICAL_ICON_BODIES` 清晰几何矢量风格，或复用已有 `PixelIconId`）；若缺少所需图标，在 `src/ui/PixelIcons.ts` 中新增自绘 SVG 路径，禁止用 Emoji 凑数。
- **Toast 与播报文案**：`hud.showToast(text, accent, iconId)` 和 `hud.pushBroadcast(text, accent, iconId)` 已自带图标位，文案中保持纯文字，不再拼接 Emoji 前缀。
- **状态圆点与纯装饰**：在线状态点等指示器使用纯 CSS 圆点元素（如 `.vm-net-dot`、`.vm-players-conn-dot`），不使用 `●` 或色块 Emoji。
