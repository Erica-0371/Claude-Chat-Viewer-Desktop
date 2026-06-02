// ===== State =====
const mainArea = document.getElementById('mainArea');
const sidebarList = document.getElementById('sidebarList');
const sidebarCount = document.getElementById('sidebarCount');
const indexProgress = document.getElementById('indexProgress');

let fileMetas = []; // from main process scan
let conversations = {}; // convId -> parsed conversation data (loaded on demand)
let activeId = null;
let currentConv = null;
let renderedCount = 0;
let loadingMore = false;
let scrollObserver = null;
let searchResults = [];
let searchDebounceTimer = null;

const BATCH_SIZE = 40;
let filters = { user: true, assistant: true, tool_call: true, tool_result: true, thinking: true };

// Search worker
const searchWorker = new Worker('search-worker.js');
let indexedCount = 0;

searchWorker.onmessage = function(e) {
  const { type, convId, query, results } = e.data;
  if (type === 'indexed') {
    indexedCount++;
    indexProgress.textContent = `索引中 ${indexedCount}/${fileMetas.length}`;
    if (indexedCount >= fileMetas.length) {
      indexProgress.style.display = 'none';
    }
  }
  if (type === 'results') {
    searchResults = results;
    renderSidebar();
  }
};

// ===== Init =====
async function init() {
  const config = await window.api.getConfig();
  if (config.directory) {
    loadDirectory(config.directory);
  }
}

async function selectDir() {
  const dir = await window.api.selectDirectory();
  if (!dir) return;
  await window.api.setConfig({ directory: dir });
  loadDirectory(dir);
}

async function changeDirectory() {
  await selectDir();
}

async function loadDirectory(dirPath) {
  document.getElementById('welcome').style.display = 'none';
  document.getElementById('appLayout').style.display = 'flex';

  fileMetas = await window.api.scanDirectory(dirPath);
  fileMetas.sort((a, b) => (b.rawTs || 0) - (a.rawTs || 0));
  conversations = {};
  activeId = null;
  indexedCount = 0;

  renderSidebar();

  // Index files in background for search
  if (fileMetas.length > 0) {
    indexProgress.style.display = '';
    indexProgress.textContent = `索引中 0/${fileMetas.length}`;
    indexFilesForSearch();
  }

  // Watch for changes
  window.api.onFileAdded(meta => {
    if (!fileMetas.find(f => f.filePath === meta.filePath)) {
      fileMetas.push(meta);
      renderSidebar();
      indexSingleFile(meta);
    }
  });
  window.api.onFileChanged(meta => {
    const idx = fileMetas.findIndex(f => f.filePath === meta.filePath);
    if (idx >= 0) fileMetas[idx] = meta;
    else fileMetas.push(meta);
    delete conversations[meta.filePath];
    renderSidebar();
    indexSingleFile(meta);
  });
  window.api.onFileRemoved(filePath => {
    fileMetas = fileMetas.filter(f => f.filePath !== filePath);
    delete conversations[filePath];
    if (activeId === filePath) activeId = null;
    renderSidebar();
    searchWorker.postMessage({ type: 'remove', data: { convId: filePath } });
  });
}

async function indexFilesForSearch() {
  for (const meta of fileMetas) {
    await indexSingleFile(meta);
  }
}

async function indexSingleFile(meta) {
  try {
    const text = await window.api.loadConversation(meta.filePath);
    const messages = parseConversation(text);
    conversations[meta.filePath] = buildConvData(meta, messages);
    searchWorker.postMessage({
      type: 'index',
      data: { convId: meta.filePath, messages }
    });
  } catch {}
}

function buildConvData(meta, messages) {
  return {
    id: meta.filePath,
    fileName: meta.fileName,
    title: meta.title,
    messages,
    rawTs: meta.rawTs,
    userCount: messages.filter(m => m.role === 'user').length,
    assistantCount: messages.filter(m => m.role === 'assistant').length,
    toolCallCount: messages.filter(m => m.role === 'tool_call').length,
    toolCount: messages.filter(m => m.role === 'tool_result').length
  };
}

// ===== Sidebar =====
function getDateGroup(ts) {
  if (!ts) return '更早';
  const now = new Date();
  const d = new Date(ts);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const yesterday = new Date(today - 86400000);
  const weekAgo = new Date(today - 6 * 86400000);

  if (d >= today) return '今天';
  if (d >= yesterday) return '昨天';
  if (d >= weekAgo) return '本周';
  return '更早';
}

