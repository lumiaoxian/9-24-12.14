import {
  chatState,
  pushAssistantSummary,
  pushUserMessage,
  setStreaming
} from "../state/chatState.js";
import { fillIntent } from "../services/chatApi.js";
import { icons } from "../utils/icons.js";
import { formatFileSize } from "../utils/files.js";
import { normalizeIntentResponse } from "../utils/intentResponse.js";

export class ChatInput {
  constructor(root) {
    this.root = root;
    this.renderBase();

    this.form = this.root.querySelector("[data-role=input-form]");
    this.textarea = this.root.querySelector(".chat-input__textarea");
    this.submitButton = this.root.querySelector(".chat-input__submit");
    this.submitLabel = this.root.querySelector("[data-role=submit-label]");
    this.submitSpinner = this.root.querySelector("[data-role=submit-spinner]");
    this.statusEl = this.root.querySelector("[data-role=input-status]");
    this.attachButton = this.root.querySelector("[data-action=attach-file]");
    this.fileInput = this.root.querySelector("[data-role=file-input]");
    this.attachmentList = this.root.querySelector("[data-role=attachment-list]");
    this.toolbarButton = document.querySelector("[data-action=generate-settings]");
    this.toolbarLabel = this.toolbarButton?.querySelector("[data-role=toolbar-label]") ?? null;
    this.toolbarSpinner = this.toolbarButton?.querySelector("[data-role=toolbar-spinner]") ?? null;

    // 新增：停止按钮 & 控制器
    this.cancelButton = this.root.querySelector("[data-role=cancel-button]");
    this.handleCancel = this.handleCancel.bind(this);
    this.activeFillController = null;

    this.attachments = [];
    this.lastConversationId = null;

    this.handleSubmit = this.handleSubmit.bind(this);
    this.handleInput = this.handleInput.bind(this);
    this.handleKeyDown = this.handleKeyDown.bind(this);
    this.handleAttachClick = this.handleAttachClick.bind(this);
    this.handleFileChange = this.handleFileChange.bind(this);
    this.handleAttachmentRemove = this.handleAttachmentRemove.bind(this);
    this.handleGenerateClick = this.handleGenerateClick.bind(this);

    this.form.addEventListener("submit", this.handleSubmit);
    this.textarea.addEventListener("input", this.handleInput);
    this.textarea.addEventListener("keydown", this.handleKeyDown);
    this.attachButton.addEventListener("click", this.handleAttachClick);
    this.fileInput.addEventListener("change", this.handleFileChange);
    this.attachmentList.addEventListener("click", this.handleAttachmentRemove);
    if (this.toolbarButton) {
      this.toolbarButton.addEventListener("click", this.handleGenerateClick);
    }
    if (this.cancelButton) {
      this.cancelButton.addEventListener("click", this.handleCancel);
    }

    this.autoResize();
    this.unsubscribe = chatState.subscribe((state) => this.render(state));
  }

  renderBase() {
    this.root.innerHTML = `
      <form class="chat-input" data-role="input-form">
        <div class="chat-input__editor">
          <button
            type="button"
            class="chat-input__attach"
            data-action="attach-file"
            aria-label="上传 .stp 或 .msh 文件"
            title="上传 .stp 或 .msh 文件"
          >
            ${icons.paperclip}
          </button>
          <textarea
            class="chat-input__textarea"
            rows="1"
            placeholder="告诉我你的目标、约束条件或想要生成的内容"
            aria-label="输入消息"
          ></textarea>
          <input type="file" data-role="file-input" accept=".stp,.msh" hidden multiple />
          <div class="chat-input__buttons">
            <button type="submit" class="chat-input__submit" data-role="submit-button">
              <span class="chat-input__submit-icon" aria-hidden="true">${icons.send}</span>
              <span class="chat-input__submit-label" data-role="submit-label">生成设置</span>
              <span class="chat-input__spinner" data-role="submit-spinner" aria-hidden="true"></span>
            </button>
            <!-- 新增：停止按钮（默认隐藏） -->
            <button type="button" class="chat-input__cancel" data-role="cancel-button" hidden>停止</button>
          </div>
        </div>
        <div class="chat-input__attachments" data-role="attachment-list"></div>
        <div class="chat-input__actions">
          <span>Enter 生成 · Shift + Enter 换行</span>
          <span data-role="input-status"></span>
        </div>
      </form>
    `;
  }

