/** База URL API (пустая = тот же origin). Для прокси: window.MR_API_BASE = "https://host/prefix". */
const API =
  typeof window !== "undefined" && window.MR_API_BASE != null
    ? String(window.MR_API_BASE).replace(/\/$/, "")
    : "";

const STORAGE_PROJECT_KEY = "mr_project_id";
const SESSION_WORKSPACE_KEY = "mr_in_workspace";

let appConfig = { fields: [], lists: {}, file_fields: [] };
let workingConfig = null;
let isAdmin = false;
let currentFilter = "all";
let letters = [];
let editingId = null;
let files = [];
let fileFilter = "all";
let editingFileId = null;
let currentProjectId = 1;
let settingsPane = "password";
let letterRelations = [];
/** После входа с экрана «Настройки администратора» открыть раздел «Проекты». */
let preferProjectsPaneAfterLogin = false;

/** Сохранённые фильтры (кэш для модального окна). */
let savedFiltersList = [];
/** Выбранный сохранённый фильтр и доп. правила (реестр писем). */
let letterSavedFilterId = "";
let letterRulesQuick = [];
/** То же для реестра файлов. */
let fileSavedFilterId = "";
let fileRulesQuick = [];
let filterModalEntity = "letters";

const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];

function readStoredProjectId() {
  const raw = localStorage.getItem(STORAGE_PROJECT_KEY);
  const n = parseInt(raw || "1", 10);
  return Number.isFinite(n) && n >= 1 ? n : 1;
}

function projectQuery(extra = {}) {
  const p = new URLSearchParams();
  p.set("project_id", String(currentProjectId));
  for (const [k, v] of Object.entries(extra)) {
    if (v != null && v !== "") p.set(k, String(v));
  }
  return "?" + p.toString();
}

async function api(path, opts = {}) {
  const url = API + path;
  const method = String(opts.method || "GET").toUpperCase();
  const res = await fetch(url, {
    credentials: "include",
    headers: { "Content-Type": "application/json", ...(opts.headers || {}) },
    ...opts,
  });
  if (!res.ok) {
    let detail = (res.statusText || "").trim();
    try {
      const j = await res.json();
      if (j.detail != null) {
        detail = typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail);
      }
    } catch {
      /* не JSON — оставляем statusText */
    }
    const d = String(detail).trim() || `HTTP ${res.status}`;
    let msg;
    if (
      res.status === 404 &&
      (/^not found$/i.test(d) || d === "")
    ) {
      msg =
        `Не найдено (404) ${method} ${path}. ` +
        "Откройте приложение с того же адреса, на котором запущен сервер (например http://127.0.0.1:8000/), " +
        "перезапустите backend с актуальным кодом или задайте window.MR_API_BASE на корень API.";
    } else {
      msg = `${res.status} ${method} ${path}: ${d}`;
    }
    throw new Error(msg);
  }
  if (res.status === 204) return null;
  const ct = res.headers.get("content-type");
  if (ct && ct.includes("application/json")) return res.json();
  return res.text();
}

function deepClone(o) {
  return JSON.parse(JSON.stringify(o));
}

function fmtDate(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function fmtDateOnly(iso) {
  if (!iso) return "—";
  const d = new Date(iso + "T12:00:00");
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("ru-RU");
}

function listOptions(listName) {
  return appConfig.lists[listName] || [];
}

function optionLabel(listName, value) {
  const o = listOptions(listName).find((x) => x.value === value);
  return o ? o.label : value || "—";
}

function tableFields() {
  return (appConfig.fields || []).filter((f) => f.show_table);
}

function formFields() {
  return (appConfig.fields || []).filter((f) => f.show_form);
}

function tableFileFields() {
  return (appConfig.file_fields || []).filter((f) => f.show_table !== false);
}

function formFileFields() {
  return (appConfig.file_fields || []).filter((f) => f.show_form !== false && f.key !== "registry_number");
}

/** Встроенные поля файла, для которых в UI можно выбрать text / textarea. */
const FILE_BUILTIN_STRING_KEYS = new Set(["counterparty", "file_names", "notes"]);

function fileFieldBuiltin(f) {
  const bt = appConfig.meta?.file_builtin_types || {};
  return bt[f.key] !== undefined;
}

function builtinColumn(f) {
  const bt = appConfig.meta?.builtin_types || {};
  return bt[f.key] !== undefined;
}

function formWidthClass(f) {
  const w = String(f.form_width || "full").toLowerCase();
  if (w === "half") return "form-span-half";
  if (w === "third") return "form-span-third";
  return "form-span-full";
}

function makeFieldShell(f) {
  const div = document.createElement("div");
  div.className = "form-field " + formWidthClass(f);
  return div;
}

function reqAttr(f) {
  const inForm = f.show_form !== false;
  return f.required && inForm ? " required" : "";
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeAttr(s) {
  return escapeHtml(s).replace(/'/g, "&#39;");
}

/** Для href: http(s), mailto, относительные пути; иначе добавляем https:// */
function safeHrefForLink(raw) {
  const t = String(raw).trim();
  if (!t) return "";
  const lower = t.toLowerCase();
  if (lower.startsWith("http://") || lower.startsWith("https://") || lower.startsWith("mailto:")) return t;
  if (t.startsWith("/") || t.startsWith("./") || t.startsWith("../")) return t;
  if (t.includes("://")) return t;
  return "https://" + t.replace(/^\/+/, "");
}

/** Похоже ли строка на путь к файлу/папке (для необязательной ссылки в реестре файлов). */
function looksLikeFilesystemPath(raw) {
  const t = String(raw).trim();
  if (!t) return false;
  if (/^file:/i.test(t)) return true;
  if (t.startsWith("/")) return true;
  if (/^[a-zA-Z]:[\\/]/.test(t)) return true;
  if (t.startsWith("\\\\")) return true;
  return false;
}

/** Каталог из полного пути к файлу (после выбора папки, если браузер отдал File.path). */
function dirnameFromFsPath(p) {
  if (!p) return "";
  const s = String(p).replace(/\\/g, "/");
  const i = s.lastIndexOf("/");
  if (i <= 0) return s;
  return s.slice(0, i);
}

/** Кнопки «Выбрать папку» / «Вставить» для полей type=path. */
function wirePathFieldPickers(wrap) {
  if (!wrap) return;
  wrap.querySelectorAll(".js-path-dir-input").forEach((hid) => {
    hid.addEventListener("change", (e) => {
      const id = hid.getAttribute("data-input-id");
      const textInp = id ? document.getElementById(id) : null;
      const files = e.target.files;
      e.target.value = "";
      if (!textInp || !files?.length) return;
      const f = files[0];
      if (typeof f.path === "string" && f.path.length) {
        textInp.value = dirnameFromFsPath(f.path);
        return;
      }
      alert(
        "Браузер не передал полный путь к папке. Укажите или вставьте путь вручную " +
          "(в файловом менеджере: откройте папку, Ctrl+L в адресной строке, копирование)."
      );
    });
  });
  wrap.querySelectorAll(".js-path-pick-dir").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-input-id");
      const textInp = id ? document.getElementById(id) : null;
      if (!textInp) return;
      const openHiddenDir = () => {
        const hid = [...wrap.querySelectorAll(".js-path-dir-input")].find(
          (x) => x.getAttribute("data-input-id") === id
        );
        hid?.click();
      };
      if (typeof window.showDirectoryPicker === "function") {
        try {
          const dir = await window.showDirectoryPicker();
          const name = dir.name || "папка";
          const cur = textInp.value.trim();
          const entered = prompt(
            `Браузер не передаёт полный путь к диску.\nВыбрана папка «${name}». Вставьте полный путь (в менеджере файлов: откройте папку, Ctrl+L в адресной строке, копировать):`,
            cur
          );
          if (entered != null && String(entered).trim()) textInp.value = String(entered).trim();
        } catch (e) {
          if (e && e.name === "AbortError") return;
          openHiddenDir();
        }
        return;
      }
      openHiddenDir();
    });
  });
  wrap.querySelectorAll(".js-path-paste").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-input-id");
      const textInp = id ? document.getElementById(id) : null;
      if (!textInp) return;
      if (!navigator.clipboard?.readText) {
        textInp.focus();
        return;
      }
      try {
        const t = await navigator.clipboard.readText();
        if (t) textInp.value = t.trim();
      } catch {
        textInp.focus();
      }
    });
  });
}

function pathStringToFileHref(raw) {
  const t = String(raw).trim();
  if (!t) return "";
  if (/^file:/i.test(t)) return t;
  let p = t.replace(/\\/g, "/");
  if (p.startsWith("//")) {
    return "file:" + encodeURI(p);
  }
  if (/^[a-zA-Z]:\//.test(p)) {
    p = "/" + p;
  } else if (!p.startsWith("/")) {
    p = "/" + p;
  }
  return "file://" + encodeURI(p);
}

const FILTER_OPS = [
  { value: "eq", label: "равно" },
  { value: "neq", label: "не равно" },
  { value: "contains", label: "содержит" },
  { value: "startswith", label: "начинается с" },
  { value: "endswith", label: "заканчивается на" },
  { value: "empty", label: "пусто" },
  { value: "not_empty", label: "не пусто" },
  { value: "in", label: "один из (через запятую)" },
  { value: "gt", label: "больше" },
  { value: "lt", label: "меньше" },
];

function showToast(msg, ms = 5200) {
  const el = $("#toast");
  if (!el) return;
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add("hidden"), ms);
}

function colStorageKey(entity) {
  return `mr_colw_${entity}_${currentProjectId}`;
}

function loadColWidths(entity, keys) {
  try {
    const raw = localStorage.getItem(colStorageKey(entity));
    if (!raw) return {};
    const o = JSON.parse(raw);
    return typeof o === "object" && o ? o : {};
  } catch {
    return {};
  }
}

function saveColWidths(entity, obj) {
  try {
    localStorage.setItem(colStorageKey(entity), JSON.stringify(obj));
  } catch {
    /* ignore */
  }
}

function attachTableResize(table, entity, keys) {
  if (!table) return;
  const cols = [...table.querySelectorAll("colgroup col")];
  const thead = table.querySelector("thead tr");
  if (!thead) return;
  const ths = [...thead.querySelectorAll("th")];
  ths.forEach((th, i) => {
    const handle = th.querySelector(".col-resizer");
    if (!handle || th.classList.contains("col-actions")) return;
    handle.onmousedown = (e) => {
      e.preventDefault();
      const col = cols[i];
      if (!col) return;
      const startX = e.clientX;
      const startW = col.getBoundingClientRect().width;
      const move = (ev) => {
        const dx = ev.clientX - startX;
        const nw = Math.max(40, startW + dx);
        col.style.width = `${nw}px`;
      };
      const up = () => {
        document.removeEventListener("mousemove", move);
        document.removeEventListener("mouseup", up);
        const obj = {};
        cols.forEach((c, j) => {
          const k = keys[j];
          const w = c.offsetWidth;
          if (k && w) obj[k] = Math.round(w);
        });
        saveColWidths(entity, obj);
      };
      document.addEventListener("mousemove", move);
      document.addEventListener("mouseup", up);
    };
  });
}

function initLetterTableColumns() {
  const cols = tableFields();
  const keys = [...cols.map((f) => f.key), "__actions"];
  const table = $("#letter-table");
  const cg = $("#letter-colgroup");
  if (!table || !cg) return;
  const saved = loadColWidths("letters", keys);
  cg.innerHTML = keys
    .map((k) => {
      const w = saved[k];
      const st = w ? ` style="width:${w}px"` : "";
      return `<col data-col-key="${escapeAttr(k)}"${st} />`;
    })
    .join("");
  attachTableResize(table, "letters", keys);
}

function initFileTableColumns() {
  const cols = tableFileFields();
  const keys = [...cols.map((f) => f.key), "__actions"];
  const table = $("#file-table");
  const cg = $("#file-colgroup");
  if (!table || !cg) return;
  const saved = loadColWidths("files", keys);
  cg.innerHTML = keys
    .map((k) => {
      const w = saved[k];
      const st = w ? ` style="width:${w}px"` : "";
      return `<col data-col-key="${escapeAttr(k)}"${st} />`;
    })
    .join("");
  attachTableResize(table, "files", keys);
}

function renderFileTableHead() {
  const thead = $("#file-head");
  if (!thead) return;
  const cols = tableFileFields();
  const ths = cols
    .map(
      (f) =>
        `<th data-col-key="${escapeAttr(f.key)}"><span class="th-inner">${escapeHtml(f.label)}</span><span class="col-resizer" aria-hidden="true"></span></th>`
    )
    .join("");
  thead.innerHTML = `<tr>${ths}<th class="col-actions" data-col-key="__actions"><span class="th-inner"></span></th></tr>`;
}