function getSortedMetas() {
  const sortOrder = document.getElementById('sortOrder').value;
  const list = [...fileMetas];

  if (sortOrder === 'newest') list.sort((a, b) => (b.rawTs || 0) - (a.rawTs || 0));
  else if (sortOrder === 'oldest') list.sort((a, b) => (a.rawTs || 0) - (b.rawTs || 0));
  else if (sortOrder === 'name') list.sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'));

  return list;
}

function onSearchInput() {
  clearTimeout(searchDebounceTimer);
  const query = document.getElementById('searchInput').value.trim();

  if (!query) {
    searchResults = [];
    renderSidebar();
    return;
  }

  searchDebounceTimer = setTimeout(() => {
    searchWorker.postMessage({ type: 'search', data: { query, maxPerConv: 3 } });
  }, 200);
}

function renderSidebar() {
  const query = document.getElementById('searchInput').value.trim().toLowerCase();
  const sorted = getSortedMetas();

  // If searching, filter to only metas with results
  let displayMetas = sorted;
  const hitsByConv = {};
  if (query && searchResults.length > 0) {
    for (const r of searchResults) {
      if (!hitsByConv[r.convId]) hitsByConv[r.convId] = [];
      hitsByConv[r.convId].push(r);
    }
    displayMetas = sorted.filter(m => hitsByConv[m.filePath]);
  } else if (query && searchResults.length === 0 && indexedCount > 0) {
    displayMetas = [];
  }

  sidebarCount.textContent = displayMetas.length + (displayMetas.length < fileMetas.length ? '/' + fileMetas.length : '');
  sidebarList.innerHTML = '';

  const sortOrder = document.getElementById('sortOrder').value;
  const useGroups = !query && sortOrder === 'newest';

  if (useGroups) {
    const groups = {};
    const groupOrder = ['今天', '昨天', '本周', '更早'];
    for (const meta of displayMetas) {
      const group = getDateGroup(meta.rawTs);
      if (!groups[group]) groups[group] = [];
      groups[group].push(meta);
    }
    for (const groupName of groupOrder) {
      const items = groups[groupName];
      if (!items || items.length === 0) continue;
      renderDateGroup(groupName, items, hitsByConv);
    }
  } else {
    for (const meta of displayMetas) {
      sidebarList.appendChild(createSidebarItem(meta, hitsByConv[meta.filePath]));
    }
  }
}

function renderDateGroup(name, items, hitsByConv) {
  const group = document.createElement('div');
  group.className = 'date-group';

  const header = document.createElement('div');
  header.className = 'date-group-header';
  header.innerHTML = `<span class="arrow">&#9660;</span>${name}<span class="date-group-count">${items.length}</span>`;
  header.onclick = () => {
    header.classList.toggle('collapsed');
  };

  const container = document.createElement('div');
  container.className = 'date-group-items';
  for (const meta of items) {
    container.appendChild(createSidebarItem(meta, hitsByConv[meta.filePath]));
  }

  group.appendChild(header);
  group.appendChild(container);
  sidebarList.appendChild(group);
}

function createSidebarItem(meta, hits) {
  const item = document.createElement('div');
  item.className = 'sidebar-item' + (meta.filePath === activeId ? ' active' : '');
  item.onclick = () => selectConversation(meta.filePath);

  const dateStr = meta.rawTs ? new Date(meta.rawTs).toLocaleString('zh-CN', {
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
  }) : '';

  let hitsHtml = '';
  if (hits && hits.length > 0) {
    hitsHtml = '<div class="search-hits">' + hits.map(h => {
      const s = h.snippet;
      const roleChar = s.role === 'user' ? 'U' : s.role === 'assistant' ? 'A' : 'T';
      return `<div class="search-hit" onclick="event.stopPropagation();jumpToMessage('${escapeAttr(h.convId)}',${h.msgIndex},'${escapeAttr(document.getElementById('searchInput').value.trim())}')"><span class="hit-role">${roleChar}</span>${escapeHtml(s.before)}<mark>${escapeHtml(s.match)}</mark>${escapeHtml(s.after)}</div>`;
    }).join('') + '</div>';
  }

  item.innerHTML = `
    <div class="sidebar-item-title">${escapeHtml(meta.title)}</div>
    ${hitsHtml}
    <div class="sidebar-item-meta">
      <span>${escapeHtml(meta.fileName)}</span>
      <span>${formatSize(meta.size)}</span>
      ${dateStr ? `<span>${dateStr}</span>` : ''}
    </div>
  `;
  return item;
}

