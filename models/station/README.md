# 绞刀刀齿拆装工位

来源：飞书「URDF 导出及视频记录」中的 `624初版.zip`（吴迪，2026-06-24）。

在 VS Code 命令面板运行 `Three Model Viewer: Open Viewer`。**加载工位** 会将 `station.glb` 的零件挂接到 `station.urdf` 的关节树，恢复工位初始姿态。GLB 损坏或缺失时回退到原始 STL。**打开模型** 和拖放支持独立预览 GLB 或加载 URDF。独立 GLB 不包含关节控制和船舶环境。

**海上场景** 开关控制海面、甲板附件和外围船舶。**全船视角** 与 **返回工位** 可切换远近视角。点 **展开视图** 放大画面，按 Esc 还原。海上环境按方案图和照片补建，船体延伸段、船舶间距和海况只用于演示。

## 运动与模型

零位采用 SolidWorks / 墨斗导出的装配姿态。工序点位见 `trajectories.json`，关节对应关系、导轨换算和夹爪行程见 `station.json`。九个刀齿分别绑定到 `part_020` 至 `part_028`，间距 380 mm。夹爪开合驱动 `part_019` 和 `part_029`。

| 关节 | 类型 | 含义 |
|------|------|------|
| `link_002_joint` | prismatic | 导轨，URDF 限位 -0.2～2.8 m |
| `link_003_joint` | revolute | ER155 J1 |
| `link_004_joint` | revolute | ER155 J2 |
| `joint_6` | revolute | ER155 J3 |
| `link_007_joint` | revolute | ER155 J4 |
| `link_008_joint` | revolute | 同轴关节 |
| `link_009_joint` | revolute | ER155 J5 |
| `link_010_joint` | revolute | ER155 J6 / 末端 |

## 重新生成 GLB

在仓库根目录使用 Blender 3.3 运行以下命令。脚本读取 `meshes/part_*.stl`，从毫米换算到米，生成 UV、材质、法线贴图和局部遮蔽，覆盖本目录的 `station.glb`。保留 CAD 零位、零件名称和原点，以便插件在装配时恢复运动关系。

```sh
blender --background --factory-startup --python tools/build_station.py
npm test
```

测试使用 Node.js 22.7+ 的 ES 模块自动识别功能。测试覆盖内置 GLB 与备用 STL 的位置对照、夹具与导轨移动、九颗刀齿挂接和释放，以及独立 GLB 加载。

## 外观参考

- 工位与夹具依据仓库 `docs` 下的总体方案第 2、4、5、8、9、13 页。臂体以[埃夫特 ER155-3200 产品图](https://www.efort.com.cn/index.php/product/product/63.html)和[产品规格书](https://download.efort.com.cn:20250/pdf/web/upload/2026/03/12/17733055423111a6ki4.pdf)为准，红色标识沿用腕部数模的浮雕面。颜色和表面粗糙度为视觉估计。
- 船体配色参考[新华网“天鲲号”照片](https://www.xinhuanet.com/politics/2018-06/12/c_1122975497.htm)，辅助拖轮参考 [Hellfire Bay 船型资料](https://mackenziemarineandtowage.com.au/downloads/specs/Hellfire_Bay_Specifications_final.pdf)。照片未嵌入插件。
- 天空和反射使用 Poly Haven 的 [Kloofendal 48d Partly Cloudy (Pure Sky)](https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky)，作者 Greg Zaal 和 Jarod Guest，CC0。2K HDR 文件随插件离线提供。
