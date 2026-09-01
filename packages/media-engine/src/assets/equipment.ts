/**
 * 设备资产库。
 *
 * 为什么需要它：生图/生视频模型知道"三坐标测量机"这个词，但不知道它长什么样——
 * 2026-08-26 owner 审片时指出，生成的三坐标画面里有一块类似扫描投影的屏幕，
 * 而那是 X 光设备才有的东西，三坐标是探针接触式测量。这类错误采购一眼就看得出。
 *
 * 词对了形态不对，比不画更糟：它让整片显得像没进过工厂的人做的。
 * 所以每条设备除了名字，必须带两样东西：
 *   `appearance` —— 它真实长什么样，正面描述，直接进生图提示词；
 *   `neverShow`  —— 它绝不该出现什么，反面约束，模型最容易在这里自由发挥。
 *
 * 数据来源：客户一体式水冷 EVT/DVT 工艺治具与设备清单（真实产线在用的设备），
 * 以及通用工业检测设备的公认形态。设备名本身是通用工业名词，不含客户信息。
 */

/** 设备大类。用于按需只注入相关设备，不把整库塞进提示词。 */
export type EquipmentCategory =
  | 'assembly'      // 装配与紧固
  | 'joining'       // 焊接、点胶等结合工艺
  | 'leak-test'     // 密封与泄漏检测
  | 'fill'          // 注液
  | 'electrical'    // 电气与功能测试
  | 'thermal'       // 热性能与老化
  | 'metrology'     // 尺寸测量
  | 'acoustic'      // 声学
  | 'packaging'     // 包装与标识
  | 'environmental' // 环境与可靠性试验
  | 'transport'     // 包装运输与跌落
  | 'line'          // 线体本身（柔性可改造）

/**
 * 通用性标记。
 *
 * `universal` 的设备几乎每家电子/机电组装厂都有——环境箱、老化房、跌落台、振动台、
 * 组装线体。它们与具体产品无关，任何一条产品线的片子都能直接用。
 * `product-line` 的设备只在特定工艺里出现（如注水机台只在液冷产品线）。
 *
 * 分这个标记是为了让「换一个产品做片子」时，通用设备能整块复用，
 * 只需要补该产品线特有的那几台。
 */
export type EquipmentScope = 'universal' | 'product-line'

export interface EquipmentAsset {
  /** 稳定 id，供工序表引用。 */
  id: string
  /** 中文设备名，与产线口径一致。 */
  nameZh: string
  /** 英文设备名，用于英文分镜与英文生图提示词。 */
  nameEn: string
  category: EquipmentCategory
  /** 通用还是产品线专有。缺省按产品线专有处理，宁可少复用不要错复用。 */
  scope?: EquipmentScope
  /** 真实形态，正面描述，直接可用作生图提示词片段。 */
  appearance: string
  /** 画面禁忌。模型最容易在这里编，逐条写死。 */
  neverShow: string[]
  /** 典型入镜方式。空镜/特写/手部操作，避免千篇一律的中景。 */
  shotHint: string
  /** 这台设备对应哪些工站名（与 SOP 工站名对齐，用于自动匹配）。 */
  stations: string[]
}

