export function normalizeIntentResponse(response, options = {}) {
  const summaryRaw = typeof response?.human_summary === "string" ? response.human_summary.trim() : "";
  const summaryText = summaryRaw || "（后端未返回摘要）";
  const pipelineStatus = typeof response?.pipeline_status === "string" ? response.pipeline_status : "ok";
  const intent = (response && typeof response.intent === "object" && response.intent !== null && !Array.isArray(response.intent))
    ? response.intent
    : null;
  const review = (response && typeof response.review === "object" && !Array.isArray(response.review)) ? response.review : null;
  const missing = Array.isArray(response?.missing_parameters) ? response.missing_parameters : [];
  const defaultIntent = (response && typeof response.default_intent === "object" && response.default_intent !== null && !Array.isArray(response.default_intent))
    ? response.default_intent
    : null;
  const defaultsOverview = (response && typeof response.defaults_overview === "object" && !Array.isArray(response.defaults_overview))
    ? response.defaults_overview
    : null;
  const storageInfo = (response && typeof response.storage === "object" && response.storage !== null && !Array.isArray(response.storage))
    ? response.storage
    : null;

  const userRequest = typeof options?.userRequest === "string" ? options.userRequest : null;
  const source = typeof options?.source === "string" ? options.source : null;

  const meta = {
    review: review ?? null,
    pipeline_status: pipelineStatus,
    defaults_overview: defaultsOverview ?? null,
    missing_parameters: missing.length > 0 ? missing : null,
    intent_defaults: defaultIntent ? { intent: defaultIntent, overview: defaultsOverview ?? null } : null,
    intent_control: {
      status: "pending",
      user_request: userRequest,
      source: source || null,
    }
  };

  switch (pipelineStatus) {
    case "needs_parameters":
      meta.intent_control.status = "collecting";
      break;
    case "ok":
      meta.intent_control.status = "pending";
      break;
    case "schema_failed":
    case "schema_regression":
    case "reasoner_failed":
      meta.intent_control.status = "blocked";
      break;
    default:
      meta.intent_control.status = "pending";
      break;
  }
  
  if (storageInfo && pipelineStatus === "ok") {
    const filename = typeof storageInfo.filename === "string" ? storageInfo.filename : null;
    meta.intent_control = {
      ...meta.intent_control,
      status: "applied",
      filename,
      storage_path: typeof storageInfo.path === "string" ? storageInfo.path : null,
      saved_at: typeof storageInfo.saved_at === "string" ? storageInfo.saved_at : null,
      auto_saved: true
    };
  }

  if (pipelineStatus !== "needs_parameters" && summaryRaw) {
    const parts = summaryRaw.split(/\r?\n/);
    const header = parts.shift() ?? "多层校验结果";
    const body = parts.join("\n").trim();
    meta.collapsible_summary = {
      header,
      body,
      full_text: summaryRaw
    };
  }

  return {
    summaryText,
    intent,
    meta
  };
}