  render(state) {
    const { isStreaming, conversations, activeConversationId, models, selectedModelId } = state;
    const conversation = conversations.find((item) => item.id === activeConversationId) ?? null;
	const conversationEnded = conversation?.ended === true;
    const activeModelId = conversation?.model ?? selectedModelId ?? models[0]?.id;
    const model = models.find((item) => item.id === activeModelId);
	const baseCanSubmit = this.canSubmit();
    const canSubmit = !conversationEnded && baseCanSubmit;

    if (conversation?.id !== this.lastConversationId) {
      this.clearLocalAttachments();
      this.lastConversationId = conversation?.id ?? null;
    }

	this.textarea.disabled = isStreaming || conversationEnded;
    this.submitButton.disabled = isStreaming || !canSubmit;
	this.submitButton.title = conversationEnded
      ? "当前会话已结束"
      : isStreaming
        ? "正在生成设置"
        : "生成配置建议";
    this.submitButton.dataset.loading = isStreaming ? "true" : "false";
    this.submitButton.classList.toggle("is-loading", isStreaming);
    if (this.submitLabel) {
      this.submitLabel.textContent = isStreaming ? "生成中…" : "生成设置";
    }
    if (this.submitSpinner) {
      this.submitSpinner.hidden = !isStreaming;
    }
	this.attachButton.disabled = isStreaming || conversationEnded;
    if (this.toolbarButton) {
      this.toolbarButton.disabled = isStreaming || !canSubmit;
      this.toolbarButton.dataset.loading = isStreaming ? "true" : "false";
      this.toolbarButton.classList.toggle("is-loading", isStreaming);
      this.toolbarButton.setAttribute("aria-busy", isStreaming ? "true" : "false");
      if (this.toolbarLabel) {
        this.toolbarLabel.textContent = isStreaming ? "生成中…" : "生成设置";
      }
      if (this.toolbarSpinner) {
        this.toolbarSpinner.hidden = !isStreaming;
      }
    }

    // 新增：控制“停止”按钮的显隐
    if (this.cancelButton) {
      this.cancelButton.hidden = !isStreaming;
      this.cancelButton.disabled = !isStreaming;
    }

	if (conversationEnded) {
      this.statusEl.textContent = "当前会话已结束，请新建对话以继续。";
    } else if (isStreaming) {
      this.statusEl.textContent = "正在生成设置…";
    } else if (!canSubmit) {
      this.statusEl.textContent = "输入自然语言描述后生成设置";
    } else if (model) {
      this.statusEl.textContent = `当前模型：${model.label}`;
    } else {
      this.statusEl.textContent = "";
    }
  }

  async handleSubmit(event) {
    event.preventDefault();
    await this.processInput();
  }

  handleInput() {
    this.autoResize();
	const state = chatState.getState();
    const conversation = state.conversations.find((item) => item.id === state.activeConversationId) ?? null;
    if (conversation?.ended) {
      this.submitButton.disabled = true;
      if (this.toolbarButton) {
        this.toolbarButton.disabled = true;
      }
      this.statusEl.textContent = "当前会话已结束，请新建对话以继续。";
      return;
    }
    const canSubmit = this.canSubmit();
    this.submitButton.disabled = !canSubmit;
    if (this.toolbarButton) {
      this.toolbarButton.disabled = !canSubmit;
    }
  }