export const EQUIPMENT_ASSETS: readonly EquipmentAsset[] = [
  {
    id: 'ultrasonic-welder',
    nameZh: '超声焊接设备',
    nameEn: 'ultrasonic welder',
    category: 'joining',
    appearance:
      '立柱式机架，顶部换能器与焊头垂直下压，下方是仿形定位治具；'
      + '操作区有双手启动按钮与安全光栅；焊接瞬间无火花无烟，只有轻微振动',
    neverShow: ['电弧', '火花', '飞溅', '焊烟', '手持焊枪'],
    shotHint: '固定机位中近景，拍焊头下压到治具的一次完整行程',
    stations: ['超声组件组装', '超声焊接', '包射铜底腔超声'],
  },
  {
    id: 'auto-screwdriver',
    nameZh: '自动锁螺丝设备',
    nameEn: 'automatic screw-fastening station',
    category: 'assembly',
    appearance:
      '龙门或悬臂式电批头在 XY 平台上定位下压，供料是振动盘或吹气送钉管；'
      + '工件坐在定位治具上，屏幕显示扭力曲线',
    neverShow: ['人手持电钻', '木工螺丝', '明火'],
    shotHint: '俯拍电批头连续锁付多个螺丝位，或特写扭力曲线屏幕',
    stations: ['锁固上下腔体', '锁固马达', '锁风扇', '锁PUMP固上/下腔体螺丝', '锁马达螺丝'],
  },
  {
    id: 'pneumatic-press-horizontal',
    nameZh: '卧式气压床',
    nameEn: 'horizontal pneumatic press',
    category: 'assembly',
    appearance:
      '水平方向的气缸推头对着定位治具做直线推入，机台台面有 T 型槽；'
      + '气管与调压阀可见，行程短促、动作干脆',
    neverShow: ['液压油渍', '大型冲压模具', '飞轮'],
    shotHint: '侧面中近景，拍推头把管件推入接头的那一下',
    stations: ['水管穿水嘴', '水管推水排', '穿水嘴+金属管夹+穿管', '穿水管+管夹+水排'],
  },
  {
    id: 'clamp-press',
    nameZh: '压合设备',
    nameEn: 'clamp crimping press',
    category: 'assembly',
    appearance: '小型立式压头配成对的仿形压模，把金属管夹压紧在软管上；行程仅几毫米',
    neverShow: ['大吨位冲床', '钣金落料', '模具废料'],
    shotHint: '微距，拍管夹被压扁贴合的形变瞬间',
    stations: ['压水管夹扣', '压管夹', '压插销', '装/压插销'],
  },
  {
    id: 'leak-tester-d80',
    nameZh: '空气泄漏测试仪',
    nameEn: 'air leak tester',
    category: 'leak-test',
    appearance:
      '桌面式仪器，正面是数字压差显示与量程旋钮，后方接气管到密封治具；'
      + '工件被夹在治具里充压后保压，屏幕上是一条平直或缓降的压力曲线',
    neverShow: ['水槽气泡检漏', '肥皂泡', '烟雾'],
    shotHint: '特写压差读数从波动到稳定，或治具合模充压的动作',
    stations: ['测漏称重'],
  },
  {
    id: 'filling-machine',
    nameZh: '注水机台',
    nameEn: 'coolant filling station',
    category: 'fill',
    appearance:
      '带储液罐与计量泵的机台，注液枪头对准水冷回路的注液口；'
      + '旁边是电子秤，注液前后各称一次重量',
    neverShow: ['敞口倾倒液体', '漏液', '水渍满地'],
    shotHint: '中近景拍注液枪对位下压，切特写称重读数变化',
    stations: ['注水称重'],
  },
  {
    id: 'motor-function-tester',
    nameZh: '全功能测试机',
    nameEn: 'full-function test station',
    category: 'electrical',
    appearance:
      '机柜式或桌面式测试台，工件放入带弹针/探针的测试治具，'
      + '上位机屏幕逐项打勾显示电气项目通过与否；配直流电源与线束',
    neverShow: ['万用表单点手测', '裸露接线', '打火'],
    shotHint: '拍治具合上瞬间，切屏幕上测试项逐条变绿',
    stations: ['马达测试', '测试马达', '全检', '测试电流转速', 'ARGB灯/LCD屏组装测试'],
  },
  {
    id: 'burn-in-oven',
    nameZh: '老化烤箱与老化车',
    nameEn: 'burn-in oven and rack trolley',
    category: 'thermal',
    appearance:
      '密闭腔体烤箱，正面有观察窗与温控表；老化车是多层金属料架，'
      + '产品通电排列其上，线束沿层板走线整齐',
    neverShow: ['明火', '红热元件', '烟'],
    shotHint: '透过观察窗拍通电排列的产品，或拍老化车推入的动作',
    stations: ['老化测试'],
  },
  {
    id: 'thermal-performance-tester',
    nameZh: '热性能测试机',
    nameEn: 'thermal performance tester',
    category: 'thermal',
    appearance:
      '带模拟热源发热块的测试台，水冷头压在热源上，多路热电偶引出到数据采集器；'
      + '屏幕上是温升曲线',
    neverShow: ['红外热像伪彩当作实测画面', '明火加热'],
    shotHint: '特写热电偶接点与温升曲线，或水冷头压合到热源块的动作',
    stations: ['热阻测试', '测温'],
  },
  {
    id: 'cmm',
    nameZh: '三坐标测量机',
    nameEn: 'coordinate measuring machine (CMM)',
    category: 'metrology',
    appearance:
      '花岗岩平台上的桥式或龙门结构，红宝石探针沿 Z 轴下探，'
      + '逐点接触工件表面采集坐标；旁边是操作台与点云/尺寸报告界面',
    // 这一条是 owner 亲自指出的错误，写死。
    neverShow: [
      '类似 X 光的透视投影屏',
      '工件内部结构的透视影像',
      '扫描光幕或激光光栅扫过工件',
      '整机罩在铅防护箱里',
    ],
    shotHint: '特写探针接触工件表面的那一下，机器动作缓慢而精确',
    stations: ['外观检查'],
  },
  {
    id: 'caliper',
    nameZh: '数显卡尺',
    nameEn: 'digital caliper',
    category: 'metrology',
    appearance: '不锈钢尺身带数显窗口，量爪卡住工件后读数定格',
    neverShow: ['卡尺量爪未接触工件却有读数', '读数与画面尺寸明显矛盾'],
    shotHint: '手部特写，只拍手与卡尺，不入人脸',
    stations: ['外观检查', '全检'],
  },
  {
    id: 'salt-spray-chamber',
    nameZh: '盐雾试验箱',
    nameEn: 'salt spray chamber',
    category: 'metrology',
    appearance:
      '白色密闭腔体，斜面透明上盖，内部弥漫细密盐雾，试片按角度架在支架上；'
      + '外侧有温度与喷雾计时表',
    neverShow: ['敞开的箱盖仍在喷雾', '腔内有人手'],
    shotHint: '透过上盖拍腔内雾气与挂着水珠的试片',
    stations: [],
  },
  {
    id: 'fan-performance-tester',
    nameZh: '直流风扇性能测试机',
    nameEn: 'DC fan performance tester',
    category: 'electrical',
    appearance: '带风道腔体的测试台，风扇装在测试口上通电运转，屏幕显示转速与电流',
    neverShow: ['风扇未通电却在转', '手指靠近运转扇叶'],
    shotHint: '特写转速与电流读数，配一个扇叶启动的短镜',
    stations: ['测试电流转速', 'FAN测试'],
  },
  {
    id: 'acoustic-booth',
    nameZh: '听音工位',
    nameEn: 'acoustic listening station',
    category: 'acoustic',
    appearance:
      '半封闭吸音棉工位，泵头通电运转，作业员戴耳机贴近聆听；'
      + '环境安静，工位内照明柔和',
    neverShow: ['嘈杂开放车间当作听音位', '人脸特写'],
    shotHint: '拍吸音工位内通电运转的泵头，人只入镜手部或背影',
    stations: ['泵头听音测试', '听音'],
  },
  {
    id: 'dispenser',
    nameZh: '点胶设备',
    nameEn: 'dispensing robot',
    category: 'joining',
    appearance: '三轴点胶机，针头沿轨迹匀速走胶，胶线连续无断点；旁边是胶筒与压力调节器',
    neverShow: ['胶线断续或堆积', '手工挤胶枪'],
    shotHint: '俯拍针头走出一圈完整胶线',
    stations: ['马达点胶'],
  },
  {
    id: 'impeller-balancer',
    nameZh: '叶轮平衡测试机',
    nameEn: 'impeller balancing tester',
    category: 'assembly',
    appearance: '带主轴夹持的小型平衡机，叶轮高速旋转，屏幕显示不平衡量与相位角',
    neverShow: ['叶轮静止却显示动平衡数据'],
    shotHint: '特写叶轮旋转与屏幕上的不平衡量读数',
    stations: ['叶轮组装', '叶轮平衡'],
  },
  {
    id: 'carton-former',
    nameZh: '彩盒成型机',
    nameEn: 'carton forming machine',
    category: 'packaging',
    appearance: '把平板彩盒自动折成盒型的机台，吸盘取料、折页成型，节奏均匀',
    neverShow: ['盒型歪斜仍继续流转', '品牌标识或客户标识清晰可辨'],
    shotHint: '中景拍连续折盒动作，节奏本身就是画面',
    stations: ['自动折彩盒', '叠彩盒'],
  },
  {
    id: 'shrink-wrapper',
    nameZh: '热缩膜包装机',
    nameEn: 'shrink wrapping machine',
    category: 'packaging',
    appearance: '薄膜包覆后通过热缩隧道，薄膜受热收紧贴合箱体；出口处箱体表面平整反光',
    neverShow: ['明火加热薄膜', '薄膜起皱破损仍出料'],
    shotHint: '拍箱体穿过热缩隧道后薄膜收紧的前后对比',
    stations: ['自动热缩膜', '覆热缩膜'],
  },
  {
    id: 'case-sealer',
    nameZh: '封箱机',
    nameEn: 'case sealer',
    category: 'packaging',
    appearance: '箱体通过上下胶带头自动封合，两侧导向带夹持推进',
    neverShow: ['人工手撕胶带当作自动封箱', '客户名或收货信息可辨'],
    shotHint: '侧面跟拍箱体通过封箱机的一次完整行程',
    stations: ['扫码称重封箱', '封箱'],
  },
  {
    id: 'label-applicator',
    nameZh: '标签剥离机',
    nameEn: 'label applicator',
    category: 'packaging',
    appearance: '卷装标签经剥离板分离后贴附到产品或箱面，贴附位置一致',
    neverShow: ['标签内容可辨（型号、客户、条码数字）'],
    shotHint: '微距拍标签被剥离并贴附的瞬间，内容一律虚化',
    stations: ['贴条码', '贴水排条码', '测灯打水排条码'],
  },
  {
    id: 'checkweigher',
    nameZh: '电子秤与复检称',
    nameEn: 'electronic scale / checkweigher',
    category: 'packaging',
    appearance: '平台式电子秤，数显窗读数稳定后定格；复检称带上下限判定灯',
    neverShow: ['读数与画面中物体明显不符', '具体重量数值被当作产能证据'],
    shotHint: '特写读数从跳动到稳定',
    stations: ['测漏称重', '注水称重', '零件包称重', '扫码称重封箱'],
  },
]

