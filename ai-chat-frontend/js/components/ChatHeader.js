// js/components/ChatHeader.js
import { chatState } from "../state/chatState.js";
import { icons } from "../utils/icons.js";
import { getProfiles } from "../services/chatApi.js";

const rtf = new Intl.RelativeTimeFormat("zh-CN", { numeric: "auto" });
const PROFILE_STORAGE_KEY = "cfd_profile_slug";
const DEFAULT_PROFILE_SLUG = "coolingplate-openfoam-bmesh-v1";

function formatMessageSummary(conversation) {
  if (!conversation) return "准备就绪，随时开始新的创意探索。";
  if (conversation.ended) return "会话已结束，请新建对话。";
  const messageCount = conversation.messages.length;
  if (messageCount === 0) return "还没有消息，输入目标即可开始。";
  const lastUpdated = conversation.updatedAt ?? conversation.createdAt;
  const delta = new Date(lastUpdated).getTime() - Date.now();
  const minutes = Math.round(delta / 60000);
  if (Math.abs(minutes) < 1) return "刚刚";
  if (Math.abs(minutes) < 60) return rtf.format(minutes, "minute");
  const hours = Math.round(delta / 3600000);
  if (Math.abs(hours) < 24) return rtf.format(hours, "hour");
  const days = Math.round(delta / 86400000);
  return rtf.format(days, "day");
}

function labelOf(id, models) {
  const m = models.find((x) => x.id === id);
  return m ? m.label : id || "未选择";
}

export class ChatHeader {
  constructor(root) {
    this.root = root;

    // UI 状态
    this.modelSignature = "";
    this.isModelMenuOpen = false;

    this.solverProfiles = []; // 从后端获取
    this.solverSignature = "";
    this.isSolverMenuOpen = false;
    this.selectedProfileSlug = localStorage.getItem(PROFILE_STORAGE_KEY) || DEFAULT_PROFILE_SLUG;

    // 事件绑定
    this.handleThemeToggle = this.handleThemeToggle.bind(this);
    this.handleSidebarToggle = this.handleSidebarToggle.bind(this);

    this.handleModelButton = this.handleModelButton.bind(this);
    this.handleSolverButton = this.handleSolverButton.bind(this);

    this.handleDocClick = this.handleDocClick.bind(this);
    this.handleKeydown = this.handleKeydown.bind(this);

    this.renderBase();

    // refs
    this.titleEl = this.root.querySelector(".chat-header__title");
    this.subtitleEl = this.root.querySelector(".chat-header__subtitle");
    this.themeButton = this.root.querySelector("[data-action=toggle-theme]");
    this.sidebarToggle = this.root.querySelector("[data-action=toggle-sidebar]");

    // model dropdown refs（通过 data-component 区分两个下拉）
    this.modelWrap = this.root.querySelector('[data-component="model-select"]');
    this.modelButton = this.modelWrap.querySelector(".model-select__button");
    this.modelLabel = this.modelWrap.querySelector(".model-select__label");
    this.modelMenu = this.modelWrap.querySelector(".model-select__menu");

    // solver dropdown refs（与模型共享同一套样式类名）
    this.solverWrap = this.root.querySelector('[data-component="solver-select"]');
    this.solverButton = this.solverWrap.querySelector(".model-select__button");
    this.solverLabel = this.solverWrap.querySelector(".model-select__label");
    this.solverMenu = this.solverWrap.querySelector(".model-select__menu");

    // bind events
    this.themeButton.addEventListener("click", this.handleThemeToggle);
    this.sidebarToggle.addEventListener("click", this.handleSidebarToggle);
    this.modelButton.addEventListener("click", this.handleModelButton);
    this.solverButton.addEventListener("click", this.handleSolverButton);
    document.addEventListener("click", this.handleDocClick, { passive: true });
    document.addEventListener("keydown", this.handleKeydown);

    // 订阅全局状态
    this.unsubscribe = chatState.subscribe((state) => this.render(state));

    // 拉取可用求解器列表
    this.bootstrapProfiles();
  }

  async bootstrapProfiles() {
    try {
      const { items } = await getProfiles();
      this.solverProfiles = Array.isArray(items) ? items : [];
      // 设置初始标签
      const cur = this.solverProfiles.find((p) => p.slug === this.selectedProfileSlug);
      this.solverLabel.textContent = cur ? cur.label : "OpenFOAM + 自动 blockMesh";
      // 生成菜单
      this.rebuildSolverMenu();
    } catch (e) {
      console.warn("[ChatHeader] 获取求解器列表失败：", e);
      this.solverProfiles = [
        { slug: "coolingplate-openfoam-bmesh-v1", label: "OpenFOAM + 自动 blockMesh", family: "openfoam" },
        { slug: "coolingplate-mesh-v1", label: "Fluent + 外部网格 (.msh)", family: "fluent" },
      ];
      this.rebuildSolverMenu();
    }
  }

