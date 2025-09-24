import { renderMarkdown } from "../utils/markdown.js";
import { formatFileSize } from "../utils/files.js";
import { applyIntent, fillIntent } from "../services/chatApi.js";
import { pushAssistantSummary } from "../state/chatState.js";
import { normalizeIntentResponse } from "../utils/intentResponse.js";

const timeFormatter = new Intl.DateTimeFormat("zh-CN", {
  hour: "2-digit",
  minute: "2-digit"
});

function escapeHtml(value) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatTime(timestamp) {
  if (!timestamp) {
    return "";
  }
  return timeFormatter.format(new Date(timestamp));
}

export class ChatMessageList {
  constructor(root, stateManager) {
    this.root = root;
    this.stateManager = stateManager;
    this.scroller = this.root;
    this.chatHost = this.root.closest(".chat");
    this.unsubscribe = this.stateManager.subscribe((state) => this.render(state));
  }

  render(state) {
    const { conversations, activeConversationId } = state;
    const conversation = conversations.find((item) => item.id === activeConversationId) ?? null;

    const isEmpty = !conversation || conversation.messages.length === 0;
    this.root.classList.toggle("chat__messages--empty", isEmpty);
    if (this.chatHost) {
      this.chatHost.classList.toggle("chat--empty", isEmpty);
    }

    if (isEmpty) {
      this.renderEmpty();
      return;
    }

    this.root.innerHTML = "";
    const fragment = document.createDocumentFragment();

    conversation.messages.forEach((message) => {
      fragment.appendChild(this.createMessage(message));
    });

    this.root.appendChild(fragment);
    this.scrollToBottom();
  }

  createMessage(message) {
    const article = document.createElement("article");
    article.className = `message message--${message.role}`;
    if (message.role === "assistant" && message.streaming) {
      article.dataset.streaming = "true";
    }

    const avatar = document.createElement("span");
    avatar.className = "message__avatar";
    avatar.textContent = message.role === "assistant" ? "AI" : "我";

    const bubble = document.createElement("div");
    bubble.className = "message__bubble";
    if (message.meta?.isError) {
      bubble.classList.add("message__bubble--error");
    }

    if (Array.isArray(message.attachments) && message.attachments.length > 0) {
      const attachments = document.createElement("div");
      attachments.className = "message__attachments";

      message.attachments.forEach((attachment) => {
        const link = document.createElement("a");
        link.className = "message__attachment";
        link.innerHTML = `
          <span class="message__attachment-icon" aria-hidden="true">📎</span>
          <span class="message__attachment-name">${escapeHtml(attachment.name)}</span>
          <span class="message__attachment-size">${formatFileSize(attachment.size)}</span>
        `;
        link.title = attachment.name;
        if (attachment.url) {
          link.href = attachment.url;
          link.target = "_blank";
          link.rel = "noreferrer noopener";
          link.download = attachment.name;
        } else {
          link.href = "#";
          link.setAttribute("aria-disabled", "true");
        }
        attachments.appendChild(link);
      });

      bubble.appendChild(attachments);
    }

    const content = document.createElement("div");
    content.className = "message__content";
    const collapsible = message.meta?.collapsible_summary;
    if (collapsible && typeof collapsible === "object" && (collapsible.body || collapsible.full_text)) {
      const details = document.createElement("details");
      details.className = "message__summary";
      const summary = document.createElement("summary");
      summary.className = "message__summary-header";
      summary.textContent = collapsible.header || "多层校验结果";
      details.appendChild(summary);
      const body = document.createElement("div");
      body.className = "message__summary-body";
      const bodyText = collapsible.body && collapsible.body.trim()
        ? collapsible.body
        : (collapsible.full_text || message.content || "");
      body.innerHTML = renderMarkdown(bodyText);
      details.appendChild(body);
      content.appendChild(details);
    } else {
      content.innerHTML = renderMarkdown(message.content || "");
    }
    bubble.appendChild(content);

    const intentMeta = message.meta?.intent;
    if (intentMeta && typeof intentMeta === "object" && !Array.isArray(intentMeta)) {
	  bubble.appendChild(this.createIntentPanel(intentMeta, message));
    }

    const meta = document.createElement("div");
    meta.className = "message__meta";
    meta.textContent = formatTime(message.updatedAt ?? message.createdAt);

    if (message.role === "assistant" && message.streaming) {
      const indicator = document.createElement("div");
      indicator.className = "message__indicator";
      indicator.innerHTML = '<span class="message__indicator-dots"><i></i></span><span class="message__indicator-text">正在生成</span>';
      meta.appendChild(indicator);
    }

    const body = document.createElement("div");
    body.className = "message__body";
    body.appendChild(bubble);
    body.appendChild(meta);

    article.appendChild(avatar);
    article.appendChild(body);

    return article;
  }

