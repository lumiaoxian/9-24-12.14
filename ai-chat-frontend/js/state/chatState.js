import { MODEL_PRESETS, getModelConfig } from "../config/modelPresets.js";
import { createChatCompletion } from "../services/chatApi.js";
import { formatFileSize } from "../utils/files.js";

const emitter = new EventTarget();

const DEFAULT_MODEL_ID = MODEL_PRESETS[0]?.id ?? "gpt-4o-mini";

const state = {
  models: MODEL_PRESETS.map((preset) => ({ id: preset.id, label: preset.label })),
  conversations: [],
  activeConversationId: null,
  isStreaming: false,
  theme: "dark",
  selectedModelId: DEFAULT_MODEL_ID
};

function isModelAvailable(modelId) {
  if (!modelId) {
    return false;
  }
  return state.models.some((model) => model.id === modelId);
}

function resolveModelId(preferred) {
  if (preferred && isModelAvailable(preferred)) {
    return preferred;
  }
  if (isModelAvailable(DEFAULT_MODEL_ID)) {
    return DEFAULT_MODEL_ID;
  }
  return state.models[0]?.id ?? DEFAULT_MODEL_ID;
}

let idCounter = 0;
let activeRequestController = null;
const attachmentUrlRegistry = new Set();

function safeRevokeObjectUrl(url) {
  if (!url) {
    return;
  }
  if (typeof URL === "undefined" || typeof URL.revokeObjectURL !== "function") {
    return;
  }
  try {
    URL.revokeObjectURL(url);
  } catch (error) {
    console.warn("[chatState] 无法释放附件链接", error);
  }
}

function registerAttachmentUrls(attachments) {
  attachments.forEach((attachment) => {
    if (attachment?.url) {
      attachmentUrlRegistry.add(attachment.url);
    }
  });
}

function releaseAttachmentUrls(conversation) {
  if (!conversation?.messages) {
    return;
  }
  conversation.messages.forEach((message) => {
    if (!Array.isArray(message.attachments)) {
      return;
    }
    message.attachments.forEach((attachment) => {
      if (attachment?.url && attachmentUrlRegistry.has(attachment.url)) {
        safeRevokeObjectUrl(attachment.url);
        attachmentUrlRegistry.delete(attachment.url);
      }
    });
  });
}

function generateId(prefix) {
  const unique = `${Date.now().toString(36)}-${(++idCounter).toString(36)}`;
  return `${prefix}-${unique}`;
}

function normalizeAttachment(raw) {
  if (!raw || typeof raw !== "object") {
    return null;
  }

  const originalName = typeof raw.name === "string" ? raw.name.trim() : "";
  const name = (originalName ? originalName : "未命名附件").replace(/[\r\n]+/g, " ");
  const size = Number(raw.size);
  const type = typeof raw.type === "string" ? raw.type.trim() : "";
  const url = typeof raw.url === "string" ? raw.url : "";
  const idValue = typeof raw.id === "string" && raw.id.trim() ? raw.id : generateId("file");

  return {
    id: idValue,
    name,
    size: Number.isFinite(size) && size > 0 ? size : 0,
    type,
    url
  };
}

function getActiveConversationInternal() {
  return state.conversations.find((item) => item.id === state.activeConversationId) ?? null;
}

function sortConversations() {
  state.conversations.sort((a, b) => {
    const aTime = a.updatedAt ?? a.createdAt;
    const bTime = b.updatedAt ?? b.createdAt;
    return new Date(bTime).getTime() - new Date(aTime).getTime();
  });
}

function getSnapshot() {
  return JSON.parse(JSON.stringify(state));
}

function findMessageById(messageId) {
  if (!messageId) {
    return { conversation: null, message: null };
  }
  for (const conversation of state.conversations) {
    const message = conversation.messages.find((item) => item.id === messageId) ?? null;
    if (message) {
      return { conversation, message };
    }
  }
  return { conversation: null, message: null };
}

function emit() {
  sortConversations();
  const event = new CustomEvent("change", { detail: getSnapshot() });
  emitter.dispatchEvent(event);
}

function createSeedConversation() {
  const now = new Date().toISOString();
  const modelId = resolveModelId(state.selectedModelId);
  state.selectedModelId = modelId;
  return {
    id: generateId("conv"),
    title: "新的对话",
    model: modelId,
    createdAt: now,
    updatedAt: now,
	messages: [],
    ended: false
  };
}