// ── 通用设备 ────────────────────────────────────────────────────────────────
// 以下这些几乎每家电子/机电组装厂都有，与产品无关，换一条产品线可以整块复用。
// owner 2026-08-26：「做一些通用性的，例如测试的设备、环境测试、老化测试，
// 包括包装运输和跌落，这些设备都是通用的。」

export const UNIVERSAL_EQUIPMENT: readonly EquipmentAsset[] = [
  {
    id: 'temp-humidity-chamber',
    nameZh: '恒温恒湿试验箱',
    nameEn: 'temperature and humidity chamber',
    category: 'environmental',
    scope: 'universal',
    appearance:
      '立式密闭箱体，正面单开门带圆形或方形观察窗，门侧是温湿度控制器与曲线界面；'
      + '箱内不锈钢内胆、层架上摆放试样，穿线孔有硅胶塞',
    neverShow: ['箱门敞开仍在运行', '箱内结冰或积水外溢', '可读的具体温湿度参数被当作认证证据'],
    shotHint: '透过观察窗拍箱内试样，切控制器曲线特写',
    stations: ['环境测试', '高低温测试', '恒温恒湿'],
  },
  {
    id: 'thermal-shock-chamber',
    nameZh: '冷热冲击试验箱',
    nameEn: 'thermal shock chamber',
    category: 'environmental',
    scope: 'universal',
    appearance:
      '上下双层箱体，中间有提篮在高低温区之间垂直移动；外壳厚重保温，'
      + '控制面板显示两区温度与切换次数',
    neverShow: ['提篮静止却显示正在冲击', '明火或红热元件'],
    shotHint: '拍提篮在两区之间移动的那一次切换',
    stations: ['冷热冲击', '环境测试'],
  },
  {
    id: 'burn-in-room',
    nameZh: '老化房',
    nameEn: 'burn-in room',
    category: 'thermal',
    scope: 'universal',
    appearance:
      '整间恒温房，两侧是多层通电老化架，产品成排通电运行、指示灯亮起；'
      + '走道居中，顶部有循环风机与温控探头',
    neverShow: ['明火', '烟雾', '产品未通电却显示在老化'],
    shotHint: '沿走道纵深拍两侧通电产品阵列，指示灯连成线',
    stations: ['老化测试', '老化'],
  },
  {
    id: 'vibration-table',
    nameZh: '振动试验台',
    nameEn: 'vibration test table',
    category: 'transport',
    scope: 'universal',
    appearance:
      '厚重铸铁台面装在电磁激振器上，试样用夹具与压板固定，加速度传感器贴在试样上；'
      + '旁边是功率放大器机柜与控制软件界面上的扫频曲线',
    neverShow: ['试样未固定就振动', '台面剧烈晃动到模糊失真'],
    shotHint: '固定机位拍试样高频微振，切扫频曲线屏幕',
    stations: ['振动测试', '运输测试', '包装运输'],
  },
  {
    id: 'drop-tester',
    nameZh: '跌落试验机',
    nameEn: 'package drop tester',
    category: 'transport',
    scope: 'universal',
    appearance:
      '立柱式机架，可调高度的托臂托住包装箱，下方是钢制冲击台面；'
      + '释放瞬间托臂快速撤开，箱体自由落体；侧面有高度标尺',
    neverShow: ['人手抛掷包装箱', '落地后箱体完好无损却标称做过跌落'],
    shotHint: '高速感的固定机位，拍托臂撤开到箱体触台的一次完整跌落',
    stations: ['跌落测试', '包装运输', '运输测试'],
  },
  {
    id: 'compression-tester',
    nameZh: '压力试验机（堆码）',
    nameEn: 'box compression tester',
    category: 'transport',
    scope: 'universal',
    appearance:
      '双立柱框架，上压板缓慢下压包装箱模拟堆码；屏幕显示压力—位移曲线；'
      + '箱体在受压下边角轻微鼓起',
    neverShow: ['箱体瞬间压溃', '压板未接触却有读数'],
    shotHint: '侧面中近景拍压板缓慢下压，切压力曲线',
    stations: ['堆码测试', '包装运输'],
  },
  {
    id: 'esd-tester',
    nameZh: '静电放电测试仪',
    nameEn: 'ESD test system',
    category: 'electrical',
    scope: 'universal',
    appearance:
      '手持式放电枪连到主机，试样放在接地参考平板与耦合板之间的绝缘台上；'
      + '主机显示电压等级与放电次数',
    neverShow: ['明显电弧特写被夸张成闪电', '操作者无接地措施'],
    shotHint: '拍放电枪尖端接近试样的对位动作，人只入镜手部',
    stations: ['静电测试', '电路测试', '环境测试'],
  },
  {
    id: 'hipot-tester',
    nameZh: '耐压绝缘测试仪',
    nameEn: 'hipot / insulation tester',
    category: 'electrical',
    scope: 'universal',
    appearance:
      '桌面仪器，正面是电压电流数显与 PASS/FAIL 指示灯，红黑测试线接到试样；'
      + '工位有安全围栏或双手启动',
    neverShow: ['打火', '冒烟', '可读的具体耐压数值被当作认证结论'],
    shotHint: '特写 PASS 指示灯亮起的瞬间',
    stations: ['电路测试', '全检', '安规测试'],
  },
  {
    id: 'dashboard-display',
    nameZh: '产线数据看板',
    nameEn: 'production dashboard',
    category: 'line',
    scope: 'universal',
    appearance:
      '产线端的大屏，显示节拍、在制品数量与良率趋势图；界面为工业风深色底浅色字，'
      + '图表随时间缓慢刷新',
    // 看板可以有，但数字不能读出来——那是最容易被当成产能承诺的地方。
    neverShow: ['可辨认的具体产能数字', '可辨认的良率百分比', '客户名或订单号'],
    shotHint: '斜角虚焦拍看板作为背景，不做正面清晰特写',
    stations: [],
  },
  {
    id: 'flexible-assembly-line',
    nameZh: '柔性组装线体',
    nameEn: 'flexible assembly line',
    category: 'line',
    scope: 'universal',
    appearance:
      '铝型材骨架的皮带或倍速链输送线，工位沿线两侧对称布置，'
      + '每个工位有可调高度的工作台、局部照明与工位编号牌；'
      + '线体上方走线槽，工位之间有在制品缓存位',
    // owner 2026-08-26：线体是柔性的、可人为改造，所以线体本身跨产品可复用，
    // 变的是工位上放什么设备。
    neverShow: ['线体两端悬空无支撑', '在制品堆积溢出缓存位'],
    shotHint: '沿线纵深拍工位序列，或轨道横移扫过连续工位',
    stations: [],
  },
  {
    id: 'agv',
    nameZh: 'AGV 物流小车',
    nameEn: 'AGV transfer robot',
    category: 'line',
    scope: 'universal',
    appearance:
      '低矮方形车体，顶部载货台或牵引销，沿地面磁条/二维码路径行驶，'
      + '车体四周有防撞感应条与警示灯带',
    neverShow: ['AGV 脱离路径自由行驶', '与人员近距离交错'],
    shotHint: '低角度拍 AGV 沿标线通过，背景是产线',
    stations: [],
  },
  {
    id: 'robot-arm',
    nameZh: '六轴机械臂',
    nameEn: 'six-axis robot arm',
    category: 'line',
    scope: 'universal',
    appearance:
      '关节型机械臂固定在底座上，末端是气动夹爪或吸盘，'
      + '动作在工位之间往复，线缆沿臂身走线束固定',
    neverShow: ['机械臂动作幅度超出安全围栏', '夹爪空抓却有物件移动'],
    shotHint: '中景拍一次完整的取—移—放循环',
    stations: [],
  },
]