  createIntentPanel(intent, message) {
    const wrapper = document.createElement("div");
    wrapper.className = "message__intent";

    const controls = document.createElement("div");
    controls.className = "message__intent-controls";

    const toggleBtn = document.createElement("button");
    toggleBtn.type = "button";
    toggleBtn.className = "message__intent-toggle";
    toggleBtn.textContent = "查看 JSON";
    toggleBtn.setAttribute("aria-expanded", "false");

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "message__intent-copy";
    copyBtn.textContent = "复制 JSON";

    const status = document.createElement("span");
    status.className = "message__intent-status";
    status.setAttribute("aria-live", "polite");

    controls.appendChild(toggleBtn);
    controls.appendChild(copyBtn);
    controls.appendChild(status);
	
	wrapper.appendChild(controls);

    const pipelineStatus = message.meta?.pipeline_status ?? "ok";
    const reviewMeta = message.meta?.review ?? null;
    const controlState = message.meta?.intent_control ?? {};
    const missingList = Array.isArray(message.meta?.missing_parameters) ? message.meta.missing_parameters : [];
    const defaultsInfo = message.meta?.intent_defaults ?? null;
    const defaultsOverview = message.meta?.defaults_overview ?? defaultsInfo?.overview ?? null;

    const body = document.createElement("div");
    body.className = "message__intent-body";
    body.hidden = true;

    const pre = document.createElement("pre");
    pre.className = "message__intent-json";
    try {
      pre.textContent = JSON.stringify(intent, null, 2);
    } catch (error) {
      pre.textContent = "无法格式化返回的 JSON";
    }

    body.appendChild(pre);

    if (pipelineStatus === "needs_parameters") {
      const missingSection = this.renderMissingSection(missingList, defaultsOverview);
      if (missingSection) {
        wrapper.appendChild(missingSection);
      }
      const defaultsActions = this.buildDefaultsActions(message, defaultsInfo?.intent ?? null);
      wrapper.appendChild(defaultsActions);
      wrapper.appendChild(body);
      this.attachIntentPreviewEvents({ toggleBtn, copyBtn, status, body, pre });
      return wrapper;
    }

    const actions = document.createElement("div");
	
    actions.className = "message__intent-actions";

    const applyBtn = document.createElement("button");
    applyBtn.type = "button";
    applyBtn.className = "message__intent-apply";
    applyBtn.textContent = "应用";

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "message__intent-cancel";
    cancelBtn.textContent = "取消";

    const actionStatus = document.createElement("span");
    actionStatus.className = "message__intent-action-status";
    actionStatus.setAttribute("aria-live", "polite");

    actions.appendChild(applyBtn);
    actions.appendChild(cancelBtn);
    actions.appendChild(actionStatus);

    let currentStatus = controlState.status ?? (pipelineStatus === "ok" ? "pending" : "blocked");
    const initialFilename = controlState.filename ?? controlState.appliedFilename ?? null;

    const schemaInitialIssues = Array.isArray(reviewMeta?.schema_initial?.issues)
      ? reviewMeta.schema_initial.issues
      : [];
    const schemaFinalIssues = Array.isArray(reviewMeta?.schema_final?.issues)
      ? reviewMeta.schema_final.issues
      : [];
    const reasonerError = typeof reviewMeta?.reasoner_error === "string" ? reviewMeta.reasoner_error : "";

    const describeIssue = (issue) => {
      if (!issue || typeof issue !== "object") return "";
      const path = typeof issue.path === "string" ? issue.path : "";
      const messageText = typeof issue.message === "string" ? issue.message : "";
      return [path, messageText].filter(Boolean).join(" ");
    };

    const setActionStatus = (text, state) => {
      actionStatus.textContent = text || "";
      if (state) {
        actionStatus.dataset.state = state;
      } else {
        actionStatus.removeAttribute("data-state");
      }
    };

    const blockedMessage = () => {
      if (pipelineStatus === "schema_failed" && schemaInitialIssues.length > 0) {
        return `Schema 校验未通过：${describeIssue(schemaInitialIssues[0])}`;
      }
      if (pipelineStatus === "schema_regression" && schemaFinalIssues.length > 0) {
        return `自动修正未通过 Schema 校验：${describeIssue(schemaFinalIssues[0])}`;
      }
      if (pipelineStatus === "reasoner_failed") {
        return reasonerError ? `多层审查失败：${reasonerError}` : "多层审查失败，请人工复核。";
      }
      return "当前结果暂不可应用。";
    };

	const updateActionView = (statusValue, extra = {}) => {
      currentStatus = statusValue;
      switch (statusValue) {
        case "pending":
          applyBtn.disabled = false;
          cancelBtn.disabled = false;
          setActionStatus("", null);
          break;
        case "blocked":
          applyBtn.disabled = true;
          cancelBtn.disabled = false;
          setActionStatus(blockedMessage(), "error");
          break;
        case "applied":
          applyBtn.disabled = true;
          cancelBtn.disabled = true;
          setActionStatus(
            extra.filename
              ? `已应用：${extra.filename}`
              : initialFilename
                ? `已应用：${initialFilename}`
                : "已应用",
            "success"
          );
          break;
        case "cancelled":
          applyBtn.disabled = true;
          cancelBtn.disabled = true;
          setActionStatus("已取消，会话已结束。", "info");
          break;
        default:
          applyBtn.disabled = true;
          cancelBtn.disabled = true;
          setActionStatus("", null);
      }
    };

    updateActionView(currentStatus);

    applyBtn.addEventListener("click", async () => {
      if (applyBtn.disabled) return;
      setActionStatus("保存中…", "info");
      applyBtn.disabled = true;
      cancelBtn.disabled = true;
      try {
        const result = await applyIntent(intent);
        const filename = typeof result?.filename === "string" ? result.filename : "";
        updateActionView("applied", { filename });
        this.stateManager.patchMessageMeta(message.id, {
          intent_control: {
            ...(message.meta?.intent_control ?? {}),
            status: "applied",
            filename: filename || null,
            storage_path: typeof result?.path === "string" ? result.path : null,
            appliedAt: new Date().toISOString()
          }
        });
        const successText = filename ? `✅ 设置已保存：${filename}` : "✅ 设置已保存至 storage";
        pushAssistantSummary(successText);
      } catch (error) {
        const errorMessage = error?.message ?? String(error ?? "未知错误");
        setActionStatus(`保存失败：${errorMessage}`, "error");
        if (currentStatus === "blocked") {
          applyBtn.disabled = true;
          cancelBtn.disabled = false;
        } else {
          applyBtn.disabled = false;
          cancelBtn.disabled = false;
        }
      }
    });

    cancelBtn.addEventListener("click", () => {
      if (cancelBtn.disabled) return;
      updateActionView("cancelled");
      this.stateManager.patchMessageMeta(message.id, {
        intent_control: {
          ...(message.meta?.intent_control ?? {}),
          status: "cancelled",
          cancelledAt: new Date().toISOString()
        }
      });
      this.stateManager.endConversationByMessageId(message.id);
      pushAssistantSummary("🛑 已取消，本会话已结束。");
    });

    wrapper.appendChild(actions);
    wrapper.appendChild(body);
	this.attachIntentPreviewEvents({ toggleBtn, copyBtn, status, body, pre });
    return wrapper;
  }