function segmentText(text) {
  const lines = text.split(/\r?\n/);
  const segments = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      segments.push("\n");
      continue;
    }

    if (trimmed.startsWith("- ")) {
      segments.push(`${trimmed}\n`);
      continue;
    }

    const pieces = trimmed.split(/(?<=。|！|？|；|:)/);
    if (pieces.length === 1) {
      segments.push(`${pieces[0]} `);
    } else {
      for (const piece of pieces) {
        const value = piece.trim();
        if (value) {
          segments.push(`${value} `);
        }
      }
    }

    if (i < lines.length - 1) {
      segments.push("\n");
    }
  }

  return segments;
}

function composeMessageContentForApi(message) {
  const base = message.content ?? "";
  const attachments = Array.isArray(message.attachments) ? message.attachments : [];
  if (attachments.length === 0) {
    return base;
  }

  const lines = attachments.map((attachment, index) => {
    const order = index + 1;
    const typeNote = attachment.type ? ` · ${attachment.type}` : "";
    return `${order}. ${attachment.name} · ${formatFileSize(attachment.size)}${typeNote}`;
  });

  const attachmentBlock = `[附件]\n${lines.join("\n")}`;
  if (!base) {
    return attachmentBlock;
  }
  return `${base}\n\n${attachmentBlock}`;
}

function streamAssistantMessage(message, conversation, content) {
  const segments = segmentText(content);
  let delay = 420;

  segments.forEach((segment, index) => {
    setTimeout(() => {
      message.content += segment;
      message.updatedAt = new Date().toISOString();

      if (index === segments.length - 1) {
        message.streaming = false;
        state.isStreaming = false;
        message.content = message.content.trimEnd();
      }

      conversation.updatedAt = message.updatedAt;
      emit();
    }, delay);

    delay += 260 + Math.random() * 220;
  });
}

