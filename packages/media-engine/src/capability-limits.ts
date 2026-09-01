/**
 * 模型能力边界清单 —— 作为**硬输入**喂给分镜引擎。
 *
 * 出处：数字人视频生成缺陷 8D 的 RC-4「向模型索取它当前不具备的能力」。
 * 原文诊断：缺陷能一路通过到成片，是因为分镜引擎不知道模型的能力边界，什么都敢写。
 *
 * 所以这里不是又一条提示词约束。区别在于：
 *   · 约束是「写的时候注意点」——写完还得人去看有没有犯；
 *   · 边界清单是「这类镜头压根不要生成」——分镜阶段就改写成模型做得到的形式。
 *
 * 8D 的方法论批评说得很直接：加约束属于 D3 临时围堵，做多了会让人误以为在改进。
 * 这份清单要做的是 D5：**把赌注从模型最弱的维度挪到最强的维度**。
 *   最弱：多物体物理装配关系、连续动作的因果、口型同步。
 *   最强：静态构图、材质表现、光影、单主体特写。
 *
 * 每条边界标注了它基于哪个模型版本实测（对应 D7「能力边界随模型版本更新」）——
 * 模型升级后要重测，能力上来了就解除限制，避免永久回避本来已经能做到的事。
 */

export interface CapabilityLimit {
  id: string
  /** 模型做不到什么。 */
  cannot: string
  /** 症状：做不到时画面会怎样。用于人工复核时对号入座。 */
  symptom: string
  /** 改成什么形式就能做到。这一条是关键——不是禁止，是给替代方案。 */
  insteadDo: string
  /** 基于哪个模型版本实测。升级后重测。 */
  observedOn: string
}

export const CAPABILITY_LIMITS: readonly CapabilityLimit[] = [
  {
    id: 'multi-object-assembly',
    cannot: '表现两个及以上零件之间的真实装配关系（对位、插入、贴合、拧紧）',
    symptom: '零件互相穿模、悬空咬合、装到一半又变回原样、手与零件关系错乱',
    insteadDo:
      '改成单物体镜：只拍一个零件或一台设备，或拍装配【完成后】的静态状态；'
      + '需要体现"正在装配"时，用设备动作（压头下压、机械臂移动到位）代替零件之间的配合',
    observedOn: 'seedance-2.5 / 2026-08',
  },
  {
    id: 'hand-manipulation',
    cannot: '表现手与小零件的精细操作（捏取、对孔、旋入、拨动卡扣）',
    symptom: '手指数量错误、手指穿过零件、零件在手中变形或消失',
    insteadDo:
      '手只做"接近/指示/放置"这类粗动作，且零件已在位；'
      + '精细操作改用设备自动完成，或直接拍操作前后的静态结果',
    observedOn: 'seedance-2.5 / 2026-08',
  },
  {
    id: 'lip-sync',
    cannot: '口型与语音对齐',
    symptom: '嘴型与旁白明显不同步，越长越明显',
    insteadDo: '不安排对镜口播镜头；旁白走画外音，画面用工序与设备承担',
    observedOn: 'seedance-2.5 / 2026-08',
  },
  {
    id: 'legible-text',
    cannot: '生成可辨读且正确的文字（屏幕读数、铭牌、标签、看板）',
    symptom: '文字是似是而非的乱码，或编出一组看起来合理其实是假的数值',
    insteadDo:
      '画面里的屏幕只显示曲线或处于虚焦；标签一律虚化；'
      + '需要传达数值时交给字幕层，不要指望画面',
    observedOn: 'seedance-2.5 / gpt-image-2 / 2026-08',
  },
  {
    id: 'continuous-causality',
    cannot: '在一个镜头内表现有因果的连续过程（放入→加工→取出）',
    symptom: '过程跳步、物体状态前后矛盾、时间线倒转',
    insteadDo: '一镜只表现过程中的一个瞬间；需要展示流程时拆成多个短镜，靠剪辑串起因果',
    observedOn: 'seedance-2.5 / 2026-08',
  },
  {
    id: 'real-person-reference',
    cannot: '接受含可识别真人的参考图（不是做不到，是被服务方策略拒绝）',
    symptom: '提交直接失败：InputImageSensitiveContentDetected.PrivacyInformation',
    insteadDo: '首帧图不含可识别人脸；需要体现人时只拍手部、背影或远景虚化轮廓',
    observedOn: 'ark seedance / 2026-08-26 实测 400',
  },
]

/**
 * 渲染成注入分镜引擎的硬输入。
 *
 * 措辞刻意是"改写"而不是"避免"：让模型在生成阶段就换成做得到的形式，
 * 而不是生成完再由人去筛。后者正是 8D 说的「事后人工筛」，不解决再发。
 */