  renderMissingSection(missingList, overview) {
    if ((!Array.isArray(missingList) || missingList.length === 0) && (!overview || typeof overview !== "object")) {
      return null;
    }
    const box = document.createElement("div");
    box.className = "message__intent-missing";

    const title = document.createElement("div");
    title.className = "message__intent-missing-title";
    title.textContent = Array.isArray(missingList) && missingList.length > 0
      ? `待补充参数（${missingList.length} 项）`
      : "默认建议";
    box.appendChild(title);

    if (Array.isArray(missingList) && missingList.length > 0) {
      const list = document.createElement("ul");
      list.className = "message__intent-missing-list";
      missingList.forEach((item) => {
        if (!item || typeof item !== "object") return;
        const label = typeof item.label === "string" && item.label.trim()
          ? item.label.trim()
          : (typeof item.group === "string" ? item.group : "参数");
        const detail = typeof item.detail === "string" ? item.detail.trim() : "";
        const suggestionText = typeof item.suggested?.text === "string" ? item.suggested.text.trim() : "";

        const li = document.createElement("li");
        const labelEl = document.createElement("strong");
        labelEl.textContent = label;
        li.appendChild(labelEl);

        if (detail) {
          const detailEl = document.createElement("span");
          detailEl.className = "message__intent-missing-detail";
          detailEl.textContent = `：${detail}`;
          li.appendChild(detailEl);
        }

        if (suggestionText) {
          const suggestionEl = document.createElement("span");
          suggestionEl.className = "message__intent-missing-suggestion";
          suggestionEl.textContent = `（建议：${suggestionText}）`;
          li.appendChild(suggestionEl);
        }

        list.appendChild(li);
      });
      box.appendChild(list);
    }

    const defaultsText = [];
    if (overview && typeof overview === "object") {
      if (typeof overview.geometry_text === "string" && overview.geometry_text.trim()) {
        defaultsText.push(`几何：${overview.geometry_text.trim()}`);
      }
      if (typeof overview.heat_text === "string" && overview.heat_text.trim()) {
        defaultsText.push(`热载荷：${overview.heat_text.trim()}`);
      }
    }

    if (defaultsText.length > 0) {
      const defaultsBox = document.createElement("div");
      defaultsBox.className = "message__intent-defaults";
      const caption = document.createElement("div");
      caption.className = "message__intent-defaults-title";
      caption.textContent = "推荐默认值";
      defaultsBox.appendChild(caption);

      const defaultsList = document.createElement("ul");
      defaultsText.forEach((text) => {
        const li = document.createElement("li");
        li.textContent = text;
        defaultsList.appendChild(li);
      });
      defaultsBox.appendChild(defaultsList);
      box.appendChild(defaultsBox);
    }

    return box;
  }