function cellValueFile(row, f) {
  const key = f.key;
  if (key === "direction") {
    return row.direction === "incoming"
      ? '<span class="badge badge-in">Получен</span>'
      : '<span class="badge badge-out">Отправлен</span>';
  }
  if (key === "registered_at") return `<span class="mono">${fmtDate(row.registered_at)}</span>`;
  if (key === "registry_number") return `<span class="mono">${escapeHtml(row.registry_number)}</span>`;
  if (key === "letter_id") {
    const v = row.letter_id;
    return v ? `<span class="mono">#${v}</span>` : "—";
  }
  if (key === "storage_ref") {
    const stor = row.storage_ref;
    if (!stor) return "—";
    return looksLikeFilesystemPath(stor)
      ? `<button type="button" class="cell-path-btn js-local-path" data-path="${escapeAttr(String(stor))}">${escapeHtml(stor)}</button>`
      : escapeHtml(stor);
  }
  if (key === "file_names") {
    const v = row.file_names;
    if (!v) return "—";
    if (f.type === "textarea") {
      return `<div class="cell-subject"><span title="${escapeAttr(v)}" style="white-space:pre-wrap">${escapeHtml(v)}</span></div>`;
    }
    return `<div class="cell-subject"><span title="${escapeAttr(v)}">${escapeHtml(v)}</span></div>`;
  }
  if (key === "title" || key === "counterparty") {
    const v = row[key];
    if (v === null || v === undefined || v === "") return "—";
    if (f.type === "textarea") {
      return `<div class="cell-subject"><span style="white-space:pre-wrap">${escapeHtml(String(v))}</span></div>`;
    }
    return escapeHtml(String(v));
  }
  if (key === "notes") {
    const v = row.notes;
    if (!v) return "—";
    if (f.type !== "text") {
      return `<div class="cell-subject"><span style="white-space:pre-wrap">${escapeHtml(String(v))}</span></div>`;
    }
    return escapeHtml(String(v));
  }
  if (!fileFieldBuiltin(f)) {
    const raw = (row.custom_fields && row.custom_fields[key]) ?? "";
    if (raw === null || raw === undefined || raw === "") return "—";
    if (f.type === "date") return `<span class="mono">${fmtDateOnly(String(raw))}</span>`;
    if (f.type === "select") return escapeHtml(optionLabel(f.options_list, String(raw)));
    if (f.type === "link") {
      const t = String(raw).trim();
      if (!t) return "—";
      const href = safeHrefForLink(t);
      const shown = t.length > 72 ? t.slice(0, 69) + "…" : t;
      return `<a class="cell-link" href="${escapeAttr(href)}" target="_blank" rel="noopener noreferrer" title="${escapeAttr(t)}">${escapeHtml(shown)}</a>`;
    }
    if (f.type === "path") {
      const t = String(raw).trim();
      if (!t) return "—";
      return `<button type="button" class="cell-path-btn js-local-path" data-path="${escapeAttr(t)}">${escapeHtml(t)}</button>`;
    }
    if (f.type === "textarea") {
      return `<div class="cell-subject"><span style="white-space:pre-wrap">${escapeHtml(String(raw))}</span></div>`;
    }
    return escapeHtml(String(raw));
  }
  const v = row[key];
  if (v === null || v === undefined || v === "") return "—";
  return escapeHtml(String(v));
}

function letterFilterFieldOptions() {
  const base = [
    { value: "id", label: "ID" },
    { value: "registry_number", label: "Рег. №" },
    { value: "direction", label: "Направление" },
    { value: "registered_at", label: "Дата регистрации" },
    { value: "document_date", label: "Дата документа" },
    { value: "counterparty", label: "Контрагент" },
    { value: "subject", label: "Тема" },
    { value: "external_ref", label: "Исх. № контрагента" },
    { value: "channel", label: "Канал" },
    { value: "status", label: "Статус" },
    { value: "notes", label: "Примечания" },
    { value: "linked_letter_id", label: "Связь (ID письма)" },
  ];
  const extra = (appConfig.fields || [])
    .filter((f) => !builtinColumn(f))
    .map((f) => ({ value: f.key, label: f.label || f.key }));
  return [...base, ...extra];
}

function fileFilterFieldOptions() {
  const base = [
    { value: "id", label: "ID" },
    { value: "registry_number", label: "Рег. №" },
    { value: "direction", label: "Направление" },
    { value: "registered_at", label: "Дата регистрации" },
    { value: "title", label: "Название" },
    { value: "file_names", label: "Файлы" },
    { value: "counterparty", label: "От кого / кому" },
    { value: "storage_ref", label: "Где хранится" },
    { value: "letter_id", label: "ID письма" },
    { value: "notes", label: "Примечания" },
  ];
  const extra = (appConfig.file_fields || [])
    .filter((f) => !fileFieldBuiltin(f))
    .map((f) => ({ value: f.key, label: f.label || f.key }));
  return [...base, ...extra];
}

function filterRuleRowHtml(rule) {
  const opts = filterModalEntity === "letters" ? letterFilterFieldOptions() : fileFilterFieldOptions();
  const fieldOpts = opts
    .map((o) => `<option value="${escapeAttr(o.value)}" ${(rule.field || opts[0].value) === o.value ? "selected" : ""}>${escapeHtml(o.label)}</option>`)
    .join("");
  const op = rule.op || "eq";
  const opOpts = FILTER_OPS.map((o) => `<option value="${escapeAttr(o.value)}" ${op === o.value ? "selected" : ""}>${escapeHtml(o.label)}</option>`).join("");
  const val = Array.isArray(rule.value) ? rule.value.join(", ") : rule.value != null ? String(rule.value) : "";
  const hideVal = op === "empty" || op === "not_empty";
  return `<div class="filter-rule-row">
    <select class="inp-cell js-fr-field">${fieldOpts}</select>
    <select class="inp-cell js-fr-op">${opOpts}</select>
    <input type="text" class="inp-cell js-fr-value" placeholder="значение" value="${escapeAttr(val)}" ${hideVal ? "disabled" : ""} />
    <button type="button" class="btn btn-danger btn-sm js-fr-del" title="Удалить">×</button>
  </div>`;
}

function renderFilterRulesHost(rules) {
  const host = $("#filter-rules-host");
  if (!host) return;
  if (!rules.length) {
    host.innerHTML = '<p class="muted small filter-rules-empty">Нет дополнительных условий. Нажмите «+ Условие».</p>';
    return;
  }
  host.innerHTML = rules.map((r) => filterRuleRowHtml(r)).join("");
}

function collectFilterRulesFromDom() {
  const host = $("#filter-rules-host");
  if (!host) return [];
  const rows = [...host.querySelectorAll(".filter-rule-row")];
  const out = [];
  for (const row of rows) {
    const field = row.querySelector(".js-fr-field")?.value?.trim();
    const op = row.querySelector(".js-fr-op")?.value || "eq";
    const valInp = row.querySelector(".js-fr-value");
    if (!field) continue;
    if (op === "empty" || op === "not_empty") {
      out.push({ field, op, value: null });
      continue;
    }
    let value = valInp?.value?.trim() ?? "";
    if (op === "in") {
      out.push({ field, op, value: value.split(",").map((s) => s.trim()).filter(Boolean) });
    } else {
      out.push({ field, op, value });
    }
  }
  return out;
}

function fillFilterSavedSelect() {
  const sel = $("#filter-saved-select");
  if (!sel) return;
  const entity = filterModalEntity;
  const rows = savedFiltersList.filter((r) => r.entity === entity);
  const cur = entity === "letters" ? letterSavedFilterId : fileSavedFilterId;
  sel.innerHTML =
    '<option value="">— не использовать —</option>' +
    rows.map((r) => `<option value="${String(r.id)}">${escapeHtml(r.name)}</option>`).join("");
  if (cur && rows.some((r) => String(r.id) === String(cur))) sel.value = String(cur);
  else sel.value = "";
}

function syncFilterIndicators() {
  $("#letter-filter-indicator")?.classList.toggle("hidden", !(letterSavedFilterId || letterRulesQuick.length));
  $("#file-filter-indicator")?.classList.toggle("hidden", !(fileSavedFilterId || fileRulesQuick.length));
}

function openFilterModal(entity) {
  filterModalEntity = entity;
  const t = $("#filter-modal-title");
  if (t) t.textContent = entity === "letters" ? "Фильтр: реестр писем" : "Фильтр: реестр файлов";
  fillFilterSavedSelect();
  const rules = entity === "letters" ? letterRulesQuick : fileRulesQuick;
  renderFilterRulesHost(rules);
  $("#filter-modal")?.classList.remove("hidden");
}

function applyFilterModal() {
  const entity = filterModalEntity;
  const saved = $("#filter-saved-select")?.value || "";
  const rules = collectFilterRulesFromDom();
  if (entity === "letters") {
    letterSavedFilterId = saved;
    letterRulesQuick = rules;
    loadLetters();
  } else {
    fileSavedFilterId = saved;
    fileRulesQuick = rules;
    loadFiles();
  }
  $("#filter-modal")?.classList.add("hidden");
}

function resetFiltersFromModal() {
  const entity = filterModalEntity;
  if (entity === "letters") {
    letterSavedFilterId = "";
    letterRulesQuick = [];
    loadLetters();
  } else {
    fileSavedFilterId = "";
    fileRulesQuick = [];
    loadFiles();
  }
  const fs = $("#filter-saved-select");
  if (fs) fs.value = "";
  renderFilterRulesHost([]);
  $("#filter-modal")?.classList.add("hidden");
  syncFilterIndicators();
}

function resetFiltersForNewProject() {
  letterSavedFilterId = "";
  letterRulesQuick = [];
  fileSavedFilterId = "";
  fileRulesQuick = [];
  syncFilterIndicators();
}

function cellValue(letter, f) {
  const key = f.key;
  if (builtinColumn(f)) {
    if (key === "direction")
      return letter.direction === "incoming"
        ? '<span class="badge badge-in">Входящее</span>'
        : '<span class="badge badge-out">Исходящее</span>';
    if (key === "registered_at") return `<span class="mono">${fmtDate(letter.registered_at)}</span>`;
    if (key === "document_date") return `<span class="mono">${fmtDateOnly(letter.document_date)}</span>`;
    if (key === "channel") return escapeHtml(optionLabel("channel", letter.channel));
    if (key === "status") return escapeHtml(optionLabel("status", letter.status));
    if (key === "linked_letter_id") {
      const v = letter.linked_letter_id;
      return v ? `<span class="mono">#${v}</span>` : "—";
    }
    const v = letter[key];
    if (v === null || v === undefined || v === "") return "—";
    if (key === "subject") {
      const multiline = f.type !== "text";
      const wrap = multiline ? ' style="white-space:pre-wrap"' : "";
      return `<div class="cell-subject"><span title="${escapeAttr(String(v))}"${wrap}>${escapeHtml(String(v))}</span></div>`;
    }
    if (key === "counterparty" || key === "external_ref") {
      if (f.type === "textarea") {
        return `<div class="cell-subject"><span style="white-space:pre-wrap">${escapeHtml(String(v))}</span></div>`;
      }
      return escapeHtml(String(v));
    }
    if (key === "notes") {
      if (f.type !== "text") {
        return `<div class="cell-subject"><span style="white-space:pre-wrap">${escapeHtml(String(v))}</span></div>`;
      }
      return escapeHtml(String(v));
    }
    return escapeHtml(String(v));
  }
  const raw = (letter.custom_fields && letter.custom_fields[key]) ?? "";
  if (raw === null || raw === undefined || raw === "") return "—";
  if (f.type === "date") return `<span class="mono">${fmtDateOnly(String(raw))}</span>`;
  if (f.type === "select") return escapeHtml(optionLabel(f.options_list, String(raw)));
  if (f.type === "link") {
    const t = String(raw).trim();
    if (!t) return "—";
    const href = safeHrefForLink(t);
    const shown = t.length > 72 ? t.slice(0, 69) + "…" : t;
    return `<a class="cell-link" href="${escapeAttr(href)}" target="_blank" rel="noopener noreferrer" title="${escapeAttr(t)}">${escapeHtml(shown)}</a>`;
  }
  if (f.type === "path") {
    const t = String(raw).trim();
    if (!t) return "—";
    return `<button type="button" class="cell-path-btn js-local-path" data-path="${escapeAttr(t)}">${escapeHtml(t)}</button>`;
  }
  return escapeHtml(String(raw));
}

function renderTableHead() {
  const thead = $("#letter-head");
  const cols = tableFields();
  const ths = cols
    .map(
      (f) =>
        `<th data-col-key="${escapeAttr(f.key)}"><span class="th-inner">${escapeHtml(f.label)}</span><span class="col-resizer" aria-hidden="true"></span></th>`
    )
    .join("");
  thead.innerHTML = `<tr>${ths}<th class="col-actions" data-col-key="__actions"><span class="th-inner"></span></th></tr>`;
}

function renderTable() {
  renderTableHead();
  const tbody = $("#letter-body");
  const data = letters;
  const cols = tableFields();
  if (!cols.length) {
    tbody.innerHTML = `<tr><td class="empty" colspan="2">Загрузите настройки или добавьте поля в таблице.</td></tr>`;
    return;
  }
  if (!data.length) {
    tbody.innerHTML = `<tr><td class="empty" colspan="${cols.length + 1}">Нет записей. Добавьте первое письмо.</td></tr>`;
    initLetterTableColumns();
    return;
  }
  tbody.innerHTML = data
    .map((l) => {
      const tds = cols.map((f) => `<td>${cellValue(l, f)}</td>`).join("");
      return `<tr data-id="${l.id}">
        ${tds}
        <td class="actions">
          <button type="button" class="btn btn-ghost js-edit" data-id="${l.id}">Изменить</button>
          <button type="button" class="btn btn-danger js-del" data-id="${l.id}">Удалить</button>
        </td>
      </tr>`;
    })
    .join("");
  initLetterTableColumns();
}