  renderBase() {
    this.root.innerHTML = `
      <div class="chat-header">
        <button type="button" class="chat-header__sidebar-toggle" data-action="toggle-sidebar" aria-label="展开或收起侧边栏">
          ${icons.menu}
        </button>

        <div class="chat-header__title-group">
          <h1 class="chat-header__title">AI 协作空间</h1>
          <p class="chat-header__subtitle">准备就绪，随时开始新的创意探索。</p>
        </div>

        <div class="chat-header__actions">
          <!-- 求解器选择（新） -->
          <div class="chat-header__solver">
            <span class="chat-header__solver-label">求解器</span>
            <div class="model-select" data-component="solver-select">
              <button type="button" class="model-select__button" aria-haspopup="listbox" aria-expanded="false">
                <span class="model-select__chip">
                  <span class="model-select__icon" aria-hidden="true">${icons.model}</span>
                  <span class="model-select__label">OpenFOAM + 自动 blockMesh</span>
                </span>
                <span class="model-select__caret" aria-hidden="true"></span>
              </button>
              <ul class="model-select__menu" role="listbox" tabindex="-1" hidden></ul>
            </div>
          </div>

          <!-- 推理模型选择（原有） -->
          <div class="chat-header__model">
            <span class="chat-header__model-label">推理模型</span>
            <div class="model-select" data-component="model-select">
              <button type="button" class="model-select__button" aria-haspopup="listbox" aria-expanded="false">
                <span class="model-select__chip">
                  <span class="model-select__icon" aria-hidden="true">${icons.model}</span>
                  <span class="model-select__label">—</span>
                </span>
                <span class="model-select__caret" aria-hidden="true"></span>
              </button>
              <ul class="model-select__menu" role="listbox" tabindex="-1" hidden></ul>
            </div>
          </div>

          <button type="button" class="chat-header__theme-toggle" data-action="toggle-theme" aria-label="切换主题">
            ${icons.sun}
          </button>
        </div>
      </div>
    `;
  }

  // ---------- 渲染 ----------
  render(state) {
    const { conversations, activeConversationId, models, theme, isStreaming, selectedModelId } = state;
    const conversation = conversations.find((item) => item.id === activeConversationId) ?? null;
	const conversationEnded = conversation?.ended === true;

    // 标题与副标题
    this.titleEl.textContent = conversation?.title || "AI 协作空间";
    this.subtitleEl.textContent = formatMessageSummary(conversation);

    // 模型下拉（原有逻辑）
    const activeId = conversation?.model ?? selectedModelId ?? models[0]?.id ?? "";
    this.modelLabel.textContent = labelOf(activeId, models);

    const sig = models.map((m) => `${m.id}:${m.label}`).join("|");
    if (sig !== this.modelSignature) {
      this.modelMenu.innerHTML = models
        .map(
          (m) => `
            <li class="model-select__option" role="option"
                aria-selected="${m.id === activeId ? "true" : "false"}"
                data-id="${m.id}">
              <span class="model-select__badge" aria-hidden="true">★</span>
              <span class="model-select__text">${m.label}</span>
              ${m.id === activeId ? '<span class="model-select__check" aria-hidden="true">✓</span>' : ""}
            </li>`
        )
        .join("");
      this.modelMenu.querySelectorAll(".model-select__option").forEach((li) => {
        li.addEventListener("click", () => {
          const id = li.getAttribute("data-id");
          chatState.setConversationModel(id);
          this.closeModelMenu(true);
        });
      });
      this.modelSignature = sig;
    } else {
      // 仅同步选中态
      this.modelMenu.querySelectorAll(".model-select__option").forEach((li) => {
        const id = li.getAttribute("data-id");
        li.setAttribute("aria-selected", id === activeId ? "true" : "false");
        const hasCheck = !!li.querySelector(".model-select__check");
        if (id === activeId && !hasCheck) {
          li.insertAdjacentHTML("beforeend", '<span class="model-select__check" aria-hidden="true">✓</span>');
        } else if (id !== activeId && hasCheck) {
          li.querySelector(".model-select__check").remove();
        }
      });
    }

    // 生成中禁用两个下拉
    [this.modelButton, this.solverButton].forEach((btn) => {
	  const disabled = isStreaming || conversationEnded;
      btn.disabled = disabled;
      btn.setAttribute("aria-disabled", disabled ? "true" : "false");
    });
	if (isStreaming || conversationEnded) {
      this.closeModelMenu(false);
      this.closeSolverMenu(false);
    }

    // 主题图标
    if (theme === "dark") {
      this.themeButton.innerHTML = icons.sun;
      this.themeButton.setAttribute("aria-label", "切换到浅色模式");
    } else {
      this.themeButton.innerHTML = icons.moon;
      this.themeButton.setAttribute("aria-label", "切换到深色模式");
    }
  }