  buildDefaultsActions(message, defaultsIntent) {
    const container = document.createElement("div");
    container.className = "message__intent-actions message__intent-actions--collecting";

    const button = document.createElement("button");
    button.type = "button";
    button.className = "message__intent-default";
    button.textContent = "用默认值补齐";
    const hasDefaults = defaultsIntent && typeof defaultsIntent === "object" && !Array.isArray(defaultsIntent);
    if (!hasDefaults) {
      button.disabled = true;
    }

    const status = document.createElement("span");
    status.className = "message__intent-action-status";
    status.setAttribute("aria-live", "polite");

    button.addEventListener("click", () => {
      if (!hasDefaults || button.disabled) return;
      this.handleApplyDefaults(message, defaultsIntent, button, status);
    });

    container.appendChild(button);
    container.appendChild(status);
    return container;
  }

  attachIntentPreviewEvents({ toggleBtn, copyBtn, status, body, pre }) {
    let statusTimer = null;
    toggleBtn.addEventListener("click", () => {
      const willShow = body.hidden;
      body.hidden = !willShow;
      toggleBtn.textContent = willShow ? "收起 JSON" : "查看 JSON";
      toggleBtn.setAttribute("aria-expanded", willShow ? "true" : "false");
      if (willShow) {
        status.textContent = "";
        status.removeAttribute("data-state");
        this.scrollToBottom();
      }
    });

    copyBtn.addEventListener("click", async () => {
      const jsonText = pre.textContent ?? "";
      try {
        if (!navigator.clipboard || typeof navigator.clipboard.writeText !== "function") {
          throw new Error("clipboard unsupported");
        }
        await navigator.clipboard.writeText(jsonText);
        status.textContent = "已复制";
        status.dataset.state = "success";
      } catch (error) {
        status.textContent = "复制失败";
        status.dataset.state = "error";
      }

      if (statusTimer) {
        clearTimeout(statusTimer);
      }
      statusTimer = setTimeout(() => {
        status.textContent = "";
        status.removeAttribute("data-state");
      }, 2000);
    });
  }