function formatSize(bytes) {
  if (bytes < 1024) return bytes + 'B';
  if (bytes < 1048576) return (bytes / 1024).toFixed(0) + 'KB';
  return (bytes / 1048576).toFixed(1) + 'MB';
}

// ===== Conversation Loading =====
async function selectConversation(filePath) {
  activeId = filePath;
  renderSidebar();

  let conv = conversations[filePath];
  if (!conv) {
    mainArea.innerHTML = '<div class="empty-main">加载中...</div>';
    try {
      const text = await window.api.loadConversation(filePath);
      const messages = parseConversation(text);
      const meta = fileMetas.find(m => m.filePath === filePath);
      conv = buildConvData(meta || { filePath, fileName: filePath, title: filePath, rawTs: 0, size: 0 }, messages);
      conversations[filePath] = conv;
    } catch (err) {
      mainArea.innerHTML = `<div class="empty-main">加载失败: ${err.message}</div>`;
      return;
    }
  }

  document.getElementById('exportBtn').style.display = '';
  renderChat(conv);
}

// ===== Jump to message =====
async function jumpToMessage(convId, msgIndex, query) {
  await selectConversation(convId);
  const conv = conversations[convId];
  if (!conv) return;

  while (renderedCount <= msgIndex) renderBatch();

  const container = document.getElementById('chatMessages');
  if (!container) return;
  const targetEl = container.children[msgIndex];
  if (!targetEl) return;

  targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
  targetEl.classList.add('msg-highlight');
  setTimeout(() => targetEl.classList.remove('msg-highlight'), 2500);

  if (query) highlightInMessage(targetEl, query);
}

function highlightInMessage(el, query) {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);

  for (const node of nodes) {
    const idx = node.textContent.toLowerCase().indexOf(query.toLowerCase());
    if (idx === -1) continue;
    const range = document.createRange();
    range.setStart(node, idx);
    range.setEnd(node, idx + query.length);
    const mark = document.createElement('mark');
    mark.className = 'search-mark';
    range.surroundContents(mark);
    setTimeout(() => { if (mark.parentNode) mark.outerHTML = mark.textContent; }, 3000);
    break;
  }
}

// ===== Chat Rendering =====
function renderChat(conv) {
  currentConv = conv;
  renderedCount = 0;
  const { messages, userCount, assistantCount, toolCallCount, toolCount } = conv;
  mainArea.innerHTML = '';

  const statsDiv = document.createElement('div');
  statsDiv.className = 'stats';
  statsDiv.innerHTML = `<span>共 ${messages.length} 条消息</span><span>用户 ${userCount}</span><span>助手 ${assistantCount}</span><span>工具调用 ${toolCallCount}</span><span>工具返回 ${toolCount}</span>`;
  mainArea.appendChild(statsDiv);

  const filterBar = document.createElement('div');
  filterBar.className = 'filter-bar';
  filterBar.innerHTML = `
    <span style="font-size:11px;color:#9ca3af;margin-right:2px">显示:</span>
    <label class="filter-user"><input type="checkbox" ${filters.user ? 'checked' : ''} onchange="toggleFilter('user',this.checked)">用户</label>
    <label class="filter-assistant"><input type="checkbox" ${filters.assistant ? 'checked' : ''} onchange="toggleFilter('assistant',this.checked)">助手</label>
    <label class="filter-tool-call"><input type="checkbox" ${filters.tool_call ? 'checked' : ''} onchange="toggleFilter('tool_call',this.checked)">工具调用</label>
    <label class="filter-tool"><input type="checkbox" ${filters.tool_result ? 'checked' : ''} onchange="toggleFilter('tool_result',this.checked)">工具返回</label>
    <label class="filter-thinking"><input type="checkbox" ${filters.thinking ? 'checked' : ''} onchange="toggleFilter('thinking',this.checked)">思考</label>
  `;
  mainArea.appendChild(filterBar);

  const container = document.createElement('div');
  container.className = 'chat-container';
  container.id = 'chatMessages';
  mainArea.appendChild(container);

  const sentinel = document.createElement('div');
  sentinel.id = 'loadMoreSentinel';
  sentinel.style.height = '1px';
  mainArea.appendChild(sentinel);

  renderBatch();
  setupScrollObserver();
  mainArea.scrollTop = 0;
}