/** 全部设备 = 产品线专有 + 通用。 */
export const ALL_EQUIPMENT: readonly EquipmentAsset[] = [
  ...EQUIPMENT_ASSETS,
  ...UNIVERSAL_EQUIPMENT,
]

/** 只要通用设备。换一条产品线做片子时，这一块可以整块拿走。 */
export function universalEquipment(): readonly EquipmentAsset[] {
  return ALL_EQUIPMENT.filter((asset) => asset.scope === 'universal')
}

export function equipmentByCategory(category: EquipmentCategory): readonly EquipmentAsset[] {
  return ALL_EQUIPMENT.filter((asset) => asset.category === category)
}

/** 按工站名找到该用哪台设备。SOP 工站名与设备的 `stations` 做包含匹配。 */
export function equipmentForStation(station: string): EquipmentAsset[] {
  const name = station.trim()
  return ALL_EQUIPMENT.filter((asset) =>
    asset.stations.some((s) => name.includes(s) || s.includes(name)))
}

export function equipmentById(id: string): EquipmentAsset | undefined {
  return ALL_EQUIPMENT.find((asset) => asset.id === id)
}

/**
 * 所有设备画面共同的禁忌。
 *
 * 这两条是 2026-08-26 实拍验证时真出过的问题，不是预防性猜测：
 * 让模型画一台超声焊接机，它画出了机身标着 BRANSON GLX-20、光栅标着 SICK C4000 的
 * 完整机台，控制屏上还编了一组工艺参数（ENERGY 1250 J / PEAK POWER 3.6 kW /
 * TIME 0.42 s / FREQUENCY 20.00 kHz）。
 *
 * 前者是别家品牌出现在我们的宣传素材里，是侵权风险；
 * 后者是凭空编造的工艺参数——既违反不编造数字的铁律，工艺参数本身也属于敏感信息，
 * 真实数值本来就不该对外。
 */