  async handleApplyDefaults(message, defaultsIntent, button, statusEl) {
    const originalText = button.textContent;
    button.disabled = true;
    button.classList.add("is-loading");
    button.textContent = "补齐中…";
    statusEl.textContent = "正在使用默认值补齐…";
    statusEl.dataset.state = "info";

    this.stateManager.patchMessageMeta(message.id, {
      intent_control: {
        ...(message.meta?.intent_control ?? {}),
        status: "collecting",
        applyingDefaultsAt: new Date().toISOString()
      }
    });

    const state = this.stateManager.getState();
    const conversation = state.conversations.find((conv) => conv.messages.some((item) => item.id === message.id)) ?? null;
    const modelId = conversation?.model || state.selectedModelId || state.models[0]?.id || "";
    const userRequest = typeof message.meta?.intent_control?.user_request === "string"
      ? message.meta.intent_control.user_request
      : "";

    if (!modelId) {
      statusEl.textContent = "未找到可用求解器配置";
      statusEl.dataset.state = "error";
      button.disabled = false;
      button.classList.remove("is-loading");
      button.textContent = originalText;
      return;
    }

    try {
      this.stateManager.setStreaming(true);
      const response = await fillIntent(userRequest, modelId, { clientIntent: defaultsIntent });
      const normalized = normalizeIntentResponse(response, { userRequest, source: "defaults" });
      if (!normalized.intent || typeof normalized.intent !== "object" || Array.isArray(normalized.intent)) {
        throw new Error("后端返回非法 JSON");
      }
      pushAssistantSummary(normalized.summaryText, normalized.intent, { meta: normalized.meta });
      statusEl.textContent = "默认值已补齐";
      statusEl.dataset.state = "success";
      button.textContent = "已补齐";
    } catch (error) {
      const messageText = error?.message ?? String(error ?? "未知错误");
      statusEl.textContent = `补齐失败：${messageText}`;
      statusEl.dataset.state = "error";
      button.disabled = false;
      button.textContent = originalText;
    } finally {
      button.classList.remove("is-loading");
      this.stateManager.setStreaming(false);
    }
  }

  renderEmpty() {
    this.root.innerHTML = `
      <div class="empty-state">
        <span class="empty-state__badge">AI 建议</span>
        <h2 class="empty-state__title">输入你的目标，我们来共创提示词</h2>
        <p class="empty-state__tips">
          试着描述业务背景、目标用户或者希望模型扮演的角色，例如：<br />
          <code>帮我把面向新用户的欢迎流程拆成 3 步，给出文案示例</code>
        </p>
      </div>
    `;
    if (this.scroller) {
      this.scroller.scrollTop = 0;
    }
  }

  scrollToBottom() {
    requestAnimationFrame(() => {
      if (!this.scroller) {
        return;
      }
      const maxScroll = this.scroller.scrollHeight - this.scroller.clientHeight;
      this.scroller.scrollTop = maxScroll > 0 ? maxScroll : 0;
    });
  }

  destroy() {
    if (this.unsubscribe) {
      this.unsubscribe();
    }
  }
}