  handleKeyDown(event) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      this.form.requestSubmit();
    }
  }

  handleGenerateClick() {
    if (this.toolbarButton?.disabled) return;
    this.form.requestSubmit();
  }

  // 新增：停止当前 fillIntent 请求
  handleCancel() {
    if (this.activeFillController) {
      this.activeFillController.abort();   // 触发 AbortError
    }
  }

  async processInput() {
    const state = chatState.getState();
    if (state.isStreaming) return;

    const conversation = state.conversations.find((item) => item.id === state.activeConversationId) ?? null;
    if (conversation?.ended) {
      this.statusEl.textContent = "当前会话已结束，请新建对话以继续。";
      return;
    }
	
	const rawText = this.textarea.value;
    const content = rawText.trim();
    if (!content) {
      this.statusEl.textContent = "请先输入自然语言描述";
      return;
    }

    const payload = {
      text: rawText,
      attachments: this.attachments.map((item) => ({
        id: item.id,
        name: item.file.name,
        size: item.file.size,
        type: item.file.type,
        url: item.url
      }))
    };

    const userMessage = pushUserMessage(payload);
    if (!userMessage) return;

    this.textarea.value = "";
    this.autoResize();
    this.clearLocalAttachments({ release: false });
    this.fileInput.value = "";

    setStreaming(true);
    if (this.cancelButton) {
      this.cancelButton.hidden = false;
      this.cancelButton.disabled = false;
    }

    // 若上一次还有控制器，先安全取消
    if (this.activeFillController) {
      try { this.activeFillController.abort(); } catch (_) {}
    }
    this.activeFillController = new AbortController();

    try {
      // 取当前选中的前端模型ID（与后端白名单一一对应）
      const appState = chatState.getState();
      const conv = appState.conversations.find(c => c.id === appState.activeConversationId);
      const selectedModelId = conv?.model || appState.selectedModelId; // "deepseek-v1" | "deepseek-r1" | "gpt-4o-mini" | "ally-x1"

	  const response = await fillIntent(content, selectedModelId, {
        signal: this.activeFillController.signal  // 关键：传入 signal
      });

	  const normalized = normalizeIntentResponse(response, { userRequest: content, source: "llm" });
      if (!normalized.intent || typeof normalized.intent !== "object" || Array.isArray(normalized.intent)) {
        throw new Error("后端返回非法 JSON");
      }
      pushAssistantSummary(normalized.summaryText, normalized.intent, { meta: normalized.meta });
    } catch (error) {
      // 识别取消
      if (error && (error.name === "AbortError" || String(error.message || "").toLowerCase().includes("aborted"))) {
        pushAssistantSummary("⏸️ 已取消本次生成。");
      } else {
        pushAssistantSummary(`❌ 生成失败：${error.message}`, null, { meta: { isError: true } });
      }
    } finally {
      setStreaming(false);
      if (this.cancelButton) {
        this.cancelButton.hidden = true;
        this.cancelButton.disabled = true;
      }
      this.activeFillController = null;
      this.textarea.focus();
    }
  }

  handleAttachClick() {
    if (!this.attachButton.disabled) {
      this.fileInput.click();
    }
  }

  handleFileChange(event) {
    const files = Array.from(event.target.files ?? []);
    if (files.length === 0) return;

    const acceptedExtensions = ["stp", "msh"];
    const added = [];
    let hasInvalid = false;

    files.forEach((file) => {
      const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
      if (!acceptedExtensions.includes(extension)) {
        hasInvalid = true;
        return;
      }
      const attachment = {
        id: crypto.randomUUID ? crypto.randomUUID() : `file-${Date.now()}-${Math.random().toString(16).slice(2)}`,
        file,
        url: URL.createObjectURL(file)
      };
      this.attachments.push(attachment);
      added.push(attachment);
    });

    if (added.length > 0) {
      this.renderAttachments();
      const canSubmit = this.canSubmit();
      this.submitButton.disabled = !canSubmit;
      if (this.toolbarButton) this.toolbarButton.disabled = !canSubmit;
      this.autoResize();
    }

    if (hasInvalid) {
      this.statusEl.textContent = "仅支持上传 .stp 与 .msh 文件";
    }

    this.fileInput.value = "";
  }

  handleAttachmentRemove(event) {
    const removeButton = event.target.closest("[data-action=remove-attachment]");
    if (!removeButton) return;
    const id = removeButton.dataset.attachmentId;
    const index = this.attachments.findIndex((item) => item.id === id);
    if (index === -1) return;
    const [removed] = this.attachments.splice(index, 1);
    if (removed?.url) URL.revokeObjectURL(removed.url);
    this.renderAttachments();
    const canSubmit = this.canSubmit();
    this.submitButton.disabled = !canSubmit;
    if (this.toolbarButton) this.toolbarButton.disabled = !canSubmit;
  }

  autoResize() {
    this.textarea.style.height = "auto";
    const maxHeight = 220;
    this.textarea.style.height = `${Math.min(this.textarea.scrollHeight, maxHeight)}px`;
  }

  canSubmit() {
    return Boolean(this.textarea.value.trim());
  }

  renderAttachments() {
    if (!this.attachments.length) {
      this.attachmentList.innerHTML = "";
      this.attachmentList.classList.remove("chat-input__attachments--visible");
      return;
    }

    this.attachmentList.classList.add("chat-input__attachments--visible");
    const fragment = document.createDocumentFragment();

    this.attachments.forEach((item) => {
      const chip = document.createElement("div");
      chip.className = "chat-input__attachment";

      const name = document.createElement("span");
      name.className = "chat-input__attachment-name";
      name.textContent = item.file.name;

      const size = document.createElement("span");
      size.className = "chat-input__attachment-size";
      size.textContent = formatFileSize(item.file.size);

      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "chat-input__attachment-remove";
      remove.dataset.attachmentId = item.id;
      remove.setAttribute("aria-label", `移除附件 ${item.file.name}`);
      remove.innerHTML = icons.close;
      remove.dataset.action = "remove-attachment";

      chip.appendChild(name);
      chip.appendChild(size);
      chip.appendChild(remove);
      fragment.appendChild(chip);
    });

    this.attachmentList.innerHTML = "";
    this.attachmentList.appendChild(fragment);
  }

  clearLocalAttachments(options = {}) {
    const { release = true } = options;
    if (release) {
      this.attachments.forEach((item) => {
        if (item.url) URL.revokeObjectURL(item.url);
      });
    }
    this.attachments = [];
    this.renderAttachments();
  }

  destroy() {
    this.form.removeEventListener("submit", this.handleSubmit);
    this.textarea.removeEventListener("input", this.handleInput);
    this.textarea.removeEventListener("keydown", this.handleKeyDown);
    this.attachButton.removeEventListener("click", this.handleAttachClick);
    this.fileInput.removeEventListener("change", this.handleFileChange);
    this.attachmentList.removeEventListener("click", this.handleAttachmentRemove);
    if (this.toolbarButton) {
      this.toolbarButton.removeEventListener("click", this.handleGenerateClick);
    }
    if (this.cancelButton) {
      this.cancelButton.removeEventListener("click", this.handleCancel);
    }
    this.clearLocalAttachments();
    if (this.unsubscribe) this.unsubscribe();
  }
}
