// js/config/modelPresets.js

// ============ 后端编排（M2）接口：前端只需调用这些即可完成“生成设置” ============
export const ORCHESTRATOR_API = {
  baseUrl: 'http://14.103.118.93:8000',
  paths: {
    health: '/health',
    schema: '/schemas/intent/coolingplate-mesh-v1',
    fill: '/intent/fill',
	summary: '/intent/summary',
    apply: '/intent/apply'
  }
};

// ============ 可选：保留直连模型预设（不要在前端放真实密钥） ============
export const MODEL_PRESETS = [
  {
    id: "gpt-4o-mini",
    label: "GPT-4o mini",
    request: {
      baseUrl: "https://api.openai.com/v1",
      path: "/chat/completions",
      model: "gpt-4o-mini",
      apiKey: "", // ⚠️ 不要在前端放密钥
      params: { temperature: 0.7 }
    }
  },
  {
    id: "deepseek-v1",
    label: "DeepSeek V1",
    request: {
      baseUrl: "https://api.deepseek.com",
      path: "/v1/chat/completions",
      model: "deepseek-chat",
      apiKey: "", // ⚠️ 不要在前端放密钥
      params: { temperature: 0.6 }
    }
  },
  {
    id: "deepseek-r1",
    label: "DeepSeek R1",
    request: {
      baseUrl: "https://api.deepseek.com",
      path: "/v1/chat/completions",
      model: "deepseek-reasoner",
      apiKey: "", // ⚠️ 不要在前端放密钥
      params: {
        temperature: 0.5,
        reasoning: { effort: "medium" }
      }
    }
  },
  {
    id: "ally-x1",
    label: "Ally-X1.0",
    request: {
      baseUrl: "https://api.your-domain.com",
      path: "/v1/chat/completions",
      model: "ally-x1.0",
      apiKey: "",
      params: { temperature: 0.7 }
    }
  }
];

export function getModelConfig(modelId) {
  return MODEL_PRESETS.find((preset) => preset.id === modelId) ?? null;
}