function renderBatch() {
  if (!currentConv || renderedCount >= currentConv.messages.length) return;
  loadingMore = true;
  const container = document.getElementById('chatMessages');
  if (!container) return;

  const fragment = document.createDocumentFragment();
  const end = Math.min(renderedCount + BATCH_SIZE, currentConv.messages.length);
  for (let i = renderedCount; i < end; i++) {
    const el = createMessageEl(currentConv.messages[i]);
    applyFilter(el, currentConv.messages[i]);
    fragment.appendChild(el);
  }
  container.appendChild(fragment);
  renderedCount = end;
  loadingMore = false;
  updateLoadProgress();
}

function updateLoadProgress() {
  if (!currentConv) return;
  let indicator = document.getElementById('loadProgress');
  if (renderedCount >= currentConv.messages.length) {
    if (indicator) indicator.remove();
    return;
  }
  if (!indicator) {
    indicator = document.createElement('div');
    indicator.id = 'loadProgress';
    indicator.style.cssText = 'text-align:center;padding:6px;color:#9ca3af;font-size:11px';
    const sentinel = document.getElementById('loadMoreSentinel');
    if (sentinel) sentinel.before(indicator);
  }
  indicator.textContent = `已加载 ${renderedCount} / ${currentConv.messages.length}`;
}

function setupScrollObserver() {
  if (scrollObserver) scrollObserver.disconnect();
  const sentinel = document.getElementById('loadMoreSentinel');
  if (!sentinel) return;
  scrollObserver = new IntersectionObserver(entries => {
    if (entries[0].isIntersecting && !loadingMore) renderBatch();
  }, { root: mainArea, rootMargin: '200px' });
  scrollObserver.observe(sentinel);
}

function toggleFilter(type, checked) {
  filters[type] = checked;
  if (!currentConv) return;
  const container = document.getElementById('chatMessages');
  if (!container) return;
  const els = container.children;
  for (let i = 0; i < els.length; i++) {
    applyFilter(els[i], currentConv.messages[i]);
  }
}

function applyFilter(el, msg) {
  if (!msg) return;
  let visible = true;
  if (msg.role === 'user' && !filters.user) visible = false;
  if (msg.role === 'assistant' && !filters.assistant) visible = false;
  if (msg.role === 'tool_call' && !filters.tool_call) visible = false;
  if (msg.role === 'tool_result' && !filters.tool_result) visible = false;
  el.style.display = visible ? '' : 'none';

  if ((msg.role === 'assistant' || msg.role === 'tool_call') && el.style.display !== 'none') {
    el.querySelectorAll('.collapsible.thinking').forEach(t => {
      t.style.display = filters.thinking ? '' : 'none';
    });
  }
}

