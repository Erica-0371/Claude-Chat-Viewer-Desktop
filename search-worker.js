let index = {}; // word -> [{convId, msgIndex, pos}]
let convTexts = {}; // convId -> [{msgIndex, text}]

self.onmessage = function(e) {
  const { type, data } = e.data;

  if (type === 'index') {
    const { convId, messages } = data;
    indexConversation(convId, messages);
    self.postMessage({ type: 'indexed', convId });
  }

  if (type === 'remove') {
    removeConversation(data.convId);
  }

  if (type === 'search') {
    const results = search(data.query, data.maxPerConv || 3);
    self.postMessage({ type: 'results', query: data.query, results });
  }
};

function indexConversation(convId, messages) {
  removeConversation(convId);
  const entries = [];

  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    if (!msg.content) continue;
    for (const block of msg.content) {
      const text = block.text || block.thinking || '';
      if (!text) continue;
      entries.push({ msgIndex: i, text, role: msg.role });
    }
  }

  convTexts[convId] = entries;
}

function removeConversation(convId) {
  delete convTexts[convId];
}

function search(query, maxPerConv) {
  if (!query || query.length < 1) return [];
  const q = query.toLowerCase();
  const results = [];

  for (const convId of Object.keys(convTexts)) {
    const entries = convTexts[convId];
    let hits = 0;

    for (const entry of entries) {
      if (hits >= maxPerConv) break;
      const lower = entry.text.toLowerCase();
      const idx = lower.indexOf(q);
      if (idx === -1) continue;

      const start = Math.max(0, idx - 25);
      const end = Math.min(entry.text.length, idx + query.length + 35);
      const snippet = {
        before: (start > 0 ? '...' : '') + entry.text.slice(start, idx),
        match: entry.text.slice(idx, idx + query.length),
        after: entry.text.slice(idx + query.length, end) + (end < entry.text.length ? '...' : ''),
        role: entry.role
      };

      results.push({
        convId,
        msgIndex: entry.msgIndex,
        snippet
      });
      hits++;
    }
  }

  return results;
}