function fillSelectEl(sel, options, value) {
  sel.innerHTML = options.map((o) => `<option value="${escapeAttr(o.value)}">${escapeHtml(o.label)}</option>`).join("");
  const ok = options.some((o) => o.value === value);
  sel.value = ok ? value : options[0]?.value || "";
}

function toLocalInput(d) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function buildLetterForm(letter) {
  const wrap = $("#letter-form-fields");
  wrap.innerHTML = "";
  const cf = letter?.custom_fields || {};

  for (const f of formFields()) {
    const key = f.key;
    const id = `f-${key}`;
    const div = makeFieldShell(f);
    let inner = `<label for="${id}">${escapeHtml(f.label)}${f.required ? " *" : ""}</label>`;

    if (builtinColumn(f)) {
      if (key === "direction") {
        const dis = letter ? " disabled" : "";
        inner += `<select id="${id}"${reqAttr(f)}${dis}>
          <option value="incoming">Входящее</option>
          <option value="outgoing">Исходящее</option>
        </select>`;
        div.innerHTML = inner;
        wrap.appendChild(div);
        div.querySelector("select").value = letter?.direction || (currentFilter === "outgoing" ? "outgoing" : "incoming");
        continue;
      }
      if (key === "registered_at") {
        inner += `<input id="${id}" type="datetime-local"${reqAttr(f)} />`;
        div.innerHTML = inner;
        wrap.appendChild(div);
        div.querySelector("input").value = letter ? letter.registered_at.slice(0, 16) : toLocalInput(new Date());
        continue;
      }
      if (key === "document_date") {
        inner += `<input id="${id}" type="date" />`;
        div.innerHTML = inner;
        wrap.appendChild(div);
        div.querySelector("input").value = letter?.document_date || "";
        continue;
      }
      if (key === "subject") {
        const ft = f.type === "text" ? "text" : "textarea";
        if (ft === "textarea") {
          inner += `<textarea id="${id}" rows="2" maxlength="1024"${reqAttr(f)}></textarea>`;
        } else {
          inner += `<input id="${id}" type="text" maxlength="1024"${reqAttr(f)} />`;
        }
        div.innerHTML = inner;
        wrap.appendChild(div);
        const ctl = div.querySelector("#" + id);
        ctl.value = letter?.[key] || "";
        continue;
      }
      if (key === "notes") {
        const ft = f.type === "text" ? "text" : "textarea";
        if (ft === "textarea") {
          inner += `<textarea id="${id}" rows="4" maxlength="8000"${reqAttr(f)}></textarea>`;
        } else {
          inner += `<input id="${id}" type="text" maxlength="8000"${reqAttr(f)} />`;
        }
        div.innerHTML = inner;
        wrap.appendChild(div);
        const ctl = div.querySelector("#" + id);
        ctl.value = letter?.[key] || "";
        continue;
      }
      if (key === "counterparty") {
        const ft = f.type === "textarea" ? "textarea" : "text";
        if (ft === "textarea") {
          inner += `<textarea id="${id}" rows="3" maxlength="512"${reqAttr(f)}></textarea>`;
        } else {
          inner += `<input id="${id}" type="text" maxlength="512"${reqAttr(f)} />`;
        }
        div.innerHTML = inner;
        wrap.appendChild(div);
        const ctl = div.querySelector("#" + id);
        ctl.value = letter?.counterparty || "";
        continue;
      }
      if (key === "external_ref") {
        const ft = f.type === "textarea" ? "textarea" : "text";
        if (ft === "textarea") {
          inner += `<textarea id="${id}" rows="2" maxlength="256"></textarea>`;
        } else {
          inner += `<input id="${id}" type="text" maxlength="256" />`;
        }
        div.innerHTML = inner;
        wrap.appendChild(div);
        const ctl = div.querySelector("#" + id);
        ctl.value = letter?.external_ref || "";
        continue;
      }
      if (key === "channel") {
        inner += `<select id="${id}"${reqAttr(f)}></select>`;
        div.innerHTML = inner;
        wrap.appendChild(div);
        fillSelectEl(div.querySelector("select"), listOptions("channel"), letter?.channel);
        continue;
      }
      if (key === "status") {
        inner += `<select id="${id}"${reqAttr(f)}></select>`;
        div.innerHTML = inner;
        wrap.appendChild(div);
        fillSelectEl(div.querySelector("select"), listOptions("status"), letter?.status);
        continue;
      }
      if (key === "linked_letter_id") {
        inner += `<input id="${id}" type="number" min="1" placeholder="Необязательно" />`;
        div.innerHTML = inner;
        wrap.appendChild(div);
        const v = letter?.linked_letter_id;
        div.querySelector("input").value = v != null ? String(v) : "";
        continue;
      }
    } else {
      const v = cf[key];
      if (f.type === "textarea") {
        inner += `<textarea id="${id}" rows="2" maxlength="4096"${reqAttr(f)}></textarea>`;
        div.innerHTML = inner;
        wrap.appendChild(div);
        div.querySelector("textarea").value = v != null ? String(v) : "";
      } else if (f.type === "text") {
        inner += `<input id="${id}" type="text" maxlength="512"${reqAttr(f)} />`;
        div.innerHTML = inner;
        wrap.appendChild(div);
        div.querySelector("input").value = v != null ? String(v) : "";
      } else if (f.type === "number") {
        inner += `<input id="${id}" type="number" step="1"${reqAttr(f)} />`;
        div.innerHTML = inner;
        wrap.appendChild(div);
        div.querySelector("input").value = v != null && v !== "" ? String(v) : "";
      } else if (f.type === "date") {
        inner += `<input id="${id}" type="date"${reqAttr(f)} />`;
        div.innerHTML = inner;
        wrap.appendChild(div);
        div.querySelector("input").value = v != null ? String(v).slice(0, 10) : "";
      } else if (f.type === "select") {
        inner += `<select id="${id}"${reqAttr(f)}></select>`;
        div.innerHTML = inner;
        wrap.appendChild(div);
        const opts = listOptions(f.options_list);
        fillSelectEl(div.querySelector("select"), opts, v != null ? String(v) : "");
      } else if (f.type === "link") {
        inner += `<input id="${id}" type="url" inputmode="url" autocomplete="url" placeholder="https://…" maxlength="2048"${reqAttr(f)} />`;
        div.innerHTML = inner;
        wrap.appendChild(div);
        div.querySelector("input").value = v != null ? String(v) : "";
      } else if (f.type === "path") {
        inner += `<div class="path-field-row">
            <input id="${id}" type="text" inputmode="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="/home/… или выберите папку кнопкой справа" maxlength="4096"${reqAttr(f)} />
            <button type="button" class="btn btn-ghost btn-sm js-path-pick-dir" data-input-id="${escapeAttr(id)}">Выбрать папку…</button>
            <button type="button" class="btn btn-ghost btn-sm js-path-paste" data-input-id="${escapeAttr(id)}" title="Вставить путь из буфера обмена">Вставить</button>
          </div>
          <input type="file" class="hidden js-path-dir-input" data-input-id="${escapeAttr(id)}" webkitdirectory directory multiple />
          <p class="muted small path-field-hint">В таблице путь станет ссылкой. Если «Выбрать папку» не подставит путь — вставьте его из менеджера файлов (адресная строка папки).</p>`;
        div.innerHTML = inner;
        wrap.appendChild(div);
        const pathInp = document.getElementById(id);
        if (pathInp) pathInp.value = v != null ? String(v) : "";
      }
    }
  }
  wirePathFieldPickers(wrap);
}

function collectLetterPayload() {
  const custom = {};
  const payload = { custom_fields: custom };

  for (const f of formFields()) {
    const id = `f-${f.key}`;
    const el = document.getElementById(id);
    if (!el) continue;
    if (builtinColumn(f)) {
      if (f.key === "registered_at") {
        const raw = el.value;
        payload.registered_at = raw ? new Date(raw).toISOString() : null;
      } else if (f.key === "document_date") {
        payload.document_date = el.value || null;
      } else if (f.key === "linked_letter_id") {
        const t = el.value.trim();
        payload.linked_letter_id = t ? parseInt(t, 10) : null;
      } else if (f.key === "direction") payload.direction = el.value;
      else if (f.key === "counterparty") payload.counterparty = el.value.trim();
      else if (f.key === "subject") payload.subject = el.value.trim();
      else if (f.key === "external_ref") {
        const s = el.value.trim();
        payload.external_ref = s || null;
      } else if (f.key === "notes") {
        const s = el.value.trim();
        payload.notes = s || null;
      } else if (f.key === "channel") payload.channel = el.value;
      else if (f.key === "status") payload.status = el.value;
    } else {
      if (f.type === "number") {
        const t = el.value.trim();
        custom[f.key] = t === "" ? null : parseInt(t, 10);
      } else if (f.type === "date") {
        custom[f.key] = el.value || null;
      } else {
        const t = el.value.trim();
        custom[f.key] = t === "" ? null : t;
      }
    }
  }

  const linkedVal = payload.linked_letter_id;
  if (linkedVal != null && Number.isNaN(linkedVal)) {
    throw new Error("Связь: укажите целое число или оставьте пустым.");
  }

  return payload;
}

function openModal(title, letter = null) {
  editingId = letter?.id ?? null;
  $("#modal-title").textContent = title;
  $("#form-error").classList.add("hidden");
  $("#form-error").textContent = "";
  buildLetterForm(letter);
  const relSec = $("#letter-relations-section");
  if (editingId) {
    relSec.classList.remove("hidden");
    loadLetterRelations(editingId);
  } else {
    relSec.classList.add("hidden");
    letterRelations = [];
    $("#letter-relations-list").innerHTML = "";
  }
  $("#modal").classList.remove("hidden");
}

function closeModal() {
  $("#modal").classList.add("hidden");
  editingId = null;
}

async function loadLetterRelations(letterId) {
  try {
    letterRelations = await api(`/api/projects/${currentProjectId}/letters/${letterId}/relations`);
    renderLetterRelations();
  } catch {
    letterRelations = [];
    $("#letter-relations-list").innerHTML = "<li class='muted'>Не удалось загрузить связи</li>";
  }
}

function renderLetterRelations() {
  const ul = $("#letter-relations-list");
  if (!letterRelations.length) {
    ul.innerHTML = "<li class='muted'>Связей пока нет</li>";
    return;
  }
  ul.innerHTML = letterRelations
    .map((r) => {
      const arrow = r.from_letter_id === editingId ? "→" : "←";
      const other = r.from_letter_id === editingId ? r.to_letter_id : r.from_letter_id;
      const note = r.note ? ` — ${escapeHtml(r.note)}` : "";
      return `<li>
        <span class="mono">${arrow} #${other}</span>
        <span class="muted small">${escapeHtml(r.relation_type)}</span>${note}
        <button type="button" class="btn btn-danger btn-sm js-rel-del" data-id="${r.id}">×</button>
      </li>`;
    })
    .join("");
}

async function loadConfig() {
  appConfig = await api("/api/config" + projectQuery());
  if (!appConfig.fields) appConfig.fields = [];
  if (!appConfig.lists) appConfig.lists = {};
  if (!appConfig.file_fields || !Array.isArray(appConfig.file_fields)) {
    appConfig.file_fields = [];
  }
  if (!appConfig.meta) {
    appConfig.meta = { builtin_field_order: [], builtin_labels: {}, builtin_types: {} };
  }
}

async function loadAdminState() {
  const me = await api("/api/admin/me");
  isAdmin = !!me.admin;
}

function updateProjectContextLabel() {
  const sel = $("#project-gate-select");
  const lab = $("#project-current-label");
  if (!sel || !lab) return;
  const opt = sel.options[sel.selectedIndex];
  lab.textContent = opt ? opt.textContent.trim() : "—";
}

async function loadProjects() {
  const list = await api("/api/projects");
  const sel = $("#project-gate-select");
  if (!sel) return;
  if (!list.length) {
    sel.innerHTML = "";
    updateProjectContextLabel();
    return;
  }
  sel.innerHTML = list.map((p) => `<option value="${p.id}">${escapeHtml(p.name)} (#${p.id})</option>`).join("");
  const ok = list.some((p) => p.id === currentProjectId);
  if (!ok) currentProjectId = list[0].id;
  sel.value = String(currentProjectId);
  localStorage.setItem(STORAGE_PROJECT_KEY, String(currentProjectId));
  updateProjectContextLabel();
}

function showProjectGate(overlay) {
  const gate = $("#project-gate");
  const shell = $("#app-shell");
  const btn = $("#project-gate-btn");
  const btnAdm = $("#btn-gate-admin");
  if (!gate) return;
  gate.classList.remove("hidden");
  gate.classList.toggle("project-gate--overlay", !!overlay);
  if (btn) btn.textContent = overlay ? "Применить" : "Перейти к реестрам";
  if (btnAdm) btnAdm.classList.toggle("hidden", !!overlay);
  if (overlay) {
    gate.setAttribute("aria-modal", "true");
  } else {
    gate.removeAttribute("aria-modal");
  }
  if (!overlay && shell) shell.classList.add("hidden");
}

