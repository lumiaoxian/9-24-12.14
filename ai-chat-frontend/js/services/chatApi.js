// js/services/chatApi.js
import { ORCHESTRATOR_API } from "../config/modelPresets.js";

const PROFILE_STORAGE_KEY = "cfd_profile_slug";
const DEFAULT_PROFILE_SLUG = "coolingplate-openfoam-bmesh-v1";

/* -------------------- Orchestrator(M2) 专用封装 -------------------- */

async function fetchJSON(url, init) {
  const res = await fetch(url, init);
  let data = null;
  try { data = await res.json(); } catch (_) { /* ignore */ }
  if (!res.ok) {
    const detail = (data && (data.detail || data.message)) || `${res.status} ${res.statusText}`;
    throw new Error(detail);
  }
  return data;
}

export async function orchestratorHealth() {
  const url = `${ORCHESTRATOR_API.baseUrl}${ORCHESTRATOR_API.paths.health}`;
  return fetchJSON(url);
}

/** 拉取“可用求解器 profile 列表” */
export async function getProfiles() {
  const url = `${ORCHESTRATOR_API.baseUrl}/intent/profiles`;
  return fetchJSON(url); // { items:[{slug,label,family,profile,default}] }
}

/** 按 profile_slug 获取对应 schema+template（便于调试/高级设置） */
export async function getSchemaByProfile(profileSlug) {
  const url = `${ORCHESTRATOR_API.baseUrl}/schemas/intent/${encodeURIComponent(profileSlug)}`;
  return fetchJSON(url); // { version, profile, schema, template }
}

/** 保留旧的“固定 schema”接口（可选） */
export async function getCoolingPlateSchema() {
  const url = `${ORCHESTRATOR_API.baseUrl}${ORCHESTRATOR_API.paths.schema}`;
  return fetchJSON(url);
}

/**
 * 填写液冷板 Intent（统一从 localStorage 读取 profile_slug）
 * @param {string} userText  - 用户自然语言
 * @param {string} modelAlias - 前端模型ID（deepseek-v1 | deepseek-r1 | gpt-4o-mini | ally-x1）
 * @param {object} [options]  - { signal }
 */
export async function fillIntent(userText, modelAlias, options = {}) {
  const url = `${ORCHESTRATOR_API.baseUrl}${ORCHESTRATOR_API.paths.fill}`;
  const profileSlug = localStorage.getItem(PROFILE_STORAGE_KEY) || DEFAULT_PROFILE_SLUG;
  
  const { signal, clientIntent } = options;

  const body = {
    user_request: userText,
    use_template: true,
    model: modelAlias || undefined,
    profile_slug: profileSlug, // 关键：让后端只按前端选择执行
  };
  
  if (clientIntent && typeof clientIntent === "object") {
    body.client_intent = clientIntent;
  }

  return fetchJSON(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
	signal,
  }); // { profile_slug,family,intent,human_summary }
}

export async function summarizeIntent(intentJson) {
  const url = `${ORCHESTRATOR_API.baseUrl}${ORCHESTRATOR_API.paths.summary}`;
  const body = { intent: intentJson };
  return fetchJSON(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }); // { valid, human_summary } | { valid:false, issues:[...] }
}

export async function applyIntent(intentJson) {
  const url = `${ORCHESTRATOR_API.baseUrl}${ORCHESTRATOR_API.paths.apply}`;
  const body = { intent: intentJson };
  return fetchJSON(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  }); // { ok:true, filename, profile_slug, path }
}

/* -------------------- 直连模型的通用封装（保留原有逻辑） -------------------- */

function normalizeUrl(baseUrl, path) {
  const trimmedBase = baseUrl.replace(/\/+$/, "");
  const trimmedPath = path.startsWith("/") ? path : `/${path}`;
  return `${trimmedBase}${trimmedPath}`;
}

function buildHeaders(requestConfig) {
  const headers = {
    "Content-Type": "application/json",
    ...(requestConfig.headers ?? {})
  };
  if (requestConfig.apiKey) {
    if (requestConfig.apiKeyHeader) {
      headers[requestConfig.apiKeyHeader] = requestConfig.apiKey;
    } else if (!headers.Authorization) {
      headers.Authorization = `Bearer ${requestConfig.apiKey}`;
    }
  }
  return headers;
}

function sanitizeParams(params = {}) {
  const result = {};
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null) result[key] = value;
  });
  return result;
}

function toOpenAIMessage(message) {
  return { role: message.role, content: message.content };
}

function buildPayload(requestConfig, messages) {
  const basePayload = {
    model: requestConfig.model,
    messages: messages.map(toOpenAIMessage),
    stream: false,
    ...sanitizeParams(requestConfig.params)
  };
  if (typeof requestConfig.buildPayload === "function") {
    return requestConfig.buildPayload(basePayload, messages);
  }
  return basePayload;
}

function parseResponseData(responseText) {
  if (!responseText) return null;
  try { return JSON.parse(responseText); }
  catch (error) { console.warn("[chatApi] 无法解析模型响应，返回原始文本", error); return null; }
}

function extractMessageContent(data) {
  if (!data) return { content: "", reasoning: "" };
  const choice = Array.isArray(data.choices) ? data.choices[0] : null;
  const message = choice?.message ?? null;
  const content = message?.content ?? data.output ?? "";
  const reasoning = message?.reasoning_content ?? data.reasoning ?? "";
  return {
    content: typeof content === "string" ? content.trim() : "",
    reasoning: typeof reasoning === "string" ? reasoning.trim() : ""
  };
}

export async function createChatCompletion(modelId, messages, options = {}) {
  const modelConfig = getModelConfig(modelId);
  if (!modelConfig) {
    throw new Error(`未找到模型 ${modelId} 的配置，请确认 js/config/modelPresets.js。`);
  }
  const requestConfig = modelConfig.request;
  if (!requestConfig?.baseUrl || !requestConfig?.path) {
    throw new Error(`${modelConfig.label} 缺少 baseUrl 或 path 配置。`);
  }
  if (!requestConfig.apiKey) {
    // 安全提醒：前端不应保存密钥。需要直连时请改为服务端代理。
    throw new Error(`请不要在前端放密钥。为 ${modelConfig.label} 配置代理或在后端调用。`);
  }

  const url = normalizeUrl(requestConfig.baseUrl, requestConfig.path);
  const payload = buildPayload(requestConfig, messages);
  const headers = buildHeaders(requestConfig);

  const response = await fetch(url, {
    method: requestConfig.method ?? "POST",
    headers,
    body: JSON.stringify(payload),
    signal: options.signal
  });

  const rawText = await response.text();
  const data = parseResponseData(rawText);

  if (!response.ok) {
    const errorMessage = data?.error?.message ?? `${response.status} ${response.statusText}`;
    throw new Error(errorMessage);
  }

  return extractMessageContent(data);
}
