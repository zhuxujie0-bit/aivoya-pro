// ── Hospitality video screenplay · 类型与输出契约 ────────────────────────────────
//
// 一套可复用的「酒店/度假村/民宿/公寓/餐厅/SPA/婚宴会场」宣传片编剧框架的输出契约。
// 关键设计:每个场景同时产出两路相互独立的输出 ——
//   A. visual_prompt_for_video_generation → 喂给视频生成模型(画面/运镜/光线/氛围)
//   B. avatar_dialogue                    → 喂给 AI 数字人(口播卖点的台词)
// 二者不可混用:视频提示词不写台词,口播台词不写运镜。
//
// 该文件只定义「形状」,不含任何业务逻辑(逻辑在 hospitality-playbook.ts)。

// 物业类型(支持的酒旅垂类)
export type HospitalityPropertyType =
  | "city_hotel"
  | "resort"
  | "boutique_hotel"
  | "villa"
  | "serviced_apartment"
  | "restaurant"
  | "spa_wellness"
  | "wedding_event_venue";

// 场景类型(镜头/段落的语义分类)
export type HospitalitySceneType =
  | "destination_context"
  | "exterior_arrival"
  | "lobby_checkin"
  | "room_reveal"
  | "room_details"
  | "view_balcony"
  | "lounge"
  | "pool_beach"
  | "spa_wellness"
  | "dining"
  | "private_dining"
  | "meeting_room"
  | "banquet_hall"
  | "wedding_event"
  | "local_experience"
  | "closing_hero";

// 当某个有用镜头「没有对应上传照片、需要 AI 补拍空镜」时,reference_image_type 用此标记。
export const OPTIONAL_BROLL = "optional_generated_b_roll" as const;

// 单个场景(分镜)的结构化输出 —— 每一场都必须回答:
//   看到什么 · 为何重要 · 证明什么卖点 · 数字人说什么 · 视频模型生成什么 · 下一场是什么
export interface HospitalityScene {
  scene_number: number;
  scene_name: string;
  /** 关联的上传照片 id(若该镜用真实素材作首帧);AI 补拍空镜则可空。 */
  reference_image_id?: string;
  /** 该镜的素材类型:某个 HospitalitySceneType,或 OPTIONAL_BROLL(AI 补拍)。 */
  reference_image_type: string;
  scene_purpose: string;
  duration_seconds: number;
  /** A 路输出:视频生成提示词 —— 画面/构图/运镜/光线/氛围,不含台词。 */
  visual_prompt_for_video_generation: string;
  camera_movement: string;
  /** 数字人在画面中的位置/出镜方式(如 lower-third / center / voiceover-only)。 */
  avatar_position: string;
  /** B 路输出:数字人口播台词 —— 讲卖点价值,不描述运镜。 */
  avatar_dialogue: string;
  on_screen_text: string;
  selling_point: string;
  transition_to_next_scene: string;
  generation_notes?: string;
}

// 完整剧本输出契约(LLM 必须严格按此 JSON 形状返回)。
export interface HospitalityScreenplay {
  project_type: "hospitality_video";
  property_type: string;
  video_style: string;
  target_platform: string;
  duration_seconds: number;
  aspect_ratio: string;
  target_audience: string;
  avatar_role: string;
  avatar_tone: string;
  music_direction: string;
  scene_flow_strategy: string;
  scenes: HospitalityScene[];
}

// 上传照片的元数据 —— 进入剧本生成器的素材清单。scene_type 可由
// /api/hotel-promo/classify(或人工)预先打标;有标签时排镜/指派更准。
export interface UploadedImageMeta {
  id: string;
  url?: string;
  scene_type?: HospitalitySceneType | string;
  caption?: string;
  notes?: string;
}

// 剧本生成器(buildHospitalityScreenplayPrompt)的入参。
export interface BuildHospitalityScreenplayInput {
  propertyType: HospitalityPropertyType | string;
  videoStyle?: string;
  targetPlatform?: string;
  targetAudience?: string;
  aspectRatio?: string;
  durationSeconds?: number;
  propertyName?: string;
  location?: string;
  uploadedImages?: UploadedImageMeta[];
  knownAmenities?: string[];
  brandTone?: string;
  /** 口播/字幕语言。默认 "中文"(该框架内嵌于中文数字人主播功能)。 */
  language?: string;
}

// 剧本生成器返回的消息对(交给 chatCompletionWithFallback 的 messages)。
export interface HospitalityScreenplayPrompt {
  system: string;
  user: string;
}

// 校验输出。
export interface ScreenplayValidationIssue {
  scene_number?: number;
  field?: string;
  severity: "error" | "warning";
  message: string;
}

export interface ScreenplayValidationResult {
  valid: boolean; // 无 error 即 valid(warning 不影响 valid)
  errors: ScreenplayValidationIssue[];
  warnings: ScreenplayValidationIssue[];
  issues: ScreenplayValidationIssue[]; // errors + warnings 合并,便于直接遍历
}