export const GLOBAL_EQUIPMENT_TABOOS: readonly string[] = [
  '任何真实存在的设备品牌名或型号（机身铭牌、安全光栅、控制柜上的厂商标识一律不要）',
  '屏幕或仪表上可读的具体工艺参数数值（能量、功率、频率、时间、压力、温度、转速等）',
  '可读的客户名、料号、订单号、条码内容',
  '任何认证标志与认证编号',
]

/**
 * 渲染成注入编剧/生图提示词的一段文字。
 *
 * 只渲染本次真正会入镜的设备——把整库塞进去既浪费预算，也会让模型从无关设备里挑词。
 * 但全局禁忌永远都要带上：它防的是模型的默认行为，与选了哪几台设备无关。
 */
export function renderEquipmentBlock(assets: readonly EquipmentAsset[]): string {
  const taboos =
    `【画面禁忌·任何设备都适用】以下内容一律不得出现在画面里：`
    + `${GLOBAL_EQUIPMENT_TABOOS.join('；')}。`
    + `屏幕与仪表可以出现，但上面的数字必须是不可辨读的（虚焦、反光遮挡或只显示曲线不显示数值）。\n`
  if (assets.length === 0) return taboos
  const lines = assets.map((asset) =>
    `· ${asset.nameZh}（${asset.nameEn}）：${asset.appearance}。`
    + `绝不出现：${asset.neverShow.join('、')}。建议拍法：${asset.shotHint}`)
  return (
    taboos
    + `【设备形态·必须照此描述】以下设备的真实形态如下。`
    + `写进 firstFramePrompt 时必须符合这些特征，`
    + `"绝不出现"的内容一条都不许出现在画面里 ——`
    + `设备名对了但形态画错，比不画更糟，采购一眼就能看出这片子不是内行做的。\n`
    + `${lines.join('\n')}\n`
  )
}

/**
 * 给生图那一步用的禁忌短句（英文，直接拼进图像提示词尾部）。
 *
 * 与上面那段中文的区别：那段是给编剧模型看的、用来约束它怎么写 firstFramePrompt；
 * 这一句是给生图模型看的，必须跟着每一次生图请求走 —— 因为分镜产出的
 * firstFramePrompt 只有几十个字，装不下这些约束。
 */
export const IMAGE_TABOO_CLAUSE_EN =
  'No brand names, no manufacturer logos, no model numbers anywhere in frame. '
  + 'No legible numeric process parameters on any screen or gauge '
  + '(energy, power, frequency, time, pressure, temperature, speed) — '
  + 'screens may show curves or be out of focus, but no readable values. '
  + 'No legible customer names, part numbers, order numbers or barcode contents. '
  + 'No certification marks. No recognizable human faces.'