function hideProjectGate() {
  const gate = $("#project-gate");
  if (gate) {
    gate.classList.add("hidden");
    gate.classList.remove("project-gate--overlay");
    gate.removeAttribute("aria-modal");
  }
}

function showAppShell() {
  const shell = $("#app-shell");
  if (shell) shell.classList.remove("hidden");
}

async function applyCurrentProjectData() {
  await loadConfig();
  await loadAdminState();
  await fetchSavedFiltersList();
  await loadLetters();
  await loadFiles();
}

async function confirmProjectAndEnter() {
  const sel = $("#project-gate-select");
  if (!sel || !sel.options.length) {
    alert("Нет проектов. Нажмите «Настройки администратора» на этом экране и создайте проект.");
    return;
  }
  currentProjectId = parseInt(sel.value, 10) || 1;
  localStorage.setItem(STORAGE_PROJECT_KEY, String(currentProjectId));
  updateProjectContextLabel();
  sessionStorage.setItem(SESSION_WORKSPACE_KEY, "1");
  hideProjectGate();
  showAppShell();
  resetFiltersForNewProject();
  try {
    await applyCurrentProjectData();
  } catch (e) {
    const err = $("#load-error");
    if (err) {
      err.textContent = e.message || String(e);
      err.classList.remove("hidden");
    }
  }
}

function clearProjectGateError() {
  const el = $("#project-gate-error");
  if (el) {
    el.textContent = "";
    el.classList.add("hidden");
  }
}

function showProjectGateError(msg) {
  const el = $("#project-gate-error");
  if (el) {
    el.textContent = msg;
    el.classList.remove("hidden");
  }
}

async function openAdminFromGate() {
  clearProjectGateError();
  try {
    await loadProjects();
  } catch (e) {
    showProjectGateError(e.message || String(e));
    return;
  }
  const sel = $("#project-gate-select");
  preferProjectsPaneAfterLogin = true;
  try {
    if (sel?.options.length) {
      currentProjectId = parseInt(sel.value, 10) || parseInt(sel.options[0].value, 10);
      localStorage.setItem(STORAGE_PROJECT_KEY, String(currentProjectId));
      updateProjectContextLabel();
      await applyCurrentProjectData();
    } else {
      await loadAdminState();
    }
  } catch (e) {
    const msg = e.message || String(e);
    showProjectGateError(msg);
    preferProjectsPaneAfterLogin = false;
    return;
  }
  sessionStorage.setItem(SESSION_WORKSPACE_KEY, "1");
  hideProjectGate();
  showAppShell();
  showView("settings");
  setSettingsPane("projects");
  refreshSettingsView();
  if (isAdmin) preferProjectsPaneAfterLogin = false;
}

async function applyProjectSwitch() {
  const sel = $("#project-gate-select");
  if (!sel) return;
  const prev = currentProjectId;
  currentProjectId = parseInt(sel.value, 10) || 1;
  if (prev !== currentProjectId) resetFiltersForNewProject();
  localStorage.setItem(STORAGE_PROJECT_KEY, String(currentProjectId));
  updateProjectContextLabel();
  hideProjectGate();
  try {
    await applyCurrentProjectData();
    if (isAdmin) {
      workingConfig = deepClone(appConfig);
      renderListsEditor();
      renderFormFieldsEditor();
      renderRegistryFieldsEditor();
      renderFileFormFieldsEditor();
      renderFileRegistryFieldsEditor();
    }
    renderTable();
  } catch (e) {
    const err = $("#load-error");
    if (err) {
      err.textContent = e.message || String(e);
      err.classList.remove("hidden");
    }
  }
}

async function loadLetters() {
  $("#load-error")?.classList.add("hidden");
  try {
    const extra = {};
    if (currentFilter !== "all") extra.direction = currentFilter;
    if (letterSavedFilterId) extra.saved_filter_id = letterSavedFilterId;
    if (letterRulesQuick.length) extra.rules_json = JSON.stringify(letterRulesQuick);
    letters = await api("/api/letters" + projectQuery(extra));
    renderTable();
    syncFilterIndicators();
  } catch (e) {
    $("#load-error").textContent = e.message || String(e);
    $("#load-error").classList.remove("hidden");
  }
}

async function fetchSavedFiltersList() {
  try {
    savedFiltersList = await api(`/api/projects/${currentProjectId}/saved-filters`);
  } catch {
    savedFiltersList = [];
  }
}