// ===== Export =====
async function exportHtml() {
  if (!activeId) return;
  const conv = conversations[activeId];
  if (!conv) return;

  const css = document.querySelector('style').textContent;
  const container = document.createElement('div');
  container.className = 'chat-container';
  for (const msg of conv.messages) container.appendChild(createMessageEl(msg));
  const statsHtml = `<span>共 ${conv.messages.length} 条消息</span><span>用户 ${conv.userCount}</span><span>助手 ${conv.assistantCount}</span><span>工具调用 ${conv.toolCallCount}</span><span>工具返回 ${conv.toolCount}</span>`;

  const html = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0">
<title>${escapeHtml(conv.title)} - Chat Viewer</title><style>${css}</style></head>
<body>
<div class="header" style="-webkit-app-region:initial"><h1>${escapeHtml(conv.title)}</h1></div>
<div style="max-width:860px;margin:0 auto;padding:24px 16px 100px">
<div class="stats">${statsHtml}</div>${container.innerHTML}</div>
<script>
function copyCode(btn){const code=btn.parentElement.querySelector('code').textContent;navigator.clipboard.writeText(code).then(()=>{btn.textContent='Copied!';btn.classList.add('copied');setTimeout(()=>{btn.textContent='Copy';btn.classList.remove('copied')},1500)})}
document.querySelectorAll('.collapsible-toggle').forEach(t=>{t.addEventListener('click',()=>{t.classList.toggle('open');t.nextElementSibling.classList.toggle('open')})});
<\/script></body></html>`;

  await window.api.saveFile(html, conv.fileName + '.html');
}

// ===== Message Parsing (reused from HTML version) =====
function parseConversation(text) {
  text = text.trim();
  let entries = [];

  if (text.includes('\n') && text[0] === '{') {
    const lines = text.split('\n');
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try { entries.push(JSON.parse(trimmed)); } catch {}
    }
  }

  if (entries.length === 0) {
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) entries = parsed;
      else if (parsed.chat_messages) entries = parsed.chat_messages;
      else if (parsed.messages) entries = parsed.messages;
      else entries = [parsed];
    } catch { return []; }
  }

  const skipTypes = new Set(['queue-operation','file-history-snapshot','last-prompt','summary','login','permission-mode']);
  const relevant = entries.filter(e => !skipTypes.has(e.type) && e.message);

  const msgGroups = new Map();
  const ordered = [];

  for (const entry of relevant) {
    const msgId = entry.message?.id;
    if (entry.type === 'assistant' && msgId) {
      if (!msgGroups.has(msgId)) {
        msgGroups.set(msgId, { entries: [], index: ordered.length });
        ordered.push({ groupId: msgId });
      }
      msgGroups.get(msgId).entries.push(entry);
    } else {
      ordered.push(entry);
    }
  }

  const messages = [];
  for (const item of ordered) {
    if (item.groupId) {
      const group = msgGroups.get(item.groupId);
      const merged = mergeAssistantGroup(group.entries);
      if (merged) messages.push(merged);
    } else {
      const normalized = normalizeEntry(item);
      if (normalized) messages.push(normalized);
    }
  }
  return messages;
}

function mergeAssistantGroup(entries) {
  if (!entries.length) return null;
  const final = entries.find(e => e.message?.stop_reason) || entries[entries.length - 1];
  const allContent = [];
  const seen = new Set();

  for (const e of entries) {
    const content = e.message?.content || [];
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      if (block.type === 'thinking' && block.thinking) {
        const key = 'thinking:' + block.thinking.substring(0, 100);
        if (!seen.has(key)) { seen.add(key); allContent.push(block); }
      }
    }
  }
  for (const e of entries) {
    const content = e.message?.content || [];
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      if (block.type === 'tool_use' && block.id) {
        if (!seen.has(block.id)) { seen.add(block.id); allContent.push(block); }
      }
    }
  }
  for (const e of entries) {
    const content = e.message?.content || [];
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      if (block.type === 'text' && block.text && block.text.trim()) {
        const key = 'text:' + block.text.substring(0, 100);
        if (!seen.has(key)) { seen.add(key); allContent.push(block); }
      }
    }
  }
  if (allContent.length === 0) return null;

  const hasText = allContent.some(b => b.type === 'text');
  const hasToolUse = allContent.some(b => b.type === 'tool_use');

  return {
    role: hasText ? 'assistant' : (hasToolUse ? 'tool_call' : 'assistant'),
    content: allContent,
    timestamp: final.timestamp,
    model: final.message?.model,
    usage: final.message?.usage,
    costUSD: final.costUSD,
    isError: final.isApiErrorMessage
  };
}

function normalizeEntry(entry) {
  const msg = entry.message;
  if (!msg) return null;
  const content = msg.content;
  let blocks = [];

  if (typeof content === 'string') {
    if (!content.trim()) return null;
    blocks = [{ type: 'text', text: content }];
  } else if (Array.isArray(content)) {
    blocks = content;
  }

  if (entry.isMeta) return null;

  const hasToolResult = blocks.some(b => b.type === 'tool_result');
  const userTexts = blocks.filter(b => b.type === 'text' && b.text);
  const cleanTexts = userTexts.filter(b => {
    const t = b.text.trim();
    return !t.startsWith('<local-command') && !t.startsWith('<ide_') && !t.startsWith('<command-') && !t.startsWith('<system-reminder');
  });

  if (entry.type === 'user' || msg.role === 'user') {
    if (hasToolResult) return { role: 'tool_result', content: blocks.filter(b => b.type === 'tool_result'), timestamp: entry.timestamp };
    if (cleanTexts.length === 0) return null;
    return { role: 'user', content: cleanTexts, timestamp: entry.timestamp };
  }

  if (entry.type === 'assistant' || msg.role === 'assistant') {
    const meaningful = blocks.filter(b => (b.type === 'text' && b.text && b.text.trim()) || b.type === 'thinking' || b.type === 'tool_use');
    if (meaningful.length === 0) return null;
    const hasText = meaningful.some(b => b.type === 'text');
    const hasToolUse = meaningful.some(b => b.type === 'tool_use');
    return {
      role: hasText ? 'assistant' : (hasToolUse ? 'tool_call' : 'assistant'),
      content: meaningful,
      timestamp: entry.timestamp,
      model: msg.model,
      usage: msg.usage,
      isError: entry.isApiErrorMessage
    };
  }
  return null;
}

// ===== Message Rendering =====
function createMessageEl(msg) {
  const div = document.createElement('div');
  div.className = 'msg ' + msg.role + '-msg';

  const header = document.createElement('div');
  header.className = 'msg-header';
  const roleSpan = document.createElement('span');
  roleSpan.className = 'msg-role ' + msg.role;
  const roleNames = { user: 'User', assistant: 'Assistant', tool_call: 'Tool Call', tool_result: 'Tool Result', system: 'System' };
  roleSpan.textContent = roleNames[msg.role] || msg.role;
  header.appendChild(roleSpan);

  if (msg.model) {
    const badge = document.createElement('span');
    badge.className = 'meta-badge';
    badge.textContent = msg.model;
    header.appendChild(badge);
  }
  if (msg.isError) {
    const badge = document.createElement('span');
    badge.className = 'meta-badge';
    badge.style.background = '#fee2e2';
    badge.style.color = '#dc2626';
    badge.textContent = 'Error';
    header.appendChild(badge);
  }
  if (msg.timestamp) {
    const time = document.createElement('span');
    time.className = 'msg-time';
    time.textContent = formatTime(msg.timestamp);
    header.appendChild(time);
  }

  div.appendChild(header);

  const body = document.createElement('div');
  body.className = 'msg-body';

  for (const block of (msg.content || [])) {
    if (block.type === 'text' && block.text) {
      const md = document.createElement('div');
      md.className = 'md';
      md.innerHTML = renderMarkdown(block.text);
      body.appendChild(md);
    } else if (block.type === 'thinking' && block.thinking) {
      body.appendChild(createCollapsible('Thinking', block.thinking, 'thinking'));
    } else if (block.type === 'tool_use') {
      const label = block.name + (block.input?.file_path ? ` (${shortPath(block.input.file_path)})` :
                   block.input?.command ? ` (${block.input.command.substring(0,60)}...)` :
                   block.input?.pattern ? ` (${block.input.pattern})` : '');
      body.appendChild(createCollapsible(label, JSON.stringify(block.input || {}, null, 2), 'tool-use', true));
    } else if (block.type === 'tool_result') {
      const content = typeof block.content === 'string' ? block.content :
                    Array.isArray(block.content) ? block.content.map(c => c.text || JSON.stringify(c)).join('\n') :
                    JSON.stringify(block.content || '', null, 2);
      body.appendChild(createCollapsible(`Result (${content.split('\n').length} lines)`, content, 'tool-result'));
    }
  }

  div.appendChild(body);
  return div;
}

function createCollapsible(label, content, type, isCode) {
  const wrapper = document.createElement('div');
  wrapper.className = 'collapsible ' + type;

  const toggle = document.createElement('button');
  toggle.className = 'collapsible-toggle';
  toggle.innerHTML = `<span class="arrow">&#9654;</span> ${escapeHtml(label)}`;

  const body = document.createElement('div');
  body.className = 'collapsible-content';
  if (isCode) {
    body.innerHTML = `<pre style="margin:0;background:transparent;padding:0"><code>${escapeHtml(content)}</code></pre>`;
  } else if (type === 'thinking') {
    const md = document.createElement('div');
    md.className = 'md';
    md.innerHTML = renderMarkdown(content);
    body.appendChild(md);
  } else {
    body.innerHTML = `<pre style="margin:0;background:transparent;padding:0;white-space:pre-wrap;word-break:break-all;font-size:11px">${escapeHtml(content)}</pre>`;
  }

  toggle.addEventListener('click', () => {
    toggle.classList.toggle('open');
    body.classList.toggle('open');
  });

  wrapper.appendChild(toggle);
  wrapper.appendChild(body);
  return wrapper;
}