export const chatState = {
  init() {
    if (state.conversations.length === 0) {
      const conversation = createSeedConversation();
      state.conversations.push(conversation);
      state.activeConversationId = conversation.id;
    }
    emit();
  },
  subscribe(callback) {
    const handler = (event) => callback(event.detail);
    emitter.addEventListener("change", handler);
    callback(getSnapshot());
    return () => emitter.removeEventListener("change", handler);
  },
  getState() {
    return getSnapshot();
  },
  getActiveConversation() {
    return getActiveConversationInternal();
  },
  setStreaming(isStreaming) {
    const nextValue = Boolean(isStreaming);
    if (state.isStreaming !== nextValue) {
      state.isStreaming = nextValue;
      emit();
    }
  },
  createConversation() {
    const now = new Date().toISOString();
    const modelId = resolveModelId(state.selectedModelId);
    state.selectedModelId = modelId;
    const conversation = {
      id: generateId("conv"),
      title: "新的对话",
      model: modelId,
      createdAt: now,
      updatedAt: now,
	  messages: [],
      ended: false
    };

    state.conversations.unshift(conversation);
    state.activeConversationId = conversation.id;
    emit();
    return conversation;
  },
  setActiveConversation(conversationId) {
    if (conversationId === state.activeConversationId) {
      return;
    }
    const conversation = state.conversations.find((item) => item.id === conversationId);
    if (!conversation) {
      return;
    }
    const normalizedModelId = resolveModelId(conversation.model);
    if (normalizedModelId !== conversation.model) {
      conversation.model = normalizedModelId;
    }
    state.activeConversationId = conversationId;
    state.selectedModelId = normalizedModelId;
    emit();
  },
  deleteConversation(conversationId) {
    const index = state.conversations.findIndex((item) => item.id === conversationId);
    if (index === -1) {
      return;
    }

    const [removed] = state.conversations.splice(index, 1);
    releaseAttachmentUrls(removed);
    const wasActive = removed?.id === state.activeConversationId;

    if (wasActive) {
      if (activeRequestController) {
        activeRequestController.abort();
        activeRequestController = null;
      }
      state.isStreaming = false;

      const fallback =
        state.conversations[index] ??
        state.conversations[index - 1] ??
        state.conversations[0] ??
        null;

      if (fallback) {
        const normalizedModelId = resolveModelId(fallback.model);
        if (normalizedModelId !== fallback.model) {
          fallback.model = normalizedModelId;
        }
        state.activeConversationId = fallback.id;
        state.selectedModelId = normalizedModelId;
      } else {
        state.activeConversationId = null;
        state.selectedModelId = resolveModelId(state.selectedModelId);
      }
    }

    emit();
  },
  setConversationModel(modelId) {
    if (!isModelAvailable(modelId)) {
      return;
    }
    const normalizedModelId = resolveModelId(modelId);
    const conversation = getActiveConversationInternal();
    let changed = false;

    if (state.selectedModelId !== normalizedModelId) {
      state.selectedModelId = normalizedModelId;
      changed = true;
    }

	if (conversation && !conversation.ended && conversation.model !== normalizedModelId) {
      conversation.model = normalizedModelId;
      conversation.updatedAt = new Date().toISOString();
      changed = true;
    }

    if (changed) {
      emit();
    }
  },
  sendUserMessage(payload) {
    if (state.isStreaming) {
      return;
    }

    const input = typeof payload === "string" ? { text: payload } : payload ?? {};
    const text = typeof input.text === "string" ? input.text : "";
    const content = text.trim();
    const attachments = Array.isArray(input.attachments)
      ? input.attachments.map(normalizeAttachment).filter(Boolean)
      : [];

    if (!content && attachments.length === 0) {
      return;
    }

    let conversation = getActiveConversationInternal();
    if (!conversation) {
      conversation = this.createConversation();
    }
	
	if (conversation?.ended) {
      return;
    }

    const timestamp = new Date().toISOString();
    const userMessage = {
      id: generateId("msg"),
      role: "user",
      content,
      createdAt: timestamp,
      streaming: false,
      attachments,
      meta: input.meta ?? null
    };

    registerAttachmentUrls(attachments);

    conversation.messages.push(userMessage);
    conversation.updatedAt = timestamp;

    if (!conversation.title || conversation.title === "新的对话") {
      const previewSource = content || attachments[0]?.name || "新的对话";
      const preview = previewSource.slice(0, 22);
      conversation.title = previewSource.length > 22 ? `${preview}…` : preview;
    }

    const assistantMessage = {
      id: generateId("msg"),
      role: "assistant",
      content: "",
      createdAt: new Date().toISOString(),
      streaming: true,
      attachments: [],
      meta: null
    };

    conversation.messages.push(assistantMessage);
    state.isStreaming = true;
    emit();

    this.fetchAssistantReply(conversation, assistantMessage);
  },
  async fetchAssistantReply(conversation, assistantMessage) {
    const modelConfig = getModelConfig(conversation.model);
    if (!modelConfig) {
      assistantMessage.streaming = false;
      state.isStreaming = false;
      assistantMessage.content = `⚠️ 未找到模型 ${conversation.model} 的配置，请检查 js/config/modelPresets.js。`;
      assistantMessage.updatedAt = new Date().toISOString();
      conversation.updatedAt = assistantMessage.updatedAt;
      emit();
      return;
    }

    const messagesForApi = conversation.messages
      .filter((message) => message.id !== assistantMessage.id)
      .map((message) => ({ role: message.role, content: composeMessageContentForApi(message) }));

    const controller = new AbortController();
    activeRequestController = controller;

    try {
      const result = await createChatCompletion(conversation.model, messagesForApi, {
        signal: controller.signal
      });

      const parts = [];
      if (result.reasoning) {
        parts.push(`思考过程：\n${result.reasoning}`);
      }
      if (result.content) {
        parts.push(result.content);
      }

      const finalText = parts.length > 0 ? parts.join("\n\n") : "（接口未返回内容）";
      streamAssistantMessage(assistantMessage, conversation, finalText);
    } catch (error) {
      if (controller.signal.aborted) {
        return;
      }

      console.error("[chatState] 调用推理模型失败", error);

      assistantMessage.streaming = false;
      state.isStreaming = false;
      assistantMessage.content = `⚠️ ${modelConfig.label} 调用失败：${error?.message ?? "请查看控制台详情。"}`;
      assistantMessage.updatedAt = new Date().toISOString();
      conversation.updatedAt = assistantMessage.updatedAt;
      emit();
    } finally {
      if (activeRequestController === controller) {
        activeRequestController = null;
      }
    }
  },
  toggleTheme() {
    state.theme = state.theme === "dark" ? "light" : "dark";
    emit();
  },
  setTheme(theme) {
    if (theme !== "dark" && theme !== "light") {
      return;
    }
    state.theme = theme;
    emit();
  },
  patchMessageMeta(messageId, patch) {
    const { conversation, message } = findMessageById(messageId);
    if (!conversation || !message) {
      return;
    }
    message.meta = mergeMeta(message.meta, patch);
    const timestamp = new Date().toISOString();
    message.updatedAt = timestamp;
    conversation.updatedAt = timestamp;
    emit();
  },
  endConversationByMessageId(messageId) {
    const { conversation } = findMessageById(messageId);
    if (!conversation) {
      return;
    }
    if (conversation.ended) {
      return;
    }
    conversation.ended = true;
    conversation.updatedAt = new Date().toISOString();
    if (state.activeConversationId === conversation.id) {
      state.isStreaming = false;
    }
    emit();
  }
};

