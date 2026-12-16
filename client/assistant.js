import { escapeHTML } from './utils.js';

const SUGGESTIONS = [
  'Is this a good deal at the current price?',
  'What monthly rent would give me a 7% net yield?',
  'How risky is the loan, and how could I make it safer?',
  'Which of my saved properties is the strongest, and why?',
];
const MAX_HISTORY = 20;

function inline(text) {
  return text
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[\s(])\*([^*\s][^*]*)\*(?=[\s).,;:!?]|$)/g, '$1<em>$2</em>');
}

export function renderMarkdown(source) {
  const lines = escapeHTML(source).split(/\r?\n/);
  const out = [];
  let list = null;
  let para = [];

  const flushPara = () => {
    if (para.length) out.push(`<p>${inline(para.join('<br>'))}</p>`);
    para = [];
  };
  const flushList = () => {
    if (list) out.push(`<${list.tag}>${list.items.map((i) => `<li>${inline(i)}</li>`).join('')}</${list.tag}>`);
    list = null;
  };

  for (const raw of lines) {
    const line = raw.trimEnd();
    const bullet = line.match(/^\s*[-*•]\s+(.*)$/);
    const numbered = line.match(/^\s*\d+[.)]\s+(.*)$/);
    const heading = line.match(/^#{1,4}\s+(.*)$/);
    if (bullet || numbered) {
      flushPara();
      const tag = bullet ? 'ul' : 'ol';
      if (!list || list.tag !== tag) {
        flushList();
        list = { tag, items: [] };
      }
      list.items.push((bullet || numbered)[1]);
    } else if (heading) {
      flushPara();
      flushList();
      out.push(`<p class="md-heading">${inline(heading[1])}</p>`);
    } else if (!line.trim()) {
      flushPara();
      flushList();
    } else if (list && /^\s{2,}\S/.test(raw)) {
      list.items[list.items.length - 1] += ` ${line.trim()}`;
    } else {
      flushList();
      para.push(line);
    }
  }
  flushPara();
  flushList();
  return out.join('');
}

async function* readEvents(response) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let index;
    while ((index = buffer.indexOf('\n\n')) !== -1) {
      const chunk = buffer.slice(0, index);
      buffer = buffer.slice(index + 2);
      const data = chunk.split('\n').filter((l) => l.startsWith('data: ')).map((l) => l.slice(6)).join('\n');
      if (data) {
        try {
          yield JSON.parse(data);
        } catch {
          /* ignore malformed event */
        }
      }
    }
  }
}