// ===== Markdown =====
function renderMarkdown(text) {
  if (!text) return '';
  const codeBlocks = [];
  text = text.replace(/```(\w*)\n([\s\S]*?)```/g, (_, lang, code) => {
    codeBlocks.push({ lang, code });
    return `\x00CODEBLOCK${codeBlocks.length - 1}\x00`;
  });

  text = escapeHtml(text);

  text = text.replace(/\x00CODEBLOCK(\d+)\x00/g, (_, i) => {
    const cb = codeBlocks[parseInt(i)];
    const langLabel = cb.lang ? `<span style="position:absolute;top:6px;left:12px;font-size:10px;color:#7f849c">${cb.lang}</span>` : '';
    return `</p><pre>${langLabel}<button class="copy-btn" onclick="copyCode(this)">Copy</button><code>${escapeHtml(cb.code)}</code></pre><p>`;
  });

  text = text.replace(/`([^`]+)`/g, '<code>$1</code>');
  text = text.replace(/^#### (.+)$/gm, '</p><h4>$1</h4><p>');
  text = text.replace(/^### (.+)$/gm, '</p><h3>$1</h3><p>');
  text = text.replace(/^## (.+)$/gm, '</p><h2>$1</h2><p>');
  text = text.replace(/^# (.+)$/gm, '</p><h1>$1</h1><p>');
  text = text.replace(/^---+$/gm, '</p><hr><p>');
  text = text.replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>');
  text = text.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, '<em>$1</em>');
  text = text.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  text = text.replace(/^&gt; (.+)$/gm, '</p><blockquote>$1</blockquote><p>');

  text = text.replace(/(?:^(\|.+\|)\n(\|[-| :]+\|)\n((?:\|.+\|\n?)+))/gm, (match, headerRow, sepRow, bodyRows) => {
    const headers = headerRow.split('|').filter(c => c.trim()).map(c => `<th>${c.trim()}</th>`).join('');
    const rows = bodyRows.trim().split('\n').map(row => {
      const cells = row.split('|').filter(c => c.trim()).map(c => `<td>${c.trim()}</td>`).join('');
      return `<tr>${cells}</tr>`;
    }).join('');
    return `</p><table><thead><tr>${headers}</tr></thead><tbody>${rows}</tbody></table><p>`;
  });

  text = text.replace(/(?:^- .+$\n?)+/gm, match => {
    const items = match.trim().split('\n').map(l => `<li>${l.replace(/^- /, '')}</li>`).join('');
    return `</p><ul>${items}</ul><p>`;
  });
  text = text.replace(/(?:^\d+\. .+$\n?)+/gm, match => {
    const items = match.trim().split('\n').map(l => `<li>${l.replace(/^\d+\. /, '')}</li>`).join('');
    return `</p><ol>${items}</ol><p>`;
  });

  text = text.replace(/\n\n+/g, '</p><p>');
  text = text.replace(/\n/g, '<br>');
  text = '<p>' + text + '</p>';
  text = text.replace(/<p>\s*<\/p>/g, '');
  text = text.replace(/<p><br>\s*<\/p>/g, '');
  return text;
}

// ===== Utilities =====
function escapeHtml(text) {
  const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' };
  return text.replace(/[&<>"']/g, c => map[c]);
}

function escapeAttr(s) {
  return s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/"/g, '&quot;');
}

function shortPath(p) {
  if (!p) return '';
  const parts = p.replace(/\\/g, '/').split('/');
  return parts.length > 2 ? '.../' + parts.slice(-2).join('/') : p;
}

function formatTime(ts) {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch { return ''; }
}

function copyCode(btn) {
  const code = btn.parentElement.querySelector('code').textContent;
  navigator.clipboard.writeText(code).then(() => {
    btn.textContent = 'Copied!';
    btn.classList.add('copied');
    setTimeout(() => { btn.textContent = 'Copy'; btn.classList.remove('copied'); }, 1500);
  });
}

// ===== Start =====
init();