function ensureActiveConversation() {
  return chatState.getActiveConversation() ?? chatState.createConversation();
}

function ensureConversationTitle(conversation, content, attachments) {
  if (!conversation.title || conversation.title === "新的对话") {
    const previewSource = content || attachments[0]?.name || "新的对话";
    const preview = previewSource.slice(0, 22);
    conversation.title = previewSource.length > 22 ? `${preview}…` : preview;
  }
}

function normalizeAttachmentsList(rawAttachments) {
  if (!Array.isArray(rawAttachments) || rawAttachments.length === 0) {
    return [];
  }
  return rawAttachments.map(normalizeAttachment).filter(Boolean);
}

export function pushUserMessage(payload) {
  const input = typeof payload === "string" ? { text: payload } : payload ?? {};
  const text = typeof input.text === "string" ? input.text : "";
  const content = text.trim();
  const attachments = normalizeAttachmentsList(input.attachments);

  if (!content && attachments.length === 0) {
    return null;
  }

  let conversation = chatState.getActiveConversation();
  if (!conversation) {
    conversation = chatState.createConversation();
  }
  
  if (conversation?.ended) {
    return null;
  }

  const timestamp = new Date().toISOString();
  const message = {
    id: generateId("msg"),
    role: "user",
    content,
    createdAt: timestamp,
    updatedAt: timestamp,
    streaming: false,
    attachments,
    meta: input.meta ?? null
  };

  registerAttachmentUrls(attachments);

  conversation.messages.push(message);
  conversation.updatedAt = timestamp;
  ensureConversationTitle(conversation, content, attachments);
  emit();
  return message;
}

function buildMessageMeta(intentJson, optionsMeta) {
  const meta = { ...(optionsMeta ?? {}) };
  if (intentJson !== undefined && intentJson !== null) {
    meta.intent = intentJson;
  }
  const keys = Object.keys(meta);
  return keys.length > 0 ? meta : null;
}

export function pushAssistantSummary(summaryText, intentJson = null, options = {}) {
  const conversation = ensureActiveConversation();
  const text = typeof summaryText === "string" ? summaryText : String(summaryText ?? "");
  const timestamp = new Date().toISOString();

  const message = {
    id: generateId("msg"),
    role: "assistant",
    content: text.trimEnd(),
    createdAt: timestamp,
    updatedAt: timestamp,
    streaming: false,
    attachments: [],
    meta: buildMessageMeta(intentJson, options.meta)
  };

  conversation.messages.push(message);
  conversation.updatedAt = timestamp;
  emit();
  return message;
}

function mergeMeta(existing, patch) {
  const base = { ...(existing ?? {}) };
  Object.entries(patch ?? {}).forEach(([key, value]) => {
    if (value === undefined) {
      return;
    }
    if (
      value && typeof value === "object" && !Array.isArray(value) &&
      base[key] && typeof base[key] === "object" && !Array.isArray(base[key])
    ) {
      base[key] = { ...base[key], ...value };
    } else {
      base[key] = value;
    }
  });
  return Object.keys(base).length > 0 ? base : null;
}

export function setStreaming(isStreaming) {
  chatState.setStreaming(isStreaming);
}

export function getModelOptions() {
  return state.models.map((item) => ({ ...item }));
}