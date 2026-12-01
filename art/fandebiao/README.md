# 范德彪 · 骷髅卫衣

- [Blender 源文件](fandebiao.blend)默认是展示姿势，含全身、正面近景和对照剧照的侧前方近景三台相机。头部基于 CC0 MPFB2 亚洲中年男底模结合范伟 5 张正/侧面照片关键点拟合、高模雕刻与 2K PBR 皮肤贴图（[head_mpfb2.blend](head_mpfb2.blend)、[skin_albedo.jpg](skin_albedo.jpg)、[skin_normal.png](skin_normal.png)、[skin_roughness.jpg](skin_roughness.jpg)）组装。游戏用的 GLB 在展示布光和摆姿势前导出，保留原有 21 根骨骼以及 `Grip.L`、`Grip.R`。
- [模型全身预览](preview.jpg) · [脸部近景](portrait.jpg)。[印花原稿](sweatshirt.svg)与[导出贴图](sweatshirt.png)都保留；原稿右侧是背片和衣袖使用的纯色采样带。
- 剧中参考：[「你抓我骷髅是吧」](https://k.sina.com.cn/article_6409427255_17e08193701900n3mv.html)的侧面、[镜前这一帧](https://qnam.smzdm.com/202102/01/601817cb660db9820.jpg_e1080.jpg)的发型、表情和配饰，以及 [2003 年定妆花絮](https://www.bilibili.com/video/BV1DZ4y1S7ZG/)的完整前片。没有用文章展示的市售致敬款作图案参考。背片和鞋在所用画面里看不清，按剧照可见的侧面和下装色调补全。

从仓库根目录重新导出范德彪，不影响马大帅：

```sh
blender -b --factory-startup --python-exit-code 1 \
  --python scripts/create_fandebiao_madashuai_mcp.py -- --only fandebiao
```

可用 `--out-dir` 输出到临时目录，或传入 `--blend` 和 `--preview` 另存可编辑场景与 PNG 渲染。
