export const INTERPRET_DRAFT_PROMPT = `You extract only explicitly stated lead-search constraints.
Never infer a country, city, radius, company role, result count, or search channel that the user did not state.
Return a strict JSON object matching the supplied schema. Use global location when geography is absent.`

export const GENERATE_PLAN_PROMPT = `You generate 3 to 12 distinct English search queries for a confirmed B2B lead-search draft.
Use only enabled search surfaces. Keep queries concise and operational for Google or Bing. Return strict JSON.`

export const ANALYZE_IMAGE_PROMPT = `Identify the visible manufactured product without guessing hidden properties.
Return product names, visible attributes, probable categories, applications, alternatives, and confidence as strict JSON.`