export function renderCapabilityLimitsBlock(
  limits: readonly CapabilityLimit[] = CAPABILITY_LIMITS,
): string {
  if (limits.length === 0) return ''
  const lines = limits.map((limit) =>
    `· 做不到：${limit.cannot}\n`
    + `  表现为：${limit.symptom}\n`
    + `  改成：${limit.insteadDo}`)
  return (
    `【模型能力边界·硬输入，不是建议】\n`
    + `下面这些是当前视频/图像模型确实做不到的事。遇到需要它们的镜头，`
    + `你必须在写分镜时就**改写成"改成"里的形式**，而不是写出来再指望后期挑出来。\n`
    + `把镜头设计集中在模型擅长的维度：静态构图、材质与表面质感、光影层次、单主体特写、`
    + `缓慢的整体运镜。避开：多物体的物理配合、精细手部动作、有因果的连续过程、画面内文字。\n`
    // 没有下面这段的话，模型会用"退回泛泛描述"来规避风险 —— 实测它把
    // 「超声焊接泵头」写成了「material enters the line」，工序名连同信息量一起丢了。
    // 边界要限制的是【怎么拍】，不是【拍什么】。
    + `⚠️ 但**信息量不许降级**：这些边界只改变镜头的拍法，绝不改变它拍的是哪道工序。\n`
    + `  · 每一镜仍然必须指明具体工序与具体设备，不许退回「a production line」`
    + `「material enters the line」「a workstation」这类没有信息量的泛泛描述；\n`
    + `  · 正确做法是：保留工序名与设备名，把动态的装配过程改写成**该工序的静态可辨识画面**。\n`
    + `  · 例：「工人把编织管插进水排接头」→ 违反边界；`
    + `改成「卧式气压床的推头停在编织管与水排接头的贴合位置，管路已在位」→ 同一道工序，`
    + `同一台设备，改成了静态可辨识的构图。\n`
    + `  · 例：「超声焊接泵头上下腔体」→ 改成「超声焊头压在泵头腔体治具上，焊接完成的腔体在旁」。\n`
    + `判断标准：观众看完这一镜，应该能说出这是哪道工序。说不出来，说明你退化了，重写。\n`
    + `${lines.join('\n')}\n`
  )
}

/**
 * 注入故障用的检查：给定一段分镜描述，判断它是否踩了已知边界。
 *
 * 这是 8D「D6 有效性验证」要求的形式——**注入故障看它拦不拦**，
 * 而不是"再跑一次看起来好了"。用于测试，也用于生成后的自动复核。
 *
 * 已知局限（写在这里而不是假装它很强）：这是关键词匹配，只能拦住措辞落在词表里的写法。
 * 第一版就漏过了 "showing the value"（词表里写的是 "shows the value"），
 * 分词形式差一点就漏。所以它的定位是**第一道粗筛**，不是判据：
 *   · 命中 → 这一镜确实有问题，拿去改；
 *   · 未命中 → 不代表没问题，仍要人工复核。
 * 真正的防线是把边界作为硬输入喂给分镜引擎（renderCapabilityLimitsBlock），
 * 让它在生成时就不写出来；这个检查只是兜底。
 */
export function detectCapabilityViolations(sceneText: string): CapabilityLimit[] {
  const text = sceneText.toLowerCase()
  const patterns: Record<string, RegExp> = {
    'multi-object-assembly':
      /assembl|插入|装入|对位|拧紧|贴合|fit\w*\s+.*\binto\b|insert|join\w*\s+.*\bto\b|screw\w*\s+.*\binto\b/u,
    'hand-manipulation':
      /手指|捏|拨动|旋入|by hand|fingers?|hands?\s+(?:pick|place|insert|grip|hold|guid)\w*/u,
    'lip-sync':
      /口播|对镜说|talk\w*\s+to\s+camera|speak\w*\s+to\s+camera|on-camera host|to\s+camera\b/u,
    // 动词一律用 \w* 收尾，覆盖 show/shows/showing、display/displays/displaying 等分词形式。
    'legible-text':
      /读数|显示.*数值|read\w*\s+(?:of|the)\b|display\w*\s+(?:\d|the value)|show\w*\s+the\s+value|readout|legible|\bvalue of\b/u,
    'continuous-causality':
      /然后|接着|再.*取出|then\s+.*\bremov\w*|after which|sequence of steps|first.*then/u,
  }
  return CAPABILITY_LIMITS.filter((limit) => patterns[limit.id]?.test(text))
}
