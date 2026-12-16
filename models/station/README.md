# 铰刀刀齿装配工艺包 · 三维工位

来源：飞书「URDF 导出及视频记录」中的 `624初版.zip`（吴迪，2026-06-24）。

在 VS Code 命令面板运行 **CutterFlow: 打开铰刀刀齿装配工艺包**。**加载工位** 会将 `station.glb` 的零件挂接到 `station.urdf` 的关节树，恢复工位初始姿态。GLB 损坏或缺失时回退到原始 STL。**打开模型** 和拖放支持独立预览 GLB 或加载 URDF。独立 GLB 不包含关节控制和船舶环境。

**海上场景** 开关控制海面、甲板附件和外围船舶。**全船视角** 与 **返回工位** 可切换远近视角。初始视角从甲板侧俯看料架和铰刀。海上环境按方案图和照片补建，船体延伸段、船舶间距和海况只用于演示。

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

## 刀盘与装配路径

每排对应 `part_004_cutter_4plus5.stl` 上一条连续的螺旋刃，按轴向依次编号。相邻两排齿座错开，共有 9、8、9、8、9、8 个齿座。`station.json` 的 `cutter.blades` 保存两条基准刃的实测坐标。第 1、3、5 排从第一条基准刃开始，每次绕主轴增加 120°。第 2、4、6 排采用第二条基准刃，分别增加 120°、240°、360°。

- 每座以侧面 200 mm 边中点为原点，面外法线为 X，沿该边指向轴向正方向为 Y，X 与 Y 的叉乘为插入轴的外向方向。坐标使用 URDF 基座系，长度单位为米。转轴取自刀盘内孔的圆柱面，刀盘和已装刀齿共同绕该轴旋转，船体、支承和导轨保持不动。
- 取料沿用 `trajectories.json` 的示教点。原表装配点 6–9 分属相邻刃，保留供追溯。运行时 `media/cutter.js` 由排号和座号计算分度角，把当前齿座转到导轨一侧。以正对导轨方向为 0°，工作方位随半径从约 26° 降到 18°，兼顾肩部伸展与腕部弯曲。
- 按夹爪实际抓取姿态和齿座坐标求解逆运动学。装配和退出时固定导轨，沿齿座轴线每 40 mm 计算一个姿态，行程 480 mm。转运和回位共同参与等效关节角选择。最后一次回位后展示最后一排，工位复位恢复 CAD 零位。

**仿真边界**　原始刀齿内孔入口比齿座舌板略窄，装配深度采用示教值。部分齿尖转至下方时与船体甲板开口边缘相交。插件保留原数模尺寸，未对开口扩孔或对刀齿缩放。仿真仅用于观察排次和动作，不能据此确认实物配合、公差或运动净空。

## 重新生成 GLB

在仓库根目录使用 Blender 3.3 运行以下命令。脚本读取 `meshes/part_*.stl`，从毫米换算到米，生成 UV、材质、法线贴图和局部遮蔽，覆盖本目录的 `station.glb`。保留 CAD 零位、零件名称和原点，以便插件在装配时恢复运动关系。

```sh
blender --background --factory-startup --python tools/build_station.py
npm test
```

测试覆盖内置 GLB 与备用 STL 的位置对照、夹具与导轨移动、九齿逆序配对、整盘 408 步运行、分度暂停和复位，以及独立 GLB 加载。测试独立从 STL 三角面提取 51 个齿座，逐个核对装配位置、朝向和唯一性。

## 外观参考

- 工位与夹具依据仓库 `docs` 下的总体方案第 2、4、5、8、9、13 页。臂体以[埃夫特 ER155-3200 产品图](https://www.efort.com.cn/index.php/product/product/63.html)和[产品规格书](https://download.efort.com.cn:20250/pdf/web/upload/2026/03/12/17733055423111a6ki4.pdf)为准，红色标识沿用腕部数模的浮雕面。颜色和表面粗糙度为视觉估计。
- 船体配色参考[新华网“天鲲号”照片](https://www.xinhuanet.com/politics/2018-06/12/c_1122975497.htm)，辅助拖轮参考 [Hellfire Bay 船型资料](https://mackenziemarineandtowage.com.au/downloads/specs/Hellfire_Bay_Specifications_final.pdf)。照片未嵌入插件。
- 天空和反射使用 Poly Haven 的 [Kloofendal 48d Partly Cloudy (Pure Sky)](https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky)，作者 Greg Zaal 和 Jarod Guest，CC0。2K HDR 文件随插件离线提供。