function showView(name) {
  $("#view-registry").classList.toggle("hidden", name !== "registry");
  $("#view-files").classList.toggle("hidden", name !== "files");
  $("#view-settings").classList.toggle("hidden", name !== "settings");
  $$(".nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.view === name));
  if (name === "settings") refreshSettingsView();
  if (name === "files") loadFiles();
}

function renderFileTable() {
  renderFileTableHead();
  const tbody = $("#file-body");
  const data = files;
  const cols = tableFileFields();
  if (!cols.length) {
    tbody.innerHTML = `<tr><td class="empty" colspan="2">В настройках включите колонки таблицы файлов.</td></tr>`;
    return;
  }
  if (!data.length) {
    tbody.innerHTML = `<tr><td class="empty" colspan="${cols.length + 1}">Нет записей. Добавьте полученный или отправленный комплект файлов.</td></tr>`;
    initFileTableColumns();
    return;
  }
  tbody.innerHTML = data
    .map((r) => {
      const tds = cols.map((f) => `<td>${cellValueFile(r, f)}</td>`).join("");
      return `<tr data-file-id="${r.id}">
        ${tds}
        <td class="actions">
          <button type="button" class="btn btn-ghost btn-sm js-file-edit" data-id="${r.id}">Изменить</button>
          <button type="button" class="btn btn-danger btn-sm js-file-del" data-id="${r.id}">Удалить</button>
        </td>
      </tr>`;
    })
    .join("");
  initFileTableColumns();
}

async function loadFiles() {
  $("#files-load-error").classList.add("hidden");
  try {
    const extra = {};
    if (fileFilter !== "all") extra.direction = fileFilter;
    if (fileSavedFilterId) extra.saved_filter_id = fileSavedFilterId;
    if (fileRulesQuick.length) extra.rules_json = JSON.stringify(fileRulesQuick);
    files = await api("/api/files" + projectQuery(extra));
    renderFileTable();
    syncFilterIndicators();
  } catch (e) {
    $("#files-load-error").textContent = e.message || String(e);
    $("#files-load-error").classList.remove("hidden");
  }
}

function effectiveFileBuiltinStringType(f, bt) {
  const def = bt[f.key];
  const fallback = def === "textarea" ? "textarea" : "text";
  if (f.type === "text" || f.type === "textarea") return f.type;
  return fallback;
}

function buildFileForm(rec) {
  const wrap = $("#file-form-fields");
  if (!wrap) return;
  wrap.innerHTML = "";
  const cf = rec?.custom_fields || {};

  for (const f of formFileFields()) {
    const key = f.key;
    const id = `ff-${key}`;
    const div = makeFieldShell(f);
    let inner = `<label for="${id}">${escapeHtml(f.label)}${f.required ? " *" : ""}</label>`;

    if (!fileFieldBuiltin(f)) {
      const v = cf[key];
      if (f.type === "textarea") {
        inner += `<textarea id="${id}" rows="2" maxlength="4096"${reqAttr(f)}></textarea>`;
        div.innerHTML = inner;
        wrap.appendChild(div);
        div.querySelector("textarea").value = v != null ? String(v) : "";
      } else if (f.type === "text") {
        inner += `<input id="${id}" type="text" maxlength="512"${reqAttr(f)} />`;
        div.innerHTML = inner;
        wrap.appendChild(div);
        div.querySelector("input").value = v != null ? String(v) : "";
      } else if (f.type === "number") {
        inner += `<input id="${id}" type="number" step="1"${reqAttr(f)} />`;
        div.innerHTML = inner;
        wrap.appendChild(div);
        div.querySelector("input").value = v != null && v !== "" ? String(v) : "";
      } else if (f.type === "date") {
        inner += `<input id="${id}" type="date"${reqAttr(f)} />`;
        div.innerHTML = inner;
        wrap.appendChild(div);
        div.querySelector("input").value = v != null ? String(v).slice(0, 10) : "";
      } else if (f.type === "select") {
        inner += `<select id="${id}"${reqAttr(f)}></select>`;
        div.innerHTML = inner;
        wrap.appendChild(div);
        const opts = listOptions(f.options_list);
        fillSelectEl(div.querySelector("select"), opts, v != null ? String(v) : "");
      } else if (f.type === "link") {
        inner += `<input id="${id}" type="url" inputmode="url" autocomplete="url" placeholder="https://…" maxlength="2048"${reqAttr(f)} />`;
        div.innerHTML = inner;
        wrap.appendChild(div);
        div.querySelector("input").value = v != null ? String(v) : "";
      } else if (f.type === "path") {
        inner += `<div class="path-field-row">
            <input id="${id}" type="text" inputmode="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="/home/… или выберите папку" maxlength="4096"${reqAttr(f)} />
            <button type="button" class="btn btn-ghost btn-sm js-path-pick-dir" data-input-id="${escapeAttr(id)}">Выбрать папку…</button>
            <button type="button" class="btn btn-ghost btn-sm js-path-paste" data-input-id="${escapeAttr(id)}" title="Вставить путь из буфера обмена">Вставить</button>
          </div>
          <input type="file" class="hidden js-path-dir-input" data-input-id="${escapeAttr(id)}" webkitdirectory directory multiple />`;
        div.innerHTML = inner;
        wrap.appendChild(div);
        const pathInp = document.getElementById(id);
        if (pathInp) pathInp.value = v != null ? String(v) : "";
      }
      continue;
    }

    if (key === "direction") {
      const dis = rec ? " disabled" : "";
      inner += `<select id="${id}"${reqAttr(f)}${dis}>
        <option value="incoming">Получен</option>
        <option value="outgoing">Отправлен</option>
      </select>`;
      div.innerHTML = inner;
      wrap.appendChild(div);
      div.querySelector("select").value = rec?.direction || (fileFilter === "outgoing" ? "outgoing" : "incoming");
      continue;
    }
    if (key === "registered_at") {
      inner += `<input id="${id}" type="datetime-local"${reqAttr(f)} />`;
      div.innerHTML = inner;
      wrap.appendChild(div);
      div.querySelector("input").value = rec ? rec.registered_at.slice(0, 16) : toLocalInput(new Date());
      continue;
    }
    if (key === "title") {
      inner += `<input id="${id}" type="text" maxlength="512"${reqAttr(f)} placeholder="Кратко, о чём комплект" />`;
      div.innerHTML = inner;
      wrap.appendChild(div);
      div.querySelector("input").value = rec?.title || "";
      continue;
    }
    if (key === "file_names") {
      const bt = appConfig.meta?.file_builtin_types || {};
      const cur = effectiveFileBuiltinStringType(f, bt);
      if (cur === "textarea") {
        inner += `<textarea id="${id}" rows="3" maxlength="8000"${reqAttr(f)} placeholder="Имена файлов, номера листов…"></textarea>`;
      } else {
        inner += `<input id="${id}" type="text" maxlength="8000"${reqAttr(f)} />`;
      }
      div.innerHTML = inner;
      wrap.appendChild(div);
      const ctl = div.querySelector("#" + id);
      ctl.value = rec?.file_names || "";
      continue;
    }
    if (key === "counterparty") {
      const bt = appConfig.meta?.file_builtin_types || {};
      const cur = effectiveFileBuiltinStringType(f, bt);
      if (cur === "textarea") {
        inner += `<textarea id="${id}" rows="3" maxlength="512"${reqAttr(f)}></textarea>`;
      } else {
        inner += `<input id="${id}" type="text" maxlength="512"${reqAttr(f)} />`;
      }
      div.innerHTML = inner;
      wrap.appendChild(div);
      const ctl = div.querySelector("#" + id);
      ctl.value = rec?.counterparty || "";
      continue;
    }
    if (key === "storage_ref") {
      inner += `<input id="${id}" type="text" maxlength="512" placeholder="Путь, ссылка, шкаф" />`;
      div.innerHTML = inner;
      wrap.appendChild(div);
      div.querySelector("input").value = rec?.storage_ref || "";
      continue;
    }
    if (key === "letter_id") {
      inner += `<input id="${id}" type="number" min="1" placeholder="—" />`;
      div.innerHTML = inner;
      wrap.appendChild(div);
      const v = rec?.letter_id;
      div.querySelector("input").value = v != null ? String(v) : "";
      continue;
    }
    if (key === "notes") {
      const bt = appConfig.meta?.file_builtin_types || {};
      const cur = effectiveFileBuiltinStringType(f, bt);
      if (cur === "textarea") {
        inner += `<textarea id="${id}" rows="2" maxlength="8000"${reqAttr(f)}></textarea>`;
      } else {
        inner += `<input id="${id}" type="text" maxlength="8000"${reqAttr(f)} />`;
      }
      div.innerHTML = inner;
      wrap.appendChild(div);
      const ctl = div.querySelector("#" + id);
      ctl.value = rec?.notes || "";
      continue;
    }
  }
  wirePathFieldPickers(wrap);
}

function collectFilePayload() {
  const custom = {};
  const payload = { custom_fields: custom };

  for (const f of formFileFields()) {
    const id = `ff-${f.key}`;
    const el = document.getElementById(id);
    if (!el) continue;
    const key = f.key;
    if (fileFieldBuiltin(f)) {
      if (key === "registered_at") {
        payload.registered_at = el.value ? new Date(el.value).toISOString() : null;
      } else if (key === "letter_id") {
        const t = el.value.trim();
        payload.letter_id = t ? parseInt(t, 10) : null;
      } else if (key === "direction") {
        payload.direction = el.value;
      } else if (key === "title") payload.title = el.value.trim();
      else if (key === "file_names") payload.file_names = el.value.trim();
      else if (key === "counterparty") payload.counterparty = el.value.trim();
      else if (key === "storage_ref") {
        const s = el.value.trim();
        payload.storage_ref = s || null;
      } else if (key === "notes") {
        const s = el.value.trim();
        payload.notes = s || null;
      }
    } else {
      if (f.type === "number") {
        const t = el.value.trim();
        custom[f.key] = t === "" ? null : parseInt(t, 10);
      } else if (f.type === "date") {
        custom[f.key] = el.value || null;
      } else {
        const t = el.value.trim();
        custom[f.key] = t === "" ? null : t;
      }
    }
  }

  const lid = payload.letter_id;
  if (lid != null && Number.isNaN(lid)) {
    throw new Error("ID письма: целое число или пусто.");
  }
  const customNums = Object.entries(custom).filter(([, v]) => v != null && Number.isNaN(v));
  if (customNums.length) {
    throw new Error("Своё поле (число): укажите целое число или оставьте пустым.");
  }
  return payload;
}

function openFileModal(rec = null) {
  editingFileId = rec?.id ?? null;
  $("#file-modal-title").textContent = rec ? "Редактирование записи о файлах" : "Новая запись (файлы)";
  $("#file-form-error").classList.add("hidden");
  buildFileForm(rec);
  $("#file-modal").classList.remove("hidden");
}

function closeFileModal() {
  $("#file-modal").classList.add("hidden");
  editingFileId = null;
}

function settingsError(msg) {
  const el = $("#settings-error");
  el.textContent = msg;
  el.classList.remove("hidden");
}

function clearSettingsError() {
  $("#settings-error").classList.add("hidden");
}

function setSettingsPane(pane) {
  settingsPane = pane;
  $$(".settings-subnav-btn").forEach((b) => b.classList.toggle("active", b.dataset.settingsPane === pane));
  $$(".settings-pane").forEach((el) => el.classList.toggle("hidden", el.id !== "pane-" + pane));
  if (pane === "projects") renderProjectsTable();
  if (pane === "file-form") renderFileFormFieldsEditor();
  if (pane === "file-registry") renderFileRegistryFieldsEditor();
}

function refreshSettingsView() {
  clearSettingsError();
  $("#settings-login").classList.toggle("hidden", isAdmin);
  $("#settings-panel").classList.toggle("hidden", !isAdmin);
  if (isAdmin) {
    workingConfig = deepClone(appConfig);
    renderListsEditor();
    renderFormFieldsEditor();
    renderRegistryFieldsEditor();
    renderFileFormFieldsEditor();
    renderFileRegistryFieldsEditor();
    renderProjectsTable();
  }
}

function renderListsEditor() {
  const host = $("#lists-editor");
  host.innerHTML = "";
  const names = Object.keys(workingConfig.lists || {}).sort();
  for (const name of names) {
    const items = workingConfig.lists[name] || [];
    const box = document.createElement("div");
    box.className = "list-block";
    box.dataset.listName = name;
    box.innerHTML = `
      <h4 class="list-block-title"><span class="mono">${escapeHtml(name)}</span></h4>
      <div class="table-wrap">
        <table class="settings-table">
          <thead><tr><th>Значение (value)</th><th>Подпись</th><th></th></tr></thead>
          <tbody class="list-rows"></tbody>
        </table>
      </div>
      <button type="button" class="btn btn-ghost btn-sm js-add-row">Добавить значение</button>
    `;
    const tbody = box.querySelector(".list-rows");
    items.forEach((it, idx) => {
      tbody.appendChild(listRowEl(name, idx, it.value, it.label));
    });
    box.querySelector(".js-add-row").addEventListener("click", () => {
      workingConfig.lists[name].push({ value: "", label: "" });
      renderListsEditor();
    });
    host.appendChild(box);
  }
}

function listRowEl(listName, index, value, label) {
  const tr = document.createElement("tr");
  tr.innerHTML = `
    <td><input type="text" class="inp-cell js-val" value="${escapeAttr(value)}" placeholder="код" /></td>
    <td><input type="text" class="inp-cell js-lab" value="${escapeAttr(label)}" placeholder="как в интерфейсе" /></td>
    <td><button type="button" class="btn btn-danger btn-sm js-del-row">Удалить</button></td>
  `;
  tr.querySelector(".js-val").addEventListener("change", () => {
    workingConfig.lists[listName][index].value = tr.querySelector(".js-val").value.trim();
  });
  tr.querySelector(".js-lab").addEventListener("change", () => {
    workingConfig.lists[listName][index].label = tr.querySelector(".js-lab").value.trim();
  });
  tr.querySelector(".js-del-row").addEventListener("click", () => {
    workingConfig.lists[listName].splice(index, 1);
    renderListsEditor();
  });
  return tr;
}

/** Встроенные поля, для которых в UI можно выбрать text / textarea. */
const BUILTIN_STRING_KEYS = new Set(["counterparty", "subject", "external_ref", "notes"]);

const CUSTOM_FIELD_TYPE_ORDER = ["text", "textarea", "number", "date", "select", "link", "path"];

/** Типы своих полей, разрешённые текущим сервером (см. meta.allowed_custom_field_types). */
function customFieldTypesForSelect() {
  const allowed = appConfig.meta?.allowed_custom_field_types;
  if (Array.isArray(allowed) && allowed.length) {
    return CUSTOM_FIELD_TYPE_ORDER.filter((t) => allowed.includes(t));
  }
  /* Старый сервер без meta: не предлагаем path — иначе PUT /api/admin/config вернёт 400. */
  return CUSTOM_FIELD_TYPE_ORDER.filter((t) => t !== "path");
}

/** Приводит type у своих полей к тому, что реально поддерживает сервер. */
function coerceWorkingCustomFieldTypes() {
  const ok = new Set(customFieldTypesForSelect());
  for (const f of workingConfig.fields || []) {
    if (appConfig.meta?.builtin_types?.[f.key] !== undefined) continue;
    if (ok.has(f.type)) continue;
    f.type = ok.has("text") ? "text" : [...ok][0] || "text";
  }
}

function effectiveBuiltinStringType(f, bt) {
  const def = bt[f.key];
  const fallback = def === "textarea" ? "textarea" : "text";
  if (f.type === "text" || f.type === "textarea") return f.type;
  return fallback;
}

/** Содержимое ячейки «Тип» (карточка и реестр настроек). */
function fieldTypeCellInnerHtml(f) {
  const bt = appConfig.meta?.builtin_types || {};
  const isStd = bt[f.key] !== undefined;
  const typeLabel = isStd ? bt[f.key] : f.type || "text";

  if (!isStd) {
    const types = customFieldTypesForSelect();
    let cur = f.type || "text";
    if (!types.includes(cur)) cur = types[0] || "text";
    const opts = types
      .map((t) => `<option value="${escapeAttr(t)}" ${t === cur ? "selected" : ""}>${escapeHtml(t)}</option>`)
      .join("");
    return `<select class="inp-cell js-type">${opts}</select>`;
  }
  if (BUILTIN_STRING_KEYS.has(f.key)) {
    const cur = effectiveBuiltinStringType(f, bt);
    return `<select class="inp-cell js-type">
          <option value="text" ${cur === "text" ? "selected" : ""}>text</option>
          <option value="textarea" ${cur === "textarea" ? "selected" : ""}>textarea</option>
        </select>`;
  }
  return `<span class="mono small">${escapeHtml(typeLabel)}</span>`;
}

function fieldRowHtml(f, idx, len, mode) {
  const listNames = Object.keys(workingConfig.lists || {}).sort();
  const order = appConfig.meta?.builtin_field_order || [];
  const bt = appConfig.meta?.builtin_types || {};
  const isStd = bt[f.key] !== undefined;
  const selLists =
    !isStd && f.type === "select"
      ? `<select class="inp-cell js-opt-list">
           ${listNames.map((n) => `<option value="${escapeAttr(n)}" ${n === f.options_list ? "selected" : ""}>${escapeHtml(n)}</option>`).join("")}
           </select>`
      : isStd && (f.key === "channel" || f.key === "status")
        ? `<span class="muted small mono">${f.key === "channel" ? "channel" : "status"}</span>`
        : "—";

  const usedStd = new Set(
    workingConfig.fields.map((x, j) => (j !== idx && bt[x.key] !== undefined ? x.key : null)).filter(Boolean)
  );

  let keyCell;
  if (mode === "registry") {
    keyCell = `<td><span class="mono small">${escapeHtml(f.key)}</span></td>`;
  } else if (isStd) {
    const opts = order
      .map((k) => {
        const dis = usedStd.has(k) && k !== f.key;
        return `<option value="${escapeAttr(k)}" ${k === f.key ? "selected" : ""} ${dis ? "disabled" : ""}>${escapeHtml(k)}</option>`;
      })
      .join("");
    keyCell = `<td><select class="inp-cell mono small js-key-builtin">${opts}</select></td>`;
  } else {
    keyCell = `<td><input type="text" class="inp-cell mono small js-key-custom" value="${escapeAttr(f.key)}" title="extra_имя" spellcheck="false" /></td>`;
  }

  if (mode === "registry") {
    return `
      <tr data-field-idx="${idx}">
        <td class="muted small mono">${idx + 1}</td>
        ${keyCell}
        <td><input type="text" class="inp-cell js-label" value="${escapeAttr(f.label)}" /></td>
        <td>${fieldTypeCellInnerHtml(f)}</td>
        <td class="center"><input type="checkbox" class="js-tab" ${f.show_table !== false ? "checked" : ""} /></td>
        <td></td>
      </tr>`;
  }

  const fwVal = ["full", "half", "third"].includes(String(f.form_width || "full").toLowerCase())
    ? String(f.form_width || "full").toLowerCase()
    : "full";

  return `
    <tr data-field-idx="${idx}">
      <td class="nowrap">
        <button type="button" class="btn btn-ghost btn-sm js-up" ${idx === 0 ? "disabled" : ""}>↑</button>
        <button type="button" class="btn btn-ghost btn-sm js-down" ${idx === len - 1 ? "disabled" : ""}>↓</button>
      </td>
      ${keyCell}
      <td><input type="text" class="inp-cell js-label" value="${escapeAttr(f.label)}" /></td>
      <td>${fieldTypeCellInnerHtml(f)}</td>
      <td><select class="inp-cell js-fw">
          <option value="full" ${fwVal === "full" ? "selected" : ""}>Вся строка</option>
          <option value="half" ${fwVal === "half" ? "selected" : ""}>½ строки</option>
          <option value="third" ${fwVal === "third" ? "selected" : ""}>⅓ строки</option>
        </select></td>
      <td class="center"><input type="checkbox" class="js-req" ${f.required ? "checked" : ""} /></td>
      <td class="center"><input type="checkbox" class="js-form" ${f.show_form !== false ? "checked" : ""} /></td>
      <td>${selLists}</td>
      <td><button type="button" class="btn btn-danger btn-sm js-del-field">Удалить</button></td>
    </tr>`;
}

function wireFieldRow(tr, f, idx, mode) {
  const bt = appConfig.meta?.builtin_types || {};
  const listNames = Object.keys(workingConfig.lists || {}).sort();

  const selBuiltin = tr.querySelector(".js-key-builtin");
  if (selBuiltin && mode === "form") {
    selBuiltin.addEventListener("change", () => {
      const nk = selBuiltin.value.trim();
      if (workingConfig.fields.some((x, j) => j !== idx && x.key === nk)) {
        selBuiltin.value = f.key;
        alert("Этот стандартный ключ уже используется в другой строке.");
        return;
      }
      f.key = nk;
      f.builtin = true;
      f.type = bt[nk];
      const bl = appConfig.meta?.builtin_labels || {};
      if (bl[nk]) f.label = bl[nk];
      renderFormFieldsEditor();
      renderRegistryFieldsEditor();
    });
  }

  const inpCustom = tr.querySelector(".js-key-custom");
  if (inpCustom && mode === "form") {
    const applyCustomKey = () => {
      const nk = inpCustom.value.trim().toLowerCase();
      if (!/^extra_[a-z0-9_]{1,48}$/.test(nk)) {
        alert("Ключ своего поля: extra_имя (латиница, цифры, подчёркивание).");
        inpCustom.value = f.key;
        return;
      }
      if (workingConfig.fields.some((x, j) => j !== idx && x.key === nk)) {
        alert("Такой ключ уже есть.");
        inpCustom.value = f.key;
        return;
      }
      f.key = nk;
      f.builtin = false;
      if (!f.type) f.type = "text";
      renderFormFieldsEditor();
      renderRegistryFieldsEditor();
    };
    inpCustom.addEventListener("change", applyCustomKey);
    inpCustom.addEventListener("blur", applyCustomKey);
  }

  const labInp = tr.querySelector(".js-label");
  if (labInp) {
    const applyLabel = (e) => {
      f.label = e.target.value.trim() || f.key;
      const trForm = $$("#fields-editor-body tr")[idx];
      const trReg = $$("#fields-registry-body tr")[idx];
      const other = mode === "form" ? trReg?.querySelector(".js-label") : trForm?.querySelector(".js-label");
      if (other && document.activeElement !== other) other.value = f.label;
    };
    labInp.addEventListener("input", applyLabel);
    labInp.addEventListener("change", applyLabel);
  }

  const typeSel = tr.querySelector(".js-type");
  if (typeSel) {
    typeSel.addEventListener("change", (e) => {
      f.type = e.target.value;
      if (bt[f.key] !== undefined) {
        f.builtin = true;
      } else {
        f.builtin = false;
        if (f.type !== "select") delete f.options_list;
        else if (!f.options_list) f.options_list = listNames[0] || "channel";
      }
      renderFormFieldsEditor();
      renderRegistryFieldsEditor();
    });
  }

  if (mode === "form") {
    tr.querySelector(".js-fw")?.addEventListener("change", (e) => {
      f.form_width = e.target.value;
    });
    const ol = tr.querySelector(".js-opt-list");
    if (ol)
      ol.addEventListener("change", (e) => {
        f.options_list = e.target.value;
      });
    tr.querySelector(".js-req")?.addEventListener("change", (e) => {
      f.required = e.target.checked;
    });
    tr.querySelector(".js-form")?.addEventListener("change", (e) => {
      f.show_form = e.target.checked;
    });
    tr.querySelector(".js-up")?.addEventListener("click", () => {
      if (idx <= 0) return;
      [workingConfig.fields[idx - 1], workingConfig.fields[idx]] = [workingConfig.fields[idx], workingConfig.fields[idx - 1]];
      renderFormFieldsEditor();
      renderRegistryFieldsEditor();
    });
    tr.querySelector(".js-down")?.addEventListener("click", () => {
      if (idx >= workingConfig.fields.length - 1) return;
      [workingConfig.fields[idx + 1], workingConfig.fields[idx]] = [workingConfig.fields[idx], workingConfig.fields[idx + 1]];
      renderFormFieldsEditor();
      renderRegistryFieldsEditor();
    });
    tr.querySelector(".js-del-field")?.addEventListener("click", () => {
      workingConfig.fields = workingConfig.fields.filter((x) => x !== f);
      renderFormFieldsEditor();
      renderRegistryFieldsEditor();
    });
  }

  if (mode === "registry") {
    tr.querySelector(".js-tab")?.addEventListener("change", (e) => {
      f.show_table = e.target.checked;
    });
  }
}

function renderFormFieldsEditor() {
  coerceWorkingCustomFieldTypes();
  $("#fields-form-head").innerHTML = `<tr>
    <th></th><th>Ключ</th><th>Подпись</th><th>Тип</th><th>Ширина</th><th>Обяз.</th><th>Форма</th><th>Список</th><th></th>
  </tr>`;
  const tbody = $("#fields-editor-body");
  tbody.innerHTML = "";
  const len = (workingConfig.fields || []).length;
  (workingConfig.fields || []).forEach((f, idx) => {
    const tr = document.createElement("tr");
    tr.innerHTML = fieldRowHtml(f, idx, len, "form");
    wireFieldRow(tr, f, idx, "form");
    tbody.appendChild(tr);
  });
}

function renderRegistryFieldsEditor() {
  coerceWorkingCustomFieldTypes();
  $("#fields-registry-head").innerHTML = `<tr>
    <th>#</th><th>Ключ</th><th>Подпись</th><th>Тип</th><th>Табл.</th><th></th>
  </tr>`;
  const tbody = $("#fields-registry-body");
  tbody.innerHTML = "";
  const len = (workingConfig.fields || []).length;
  (workingConfig.fields || []).forEach((f, idx) => {
    const tr = document.createElement("tr");
    tr.innerHTML = fieldRowHtml(f, idx, len, "registry");
    wireFieldRow(tr, f, idx, "registry");
    tbody.appendChild(tr);
  });
}

function coerceWorkingFileFieldTypes() {
  const bt = appConfig.meta?.file_builtin_types || {};
  const ok = new Set(customFieldTypesForSelect());
  for (const f of workingConfig.file_fields || []) {
    if (bt[f.key] !== undefined) {
      if (FILE_BUILTIN_STRING_KEYS.has(f.key)) {
        const def = bt[f.key];
        const fallback = def === "textarea" ? "textarea" : "text";
        if (f.type !== "text" && f.type !== "textarea") f.type = fallback;
      }
      continue;
    }
    if (ok.has(f.type)) continue;
    f.type = ok.has("text") ? "text" : [...ok][0] || "text";
  }
}

/** Тип поля в таблице настроек «Карточка файлы» / «Файлы (таблица)». */
function fileFieldTypeCellInnerHtml(f) {
  const bt = appConfig.meta?.file_builtin_types || {};
  const isStd = bt[f.key] !== undefined;
  const typeLabel = isStd ? bt[f.key] : f.type || "text";

  if (!isStd) {
    const types = customFieldTypesForSelect();
    let cur = f.type || "text";
    if (!types.includes(cur)) cur = types[0] || "text";
    const opts = types
      .map((t) => `<option value="${escapeAttr(t)}" ${t === cur ? "selected" : ""}>${escapeHtml(t)}</option>`)
      .join("");
    return `<select class="inp-cell js-file-type">${opts}</select>`;
  }
  if (FILE_BUILTIN_STRING_KEYS.has(f.key)) {
    const cur = effectiveFileBuiltinStringType(f, bt);
    return `<select class="inp-cell js-file-type">
          <option value="text" ${cur === "text" ? "selected" : ""}>text</option>
          <option value="textarea" ${cur === "textarea" ? "selected" : ""}>textarea</option>
        </select>`;
  }
  return `<span class="mono small">${escapeHtml(typeLabel)}</span>`;
}

function fileFieldRowHtml(f, idx, len, mode) {
  const listNames = Object.keys(workingConfig.lists || {}).sort();
  const order = appConfig.meta?.file_field_order || [];
  const bt = appConfig.meta?.file_builtin_types || {};
  const isStd = bt[f.key] !== undefined;
  const selLists =
    !isStd && f.type === "select"
      ? `<select class="inp-cell js-file-opt-list">
           ${listNames.map((n) => `<option value="${escapeAttr(n)}" ${n === f.options_list ? "selected" : ""}>${escapeHtml(n)}</option>`).join("")}
           </select>`
      : "—";

  const usedStd = new Set(
    (workingConfig.file_fields || []).map((x, j) => (j !== idx && bt[x.key] !== undefined ? x.key : null)).filter(Boolean)
  );

  let keyCell;
  if (mode === "registry") {
    keyCell = `<td><span class="mono small">${escapeHtml(f.key)}</span></td>`;
  } else if (isStd) {
    const opts = order
      .map((k) => {
        if (!bt[k]) return "";
        const dis = usedStd.has(k) && k !== f.key;
        return `<option value="${escapeAttr(k)}" ${k === f.key ? "selected" : ""} ${dis ? "disabled" : ""}>${escapeHtml(k)}</option>`;
      })
      .join("");
    keyCell = `<td><select class="inp-cell mono small js-file-key-builtin">${opts}</select></td>`;
  } else {
    keyCell = `<td><input type="text" class="inp-cell mono small js-file-key-custom" value="${escapeAttr(f.key)}" title="extra_имя" spellcheck="false" /></td>`;
  }

  if (mode === "registry") {
    return `
      <tr data-file-field-idx="${idx}">
        <td class="muted small mono">${idx + 1}</td>
        ${keyCell}
        <td><input type="text" class="inp-cell js-label" value="${escapeAttr(f.label)}" /></td>
        <td>${fileFieldTypeCellInnerHtml(f)}</td>
        <td class="center"><input type="checkbox" class="js-file-tab" ${f.show_table !== false ? "checked" : ""} /></td>
        <td></td>
      </tr>`;
  }

  const fwVal = ["full", "half", "third"].includes(String(f.form_width || "full").toLowerCase())
    ? String(f.form_width || "full").toLowerCase()
    : "full";
  const showFormCell =
    f.key === "registry_number"
      ? `<td class="center muted">—</td>`
      : `<td class="center"><input type="checkbox" class="js-file-form" ${f.show_form !== false ? "checked" : ""} /></td>`;

  return `
    <tr data-file-field-idx="${idx}">
      <td class="nowrap">
        <button type="button" class="btn btn-ghost btn-sm js-file-up" ${idx === 0 ? "disabled" : ""}>↑</button>
        <button type="button" class="btn btn-ghost btn-sm js-file-down" ${idx >= len - 1 ? "disabled" : ""}>↓</button>
      </td>
      ${keyCell}
      <td><input type="text" class="inp-cell js-label" value="${escapeAttr(f.label)}" /></td>
      <td>${fileFieldTypeCellInnerHtml(f)}</td>
      <td><select class="inp-cell js-file-fw">
          <option value="full" ${fwVal === "full" ? "selected" : ""}>Вся строка</option>
          <option value="half" ${fwVal === "half" ? "selected" : ""}>½ строки</option>
          <option value="third" ${fwVal === "third" ? "selected" : ""}>⅓ строки</option>
        </select></td>
      ${
        f.key === "registry_number"
          ? `<td class="center muted">—</td>`
          : `<td class="center"><input type="checkbox" class="js-file-req" ${f.required ? "checked" : ""} /></td>`
      }
      ${showFormCell}
      <td>${selLists}</td>
      <td><button type="button" class="btn btn-danger btn-sm js-file-del-field">Удалить</button></td>
    </tr>`;
}

function wireFileFieldRow(tr, f, idx, mode) {
  const bt = appConfig.meta?.file_builtin_types || {};
  const listNames = Object.keys(workingConfig.lists || {}).sort();

  const selBuiltin = tr.querySelector(".js-file-key-builtin");
  if (selBuiltin && mode === "form") {
    selBuiltin.addEventListener("change", () => {
      const nk = selBuiltin.value.trim();
      if ((workingConfig.file_fields || []).some((x, j) => j !== idx && x.key === nk)) {
        selBuiltin.value = f.key;
        alert("Этот стандартный ключ уже используется в другой строке.");
        return;
      }
      f.key = nk;
      f.builtin = true;
      f.type = bt[nk];
      const bl = appConfig.meta?.file_labels || {};
      if (bl[nk]) f.label = bl[nk];
      renderFileFormFieldsEditor();
      renderFileRegistryFieldsEditor();
    });
  }

  const inpCustom = tr.querySelector(".js-file-key-custom");
  if (inpCustom && mode === "form") {
    const applyCustomKey = () => {
      const nk = inpCustom.value.trim().toLowerCase();
      if (!/^extra_[a-z0-9_]{1,48}$/.test(nk)) {
        alert("Ключ своего поля: extra_имя (латиница, цифры, подчёркивание).");
        inpCustom.value = f.key;
        return;
      }
      if ((workingConfig.file_fields || []).some((x, j) => j !== idx && x.key === nk)) {
        alert("Такой ключ уже есть.");
        inpCustom.value = f.key;
        return;
      }
      f.key = nk;
      f.builtin = false;
      if (!f.type) f.type = "text";
      renderFileFormFieldsEditor();
      renderFileRegistryFieldsEditor();
    };
    inpCustom.addEventListener("change", applyCustomKey);
    inpCustom.addEventListener("blur", applyCustomKey);
  }

  const labInp = tr.querySelector(".js-label");
  if (labInp) {
    const applyLabel = (e) => {
      f.label = e.target.value.trim() || f.key;
      const trForm = $$("#fields-file-editor-body tr")[idx];
      const trReg = $$("#fields-file-registry-body tr")[idx];
      const other = mode === "form" ? trReg?.querySelector(".js-label") : trForm?.querySelector(".js-label");
      if (other && document.activeElement !== other) other.value = f.label;
    };
    labInp.addEventListener("input", applyLabel);
    labInp.addEventListener("change", applyLabel);
  }

  const typeSel = tr.querySelector(".js-file-type");
  if (typeSel) {
    typeSel.addEventListener("change", (e) => {
      f.type = e.target.value;
      if (bt[f.key] !== undefined) {
        f.builtin = true;
      } else {
        f.builtin = false;
        if (f.type !== "select") delete f.options_list;
        else if (!f.options_list) f.options_list = listNames[0] || "channel";
      }
      renderFileFormFieldsEditor();
      renderFileRegistryFieldsEditor();
    });
  }

  if (mode === "form") {
    tr.querySelector(".js-file-fw")?.addEventListener("change", (e) => {
      f.form_width = e.target.value;
    });
    const ol = tr.querySelector(".js-file-opt-list");
    if (ol)
      ol.addEventListener("change", (e) => {
        f.options_list = e.target.value;
      });
    tr.querySelector(".js-file-req")?.addEventListener("change", (e) => {
      f.required = e.target.checked;
    });
    tr.querySelector(".js-file-form")?.addEventListener("change", (e) => {
      f.show_form = e.target.checked;
    });
    tr.querySelector(".js-file-up")?.addEventListener("click", () => {
      const arr = workingConfig.file_fields;
      if (idx <= 0) return;
      [arr[idx - 1], arr[idx]] = [arr[idx], arr[idx - 1]];
      renderFileFormFieldsEditor();
      renderFileRegistryFieldsEditor();
    });
    tr.querySelector(".js-file-down")?.addEventListener("click", () => {
      const arr = workingConfig.file_fields;
      if (idx >= arr.length - 1) return;
      [arr[idx + 1], arr[idx]] = [arr[idx], arr[idx + 1]];
      renderFileFormFieldsEditor();
      renderFileRegistryFieldsEditor();
    });
    tr.querySelector(".js-file-del-field")?.addEventListener("click", () => {
      workingConfig.file_fields = (workingConfig.file_fields || []).filter((x) => x !== f);
      renderFileFormFieldsEditor();
      renderFileRegistryFieldsEditor();
    });
  }

  if (mode === "registry") {
    tr.querySelector(".js-file-tab")?.addEventListener("change", (e) => {
      f.show_table = e.target.checked;
    });
  }
}

function renderFileFormFieldsEditor() {
  coerceWorkingFileFieldTypes();
  $("#fields-file-form-head").innerHTML = `<tr>
    <th></th><th>Ключ</th><th>Подпись</th><th>Тип</th><th>Ширина</th><th>Обяз.</th><th>Форма</th><th>Список</th><th></th>
  </tr>`;
  const tbody = $("#fields-file-editor-body");
  tbody.innerHTML = "";
  const len = (workingConfig.file_fields || []).length;
  (workingConfig.file_fields || []).forEach((f, idx) => {
    const tr = document.createElement("tr");
    tr.innerHTML = fileFieldRowHtml(f, idx, len, "form");
    wireFileFieldRow(tr, f, idx, "form");
    tbody.appendChild(tr);
  });
}

function renderFileRegistryFieldsEditor() {
  coerceWorkingFileFieldTypes();
  $("#fields-file-registry-head").innerHTML = `<tr>
    <th>#</th><th>Ключ</th><th>Подпись</th><th>Тип</th><th>Табл.</th><th></th>
  </tr>`;
  const tbody = $("#fields-file-registry-body");
  tbody.innerHTML = "";
  const len = (workingConfig.file_fields || []).length;
  (workingConfig.file_fields || []).forEach((f, idx) => {
    const tr = document.createElement("tr");
    tr.innerHTML = fileFieldRowHtml(f, idx, len, "registry");
    wireFileFieldRow(tr, f, idx, "registry");
    tbody.appendChild(tr);
  });
}

function syncFileFieldsFromDomForm() {
  const rows = $$("#fields-file-editor-body tr");
  const bt = appConfig.meta?.file_builtin_types || {};
  rows.forEach((tr, idx) => {
    const f = workingConfig.file_fields[idx];
    if (!f) return;

    const selBuiltin = tr.querySelector(".js-file-key-builtin");
    if (selBuiltin) {
      const nk = selBuiltin.value.trim();
      if (nk && bt[nk] !== undefined) {
        const taken = workingConfig.file_fields.some((x, j) => j !== idx && x.key === nk);
        if (!taken) {
          f.key = nk;
          f.builtin = true;
          f.type = bt[nk];
        }
      }
    }
    const inpCustom = tr.querySelector(".js-file-key-custom");
    if (inpCustom) {
      const nk = inpCustom.value.trim().toLowerCase();
      if (/^extra_[a-z0-9_]{1,48}$/.test(nk)) {
        const taken = workingConfig.file_fields.some((x, j) => j !== idx && x.key === nk);
        if (!taken) {
          f.key = nk;
          f.builtin = false;
        }
      }
    }

    const lab = tr.querySelector(".js-label");
    if (lab) f.label = lab.value.trim() || f.key;

    const typeSel = tr.querySelector(".js-file-type");
    if (typeSel) {
      f.type = typeSel.value;
      if (bt[f.key] !== undefined) f.builtin = true;
      else f.builtin = false;
    }

    const fw = tr.querySelector(".js-file-fw");
    if (fw) f.form_width = fw.value;

    const optList = tr.querySelector(".js-file-opt-list");
    if (optList && bt[f.key] === undefined && f.type === "select") {
      f.options_list = optList.value;
    }
    if (bt[f.key] === undefined && f.type !== "select") {
      delete f.options_list;
    }

    const rq = tr.querySelector(".js-file-req");
    if (rq) f.required = rq.checked;
    const fm = tr.querySelector(".js-file-form");
    if (fm) f.show_form = fm.checked;
  });
}

function syncFileFieldsFromDomRegistry() {
  const rows = $$("#fields-file-registry-body tr");
  rows.forEach((tr, idx) => {
    const f = workingConfig.file_fields[idx];
    if (!f) return;
    const tb = tr.querySelector(".js-file-tab");
    if (tb) f.show_table = tb.checked;
  });
}

function syncFieldsFromDomForm() {
  const rows = $$("#fields-editor-body tr");
  const bt = appConfig.meta?.builtin_types || {};
  rows.forEach((tr, idx) => {
    const f = workingConfig.fields[idx];
    if (!f) return;

    const selBuiltin = tr.querySelector(".js-key-builtin");
    if (selBuiltin) {
      const nk = selBuiltin.value.trim();
      if (nk && bt[nk] !== undefined) {
        const taken = workingConfig.fields.some((x, j) => j !== idx && x.key === nk);
        if (!taken) {
          f.key = nk;
          f.builtin = true;
          f.type = bt[nk];
        }
      }
    }
    const inpCustom = tr.querySelector(".js-key-custom");
    if (inpCustom) {
      const nk = inpCustom.value.trim().toLowerCase();
      if (/^extra_[a-z0-9_]{1,48}$/.test(nk)) {
        const taken = workingConfig.fields.some((x, j) => j !== idx && x.key === nk);
        if (!taken) {
          f.key = nk;
          f.builtin = false;
        }
      }
    }

    const lab = tr.querySelector(".js-label");
    if (lab) f.label = lab.value.trim() || f.key;

    const typeSel = tr.querySelector(".js-type");
    if (typeSel) {
      f.type = typeSel.value;
      if (bt[f.key] !== undefined) f.builtin = true;
      else f.builtin = false;
    }

    const fw = tr.querySelector(".js-fw");
    if (fw) f.form_width = fw.value;

    const optList = tr.querySelector(".js-opt-list");
    if (optList && bt[f.key] === undefined && f.type === "select") {
      f.options_list = optList.value;
    }
    if (bt[f.key] === undefined && f.type !== "select") {
      delete f.options_list;
    }

    const rq = tr.querySelector(".js-req");
    if (rq) f.required = rq.checked;
    const fm = tr.querySelector(".js-form");
    if (fm) f.show_form = fm.checked;
  });
}

function syncFieldsFromDomRegistry() {
  const rows = $$("#fields-registry-body tr");
  rows.forEach((tr, idx) => {
    const f = workingConfig.fields[idx];
    if (!f) return;
    const tb = tr.querySelector(".js-tab");
    if (tb) f.show_table = tb.checked;
  });
}

function syncListsFromDom() {
  document.querySelectorAll(".list-block").forEach((box) => {
    const name = box.dataset.listName;
    const rows = box.querySelectorAll(".list-rows tr");
    const arr = [];
    rows.forEach((tr) => {
      const v = tr.querySelector(".js-val")?.value.trim() || "";
      const lab = tr.querySelector(".js-lab")?.value.trim() || "";
      arr.push({ value: v, label: lab });
    });
    workingConfig.lists[name] = arr;
  });
}

async function saveAdminConfig() {
  clearSettingsError();
  syncListsFromDom();
  syncFieldsFromDomForm();
  syncFieldsFromDomRegistry();
  syncFileFieldsFromDomForm();
  syncFileFieldsFromDomRegistry();
  const saved = await api("/api/admin/config" + projectQuery(), {
    method: "PUT",
    body: JSON.stringify({
      fields: workingConfig.fields,
      lists: workingConfig.lists,
      file_fields: workingConfig.file_fields,
    }),
  });
  appConfig = saved;
  workingConfig = deepClone(saved);
  await loadLetters();
  renderTable();
  renderFileTable();
  renderListsEditor();
  renderFormFieldsEditor();
  renderRegistryFieldsEditor();
  renderFileFormFieldsEditor();
  renderFileRegistryFieldsEditor();
}

async function renderProjectsTable() {
  const tbody = $("#projects-body");
  if (!tbody || !isAdmin) return;
  try {
    const list = await api("/api/projects");
    tbody.innerHTML = list
      .map((p) => {
        const del =
          list.length <= 1
            ? ""
            : `<button type="button" class="btn btn-danger btn-sm js-proj-del" data-id="${p.id}">Удалить</button>`;
        return `<tr>
          <td class="mono">${p.id}</td>
          <td>${escapeHtml(p.name)}</td>
          <td class="mono">${escapeHtml(p.slug)}</td>
          <td class="actions">${del}</td>
        </tr>`;
      })
      .join("");
  } catch (e) {
    tbody.innerHTML = `<tr><td colspan="4" class="empty">${escapeHtml(e.message)}</td></tr>`;
  }
}

document.addEventListener("DOMContentLoaded", async () => {
  currentProjectId = readStoredProjectId();

  $("#project-gate")?.addEventListener("click", async (ev) => {
    const raw = ev.target;
    const el = raw instanceof Element ? raw : raw.parentElement;
    if (el?.closest("#btn-gate-admin")) {
      ev.preventDefault();
      ev.stopPropagation();
      await openAdminFromGate();
      return;
    }
    if (el?.closest("#project-gate-btn")) {
      ev.preventDefault();
      const gate = $("#project-gate");
      const overlay = gate && gate.classList.contains("project-gate--overlay");
      if (overlay) {
        await applyProjectSwitch();
      } else {
        await confirmProjectAndEnter();
      }
      return;
    }
    const g = $("#project-gate");
    if (g && g.classList.contains("project-gate--overlay") && raw === g) {
      hideProjectGate();
    }
  });

  $("#btn-change-project")?.addEventListener("click", () => {
    const sel = $("#project-gate-select");
    if (sel) sel.value = String(currentProjectId);
    showProjectGate(true);
  });

  try {
    await loadProjects();
    if (sessionStorage.getItem(SESSION_WORKSPACE_KEY) === "1") {
      hideProjectGate();
      showAppShell();
      await applyCurrentProjectData();
    }
  } catch (e) {
    const err = $("#load-error");
    if (err) {
      err.textContent = e.message || String(e);
      err.classList.remove("hidden");
    }
  }

  $("#btn-export-letters")?.addEventListener("click", () => {
    window.location.href = API + "/api/export/letters" + projectQuery();
  });
  $("#btn-export-files")?.addEventListener("click", () => {
    window.location.href = API + "/api/export/files" + projectQuery();
  });

  $$(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => showView(btn.dataset.view));
  });

  $$(".settings-subnav-btn").forEach((btn) => {
    btn.addEventListener("click", () => setSettingsPane(btn.dataset.settingsPane));
  });

  $$("#view-registry .tabs button").forEach((btn) => {
    btn.addEventListener("click", () => {
      $$("#view-registry .tabs button").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      currentFilter = btn.dataset.filter;
      loadLetters();
    });
  });

  $("#btn-open-letter-filter")?.addEventListener("click", () => openFilterModal("letters"));
  $("#btn-open-file-filter")?.addEventListener("click", () => openFilterModal("files"));
  $("#filter-btn-apply")?.addEventListener("click", () => applyFilterModal());
  $("#filter-btn-cancel")?.addEventListener("click", () => $("#filter-modal")?.classList.add("hidden"));
  $("#filter-btn-reset")?.addEventListener("click", () => resetFiltersFromModal());
  $("#filter-modal")?.addEventListener("click", (ev) => {
    if (ev.target.id === "filter-modal") $("#filter-modal")?.classList.add("hidden");
  });
  $("#filter-add-rule")?.addEventListener("click", () => {
    const cur = collectFilterRulesFromDom();
    const def = filterModalEntity === "letters" ? letterFilterFieldOptions() : fileFilterFieldOptions();
    cur.push({ field: def[0]?.value || "status", op: "contains", value: "" });
    renderFilterRulesHost(cur);
  });
  $("#filter-rules-host")?.addEventListener("change", (e) => {
    const t = e.target;
    if (!t.classList?.contains("js-fr-op")) return;
    const row = t.closest(".filter-rule-row");
    const val = row?.querySelector(".js-fr-value");
    if (!val) return;
    const dis = t.value === "empty" || t.value === "not_empty";
    val.disabled = dis;
    if (dis) val.value = "";
  });
  $("#filter-rules-host")?.addEventListener("click", (e) => {
    const del = e.target.closest(".js-fr-del");
    if (!del) return;
    const row = del.closest(".filter-rule-row");
    row?.remove();
    const host = $("#filter-rules-host");
    if (host && !host.querySelector(".filter-rule-row")) {
      host.innerHTML =
        '<p class="muted small filter-rules-empty">Нет дополнительных условий. Нажмите «+ Условие».</p>';
    }
  });

  document.addEventListener("click", (ev) => {
    const btn = ev.target.closest(".js-local-path");
    if (!btn) return;
    ev.preventDefault();
    const path = btn.getAttribute("data-path") || "";
    if (!path.trim()) return;
    const href = pathStringToFileHref(path);
    (async () => {
      try {
        await navigator.clipboard.writeText(path);
      } catch {
        /* ignore */
      }
      const w = window.open(href, "_blank", "noopener,noreferrer");
      const blocked = !w || w.closed;
      if (blocked) {
        const q = path.includes("'") ? '"' + path.replace(/"/g, '\\"') + '"' : "'" + path + "'";
        showToast(
          "Путь скопирован в буфер. Браузер не открывает file:// с этой страницы. В терминале Linux: xdg-open " +
            q
        );
      } else {
        showToast("Путь скопирован. Если папка не открылась — в терминале: xdg-open путь");
      }
    })();
  });

  $("#btn-add").addEventListener("click", () => openModal("Новая запись"));

  $("#btn-close-modal").addEventListener("click", closeModal);
  $("#btn-cancel").addEventListener("click", closeModal);
  $("#modal").addEventListener("click", (ev) => {
    if (ev.target.id === "modal") closeModal();
  });

  $("#letter-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    $("#form-error").classList.add("hidden");
    let payload;
    try {
      payload = collectLetterPayload();
    } catch (err) {
      $("#form-error").textContent = err.message || String(err);
      $("#form-error").classList.remove("hidden");
      return;
    }
    try {
      if (editingId) {
        const { direction: _d, ...rest } = payload;
        await api(`/api/letters/${editingId}` + projectQuery(), { method: "PATCH", body: JSON.stringify(rest) });
      } else {
        await api("/api/letters" + projectQuery(), { method: "POST", body: JSON.stringify(payload) });
      }
      closeModal();
      await loadLetters();
    } catch (e) {
      $("#form-error").textContent = e.message || String(e);
      $("#form-error").classList.remove("hidden");
    }
  });

  $("#letter-relations-list").addEventListener("click", async (ev) => {
    const btn = ev.target.closest(".js-rel-del");
    if (!btn || !editingId) return;
    const id = parseInt(btn.dataset.id, 10);
    if (!confirm("Удалить связь?")) return;
    try {
      await api(`/api/letter-relations/${id}`, { method: "DELETE" });
      await loadLetterRelations(editingId);
    } catch (e) {
      alert(e.message || String(e));
    }
  });

  $("#rel-add-btn")?.addEventListener("click", async () => {
    if (!editingId) return;
    const toId = parseInt($("#rel-to-id").value, 10);
    if (!toId || Number.isNaN(toId)) {
      alert("Укажите ID письма");
      return;
    }
    try {
      await api(`/api/projects/${currentProjectId}/letters/${editingId}/relations`, {
        method: "POST",
        body: JSON.stringify({
          to_letter_id: toId,
          relation_type: $("#rel-type").value || "related",
          note: $("#rel-note").value.trim() || null,
        }),
      });
      $("#rel-to-id").value = "";
      $("#rel-note").value = "";
      await loadLetterRelations(editingId);
    } catch (e) {
      alert(e.message || String(e));
    }
  });

  $("#letter-body").addEventListener("click", async (ev) => {
    const edit = ev.target.closest(".js-edit");
    const del = ev.target.closest(".js-del");
    if (edit) {
      const id = parseInt(edit.dataset.id, 10);
      const letter = letters.find((l) => l.id === id);
      if (letter) openModal("Редактирование", letter);
      return;
    }
    if (del) {
      const id = parseInt(del.dataset.id, 10);
      if (!confirm(`Удалить запись #${id}?`)) return;
      try {
        await api(`/api/letters/${id}` + projectQuery(), { method: "DELETE" });
        await loadLetters();
      } catch (e) {
        alert(e.message || String(e));
      }
    }
  });

  $("#file-tabs").addEventListener("click", (ev) => {
    const btn = ev.target.closest("button[data-file-filter]");
    if (!btn) return;
    $$("#file-tabs button").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    fileFilter = btn.dataset.fileFilter;
    loadFiles();
  });

  $("#btn-add-file").addEventListener("click", () => openFileModal(null));
  $("#file-btn-cancel").addEventListener("click", closeFileModal);
  $("#file-btn-close").addEventListener("click", closeFileModal);
  $("#file-modal").addEventListener("click", (ev) => {
    if (ev.target.id === "file-modal") closeFileModal();
  });

  $("#file-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    $("#file-form-error").classList.add("hidden");
    let payload;
    try {
      payload = collectFilePayload();
    } catch (err) {
      $("#file-form-error").textContent = err.message || String(err);
      $("#file-form-error").classList.remove("hidden");
      return;
    }
    try {
      if (editingFileId) {
        const { direction: _d, ...patch } = payload;
        await api(`/api/files/${editingFileId}` + projectQuery(), { method: "PATCH", body: JSON.stringify(patch) });
      } else {
        await api("/api/files" + projectQuery(), { method: "POST", body: JSON.stringify(payload) });
      }
      closeFileModal();
      await loadFiles();
    } catch (e) {
      $("#file-form-error").textContent = e.message || String(e);
      $("#file-form-error").classList.remove("hidden");
    }
  });

  $("#file-body").addEventListener("click", async (ev) => {
    const ed = ev.target.closest(".js-file-edit");
    const del = ev.target.closest(".js-file-del");
    if (ed) {
      const id = parseInt(ed.dataset.id, 10);
      const rec = files.find((x) => x.id === id);
      if (rec) openFileModal(rec);
      return;
    }
    if (del) {
      const id = parseInt(del.dataset.id, 10);
      if (!confirm(`Удалить запись о файлах #${id}?`)) return;
      try {
        await api(`/api/files/${id}` + projectQuery(), { method: "DELETE" });
        await loadFiles();
      } catch (e) {
        alert(e.message || String(e));
      }
    }
  });

  $("#login-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    clearSettingsError();
    const pw = $("#login-password").value;
    try {
      await api("/api/admin/login", { method: "POST", body: JSON.stringify({ password: pw }) });
      isAdmin = true;
      workingConfig = await api("/api/admin/config" + projectQuery());
      appConfig = deepClone(workingConfig);
      $("#login-password").value = "";
      refreshSettingsView();
      setSettingsPane(preferProjectsPaneAfterLogin ? "projects" : "password");
      preferProjectsPaneAfterLogin = false;
      renderTable();
      renderFileTable();
    } catch (e) {
      settingsError(e.message || String(e));
    }
  });

  $("#btn-logout").addEventListener("click", async () => {
    try {
      await api("/api/admin/logout", { method: "POST" });
    } catch {
      /* ignore */
    }
    isAdmin = false;
    refreshSettingsView();
  });

  $("#password-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    clearSettingsError();
    try {
      await api("/api/admin/password", {
        method: "POST",
        body: JSON.stringify({
          old_password: $("#pw-old").value,
          new_password: $("#pw-new").value,
        }),
      });
      $("#pw-old").value = "";
      $("#pw-new").value = "";
    } catch (e) {
      settingsError(e.message || String(e));
    }
  });

  $("#project-create-form")?.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const name = $("#project-new-name").value.trim();
    const slug = $("#project-new-slug").value.trim();
    if (!name) return;
    try {
      await api("/api/projects", {
        method: "POST",
        body: JSON.stringify({ name, slug: slug || null }),
      });
      $("#project-new-name").value = "";
      $("#project-new-slug").value = "";
      await loadProjects();
      await renderProjectsTable();
    } catch (e) {
      settingsError(e.message || String(e));
    }
  });

  $("#btn-project-refresh")?.addEventListener("click", () => renderProjectsTable());

  $("#projects-body")?.addEventListener("click", async (ev) => {
    const btn = ev.target.closest(".js-proj-del");
    if (!btn) return;
    const id = parseInt(btn.dataset.id, 10);
    if (!confirm(`Удалить проект #${id}? Данные реестров будут удалены.`)) return;
    try {
      await api(`/api/projects/${id}`, { method: "DELETE" });
      await loadProjects();
      await loadConfig();
      await loadLetters();
      await renderProjectsTable();
    } catch (e) {
      settingsError(e.message || String(e));
    }
  });

  $("#btn-add-list").addEventListener("click", () => {
    const name = prompt("Имя списка (латиница, например phase):", "my_list");
    if (!name) return;
    const n = name.trim().toLowerCase();
    if (!/^[a-z][a-z0-9_]{0,31}$/.test(n)) {
      alert("Имя: латинская буква, затем буквы, цифры или _");
      return;
    }
    if (workingConfig.lists[n]) {
      alert("Такой список уже есть");
      return;
    }
    workingConfig.lists[n] = [{ value: "v1", label: "Вариант 1" }];
    renderListsEditor();
  });

  $("#btn-add-builtin-field").addEventListener("click", () => {
    const order = appConfig.meta?.builtin_field_order || [];
    const labels = appConfig.meta?.builtin_labels || {};
    const used = new Set((workingConfig.fields || []).map((x) => x.key));
    const avail = order.filter((k) => !used.has(k));
    if (!avail.length) {
      alert("Все стандартные поля уже в списке.");
      return;
    }
    const hint = avail.join(", ");
    const choice = prompt(`Ключ стандартного поля:\n(${hint})`, avail[0]);
    if (!choice) return;
    const key = choice.trim();
    if (!avail.includes(key)) {
      alert("Выберите ключ из списка (ещё не добавленный).");
      return;
    }
    const bt = appConfig.meta?.builtin_types || {};
    workingConfig.fields.push({
      key,
      builtin: true,
      type: bt[key] || "text",
      label: labels[key] || key,
      required: false,
      show_form: true,
      show_table: key !== "notes",
      form_width: "full",
    });
    renderFormFieldsEditor();
    renderRegistryFieldsEditor();
  });

  $("#btn-add-field").addEventListener("click", () => {
    const keys = new Set((workingConfig.fields || []).map((x) => x.key));
    let k = `extra_${Date.now()}`;
    while (keys.has(k)) k += "_x";
    const listNames = Object.keys(workingConfig.lists || {});
    const ol = listNames.includes("channel") ? "channel" : listNames[0];
    workingConfig.fields.push({
      key: k,
      builtin: false,
      label: "Новое поле",
      type: "text",
      required: false,
      show_form: true,
      show_table: true,
      form_width: "full",
      ...(ol ? { options_list: ol } : {}),
    });
    renderFormFieldsEditor();
    renderRegistryFieldsEditor();
  });

  $("#btn-add-file-builtin-field")?.addEventListener("click", () => {
    const order = appConfig.meta?.file_field_order || [];
    const labels = appConfig.meta?.file_labels || {};
    const used = new Set((workingConfig.file_fields || []).map((x) => x.key));
    const avail = order.filter((k) => !used.has(k));
    if (!avail.length) {
      alert("Все стандартные поля уже в списке.");
      return;
    }
    const hint = avail.join(", ");
    const choice = prompt(`Ключ поля:\n(${hint})`, avail[0]);
    if (!choice) return;
    const key = choice.trim();
    if (!avail.includes(key)) {
      alert("Выберите ключ из списка (ещё не добавленный).");
      return;
    }
    const bt = appConfig.meta?.file_builtin_types || {};
    if (!workingConfig.file_fields) workingConfig.file_fields = [];
    workingConfig.file_fields.push({
      key,
      builtin: true,
      type: bt[key] || "text",
      label: labels[key] || key,
      required: ["direction", "registered_at", "title", "counterparty"].includes(key),
      show_form: key !== "registry_number",
      show_table: true,
      form_width: "full",
    });
    renderFileFormFieldsEditor();
    renderFileRegistryFieldsEditor();
  });

  $("#btn-add-file-field")?.addEventListener("click", () => {
    const keys = new Set((workingConfig.file_fields || []).map((x) => x.key));
    let k = `extra_${Date.now()}`;
    while (keys.has(k)) k += "_x";
    const listNames = Object.keys(workingConfig.lists || {});
    const ol = listNames.includes("channel") ? "channel" : listNames[0];
    if (!workingConfig.file_fields) workingConfig.file_fields = [];
    workingConfig.file_fields.push({
      key: k,
      builtin: false,
      label: "Новое поле",
      type: "text",
      required: false,
      show_form: true,
      show_table: true,
      form_width: "full",
      ...(ol ? { options_list: ol } : {}),
    });
    renderFileFormFieldsEditor();
    renderFileRegistryFieldsEditor();
  });

  const bindSave = (id) => {
    const el = $(id);
    if (el)
      el.addEventListener("click", async () => {
        try {
          await saveAdminConfig();
        } catch (e) {
          settingsError(e.message || String(e));
        }
      });
  };
  bindSave("#btn-save-config-lists");
  bindSave("#btn-save-config-form");
  bindSave("#btn-save-config-registry");
  bindSave("#btn-save-config-file-form");
  bindSave("#btn-save-config-file-registry");
});