  // ---------- 求解器菜单 ----------
  rebuildSolverMenu() {
    const sig = this.solverProfiles.map((p) => `${p.slug}:${p.label}`).join("|");
    if (sig === this.solverSignature) return;
    this.solverMenu.innerHTML = this.solverProfiles
      .map(
        (p) => `
        <li class="model-select__option" role="option"
            aria-selected="${p.slug === this.selectedProfileSlug ? "true" : "false"}"
            data-slug="${p.slug}">
          <span class="model-select__badge" aria-hidden="true">Σ</span>
          <span class="model-select__text">${p.label}</span>
          ${p.slug === this.selectedProfileSlug ? '<span class="model-select__check" aria-hidden="true">✓</span>' : ""}
        </li>`
      )
      .join("");
    this.solverMenu.querySelectorAll(".model-select__option").forEach((li) => {
      li.addEventListener("click", () => {
        const slug = li.getAttribute("data-slug");
        this.selectedProfileSlug = slug;
        localStorage.setItem(PROFILE_STORAGE_KEY, slug);
        const cur = this.solverProfiles.find((p) => p.slug === slug);
        this.solverLabel.textContent = cur ? cur.label : slug;
        this.solverMenu.querySelectorAll(".model-select__option").forEach((li2) => {
          const s = li2.getAttribute("data-slug");
          li2.setAttribute("aria-selected", s === slug ? "true" : "false");
          const has = !!li2.querySelector(".model-select__check");
          if (s === slug && !has) li2.insertAdjacentHTML("beforeend", '<span class="model-select__check" aria-hidden="true">✓</span>');
          if (s !== slug && has) li2.querySelector(".model-select__check").remove();
        });
        this.closeSolverMenu(true);
      });
    });
    this.solverSignature = sig;
  }

  // ---------- 交互 ----------
  handleThemeToggle() { chatState.toggleTheme(); }
  handleSidebarToggle() { document.body.classList.toggle("sidebar-open"); }
  handleModelButton() { if (!this.modelButton.disabled) this.toggleModelMenu(); }
  handleSolverButton() { if (!this.solverButton.disabled) this.toggleSolverMenu(); }

  toggleModelMenu() {
    const isOpen = !this.isModelMenuOpen;
    this.modelWrap.classList.toggle("is-open", isOpen);
    this.modelButton.setAttribute("aria-expanded", String(isOpen));
    this.modelMenu.hidden = !isOpen;
    if (isOpen) this.modelMenu.focus({ preventScroll: true });
    this.isModelMenuOpen = isOpen;
  }
  closeModelMenu(focusBtn = false) {
    if (!this.isModelMenuOpen) return;
    this.modelWrap.classList.remove("is-open");
    this.modelButton.setAttribute("aria-expanded", "false");
    this.modelMenu.hidden = true;
    this.isModelMenuOpen = false;
    if (focusBtn) this.modelButton.focus();
  }

  toggleSolverMenu() {
    const isOpen = !this.isSolverMenuOpen;
    this.solverWrap.classList.toggle("is-open", isOpen);
    this.solverButton.setAttribute("aria-expanded", String(isOpen));
    this.solverMenu.hidden = !isOpen;
    if (isOpen) this.solverMenu.focus({ preventScroll: true });
    this.isSolverMenuOpen = isOpen;
  }
  closeSolverMenu(focusBtn = false) {
    if (!this.isSolverMenuOpen) return;
    this.solverWrap.classList.remove("is-open");
    this.solverButton.setAttribute("aria-expanded", "false");
    this.solverMenu.hidden = true;
    this.isSolverMenuOpen = false;
    if (focusBtn) this.solverButton.focus();
  }

  handleDocClick(e) {
    if (!this.modelWrap || !this.solverWrap) return;
    if (!this.modelWrap.contains(e.target)) this.closeModelMenu(false);
    if (!this.solverWrap.contains(e.target)) this.closeSolverMenu(false);
  }
  handleKeydown(e) { if (e.key === "Escape") { this.closeModelMenu(true); this.closeSolverMenu(true); } }

  destroy() {
    document.removeEventListener("click", this.handleDocClick);
    document.removeEventListener("keydown", this.handleKeydown);
    this.themeButton.removeEventListener("click", this.handleThemeToggle);
    this.sidebarToggle.removeEventListener("click", this.handleSidebarToggle);
    this.modelButton.removeEventListener("click", this.handleModelButton);
    this.solverButton.removeEventListener("click", this.handleSolverButton);
    if (this.unsubscribe) this.unsubscribe();
  }
}