export function initAssistant(getContext) {
  const els = {
    panel: document.getElementById('assistant'),
    toggle: document.getElementById('assistant-toggle'),
    close: document.getElementById('assistant-close'),
    clear: document.getElementById('assistant-clear'),
    log: document.getElementById('assistant-log'),
    form: document.getElementById('assistant-form'),
    input: document.getElementById('assistant-input'),
    send: document.getElementById('assistant-send'),
    scrim: document.getElementById('assistant-scrim'),
  };

  const history = [];
  let controller = null;
  let status = { available: null, model: '' };

  const isOpen = () => els.panel.classList.contains('open');

  function setOpen(open) {
    els.panel.classList.toggle('open', open);
    els.scrim.classList.toggle('open', open);
    els.panel.setAttribute('aria-hidden', String(!open));
    els.panel.inert = !open;
    els.toggle.setAttribute('aria-expanded', String(open));
    document.body.classList.toggle('assistant-open', open);
    if (open) setTimeout(() => els.input.focus(), 180);
    else if (els.panel.contains(document.activeElement)) els.toggle.focus();
  }

  function scrollToEnd() {
    els.log.scrollTop = els.log.scrollHeight;
  }

  function setBusy(busy) {
    els.send.classList.toggle('stop', busy);
    els.send.setAttribute('aria-label', busy ? 'Stop answering' : 'Send question');
    els.send.title = busy ? 'Stop' : 'Send';
    els.clear.disabled = busy;
  }

  function renderIntro() {
    const setup = status.available === false
      ? `<div class="assistant-setup">
          <p><strong>Connect an Anthropic API key to turn the assistant on.</strong> The rest of the app works without it.</p>
          <ol>
            <li>Sign in with the Anthropic CLI: <code>ant auth login</code>, or add <code>ANTHROPIC_API_KEY=…</code> to <code>server/.env</code>.</li>
            <li>Restart the server with <code>npm start</code>.</li>
          </ol>
        </div>`
      : '';
    els.log.innerHTML = `
      <div class="assistant-intro">
        <p class="assistant-intro-title">Ask about the deal on your screen.</p>
        <p>The assistant reads your pin, inputs, results, loan, exit and saved properties, and answers with your numbers.</p>
        ${setup}
        <div class="assistant-suggestions" role="list">
          ${SUGGESTIONS.map((s) => `<button type="button" class="suggestion" role="listitem" data-prompt="${escapeHTML(s)}">${escapeHTML(s)}</button>`).join('')}
        </div>
      </div>`;
  }

  function addMessage(role, html = '') {
    els.log.querySelector('.assistant-intro')?.remove();
    const item = document.createElement('div');
    item.className = `msg msg-${role}`;
    item.innerHTML = role === 'user'
      ? `<div class="msg-body">${html}</div>`
      : `<div class="msg-meta">Assistant</div><div class="msg-body">${html}</div>`;
    els.log.append(item);
    scrollToEnd();
    return item.querySelector('.msg-body');
  }

  async function ask(question) {
    const text = question.trim();
    if (!text || controller) return;
    if (!isOpen()) setOpen(true);

    history.push({ role: 'user', content: text });
    while (history.length > MAX_HISTORY) history.splice(0, 2);
    addMessage('user', escapeHTML(text).replace(/\n/g, '<br>'));
    const body = addMessage('assistant', '<span class="typing" aria-label="Thinking"><i></i><i></i><i></i></span>');
    body.parentElement.setAttribute('aria-busy', 'true');

    els.input.value = '';
    autosize();
    controller = new AbortController();
    setBusy(true);

    let answer = '';
    let frame = 0;
    const paint = () => {
      frame = 0;
      body.innerHTML = renderMarkdown(answer) + '<span class="cursor" aria-hidden="true"></span>';
      const nearBottom = els.log.scrollHeight - els.log.scrollTop - els.log.clientHeight < 120;
      if (nearBottom) scrollToEnd();
    };

    let failure = null;
    try {
      const response = await fetch('/api/assistant/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: history, context: getContext() }),
        signal: controller.signal,
      });
      if (!response.ok || !response.body) {
        const detail = await response.json().catch(() => ({}));
        throw Object.assign(new Error(detail.error || `Request failed (${response.status})`), { code: 'http' });
      }
      for await (const event of readEvents(response)) {
        if (event.type === 'text') {
          answer += event.text;
          if (!frame) frame = requestAnimationFrame(paint);
        } else if (event.type === 'error' || event.type === 'refusal') {
          failure = { code: event.code || event.type, message: event.message };
        }
      }
    } catch (err) {
      if (err.name !== 'AbortError') failure = { code: err.code || 'network', message: err.message || 'Could not reach the server.' };
      else if (!answer) failure = { code: 'stopped', message: 'Stopped.' };
    }

    if (frame) cancelAnimationFrame(frame);
    body.parentElement.removeAttribute('aria-busy');
    const stopped = controller?.signal.aborted;
    controller = null;
    setBusy(false);

    if (answer.trim()) {
      body.innerHTML = renderMarkdown(answer) + (stopped ? '<p class="msg-note">Stopped.</p>' : '');
      if (failure) body.insertAdjacentHTML('beforeend', `<p class="msg-error">${escapeHTML(failure.message)}</p>`);
      history.push({ role: 'assistant', content: answer.trim() });
    } else {
      history.pop();
      const hint = failure?.code === 'auth' || status.available === false
        ? ' Add Anthropic API credentials on the server (see the setup steps when you clear the chat).'
        : '';
      body.innerHTML = `<p class="msg-error">${escapeHTML(failure?.message || 'No answer came back.')}${escapeHTML(hint)}</p>
        <button type="button" class="btn btn-quiet btn-sm retry" data-prompt="${escapeHTML(text)}">Try again</button>`;
    }
    scrollToEnd();
  }

  function autosize() {
    els.input.style.height = 'auto';
    els.input.style.height = `${Math.min(els.input.scrollHeight, 160)}px`;
  }

  els.toggle.addEventListener('click', () => setOpen(!isOpen()));
  els.close.addEventListener('click', () => setOpen(false));
  els.scrim.addEventListener('click', () => setOpen(false));
  els.clear.addEventListener('click', () => {
    history.length = 0;
    renderIntro();
    els.input.focus();
  });

  els.log.addEventListener('click', (event) => {
    const button = event.target.closest('[data-prompt]');
    if (!button) return;
    if (button.classList.contains('retry')) button.closest('.msg')?.previousElementSibling?.remove();
    if (button.classList.contains('retry')) button.closest('.msg')?.remove();
    ask(button.dataset.prompt);
  });

  els.form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (controller) controller.abort();
    else ask(els.input.value);
  });
  els.input.addEventListener('input', autosize);
  els.input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      els.form.requestSubmit();
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && isOpen()) setOpen(false);
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
    if (event.key === '/' && !typing && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      setOpen(true);
    }
  });

  renderIntro();
  setOpen(false);
  fetch('/api/assistant/status')
    .then((r) => r.json())
    .then((data) => {
      status = data;
      els.panel.dataset.available = String(Boolean(data.available));
      if (!history.length) renderIntro();
    })
    .catch(() => {});

  return { open: () => setOpen(true), ask };
}
