export function googleSignIn({ el, link, button, prepare, show, action, home, error }, data) {
  const heading = el(
    'p',
    'Open Google on this device or scan the code with your phone. Sign in, then paste the code Google gives you.'
  );
  const qr = el('img', null, 'agent-qr');
  qr.alt = 'QR code for the Google sign-in link';
  if (data.qr) qr.src = data.qr;
  else {
    qr.hidden = true;
    heading.textContent = 'Sign in with Google, then paste the one-time code here.';
  }
  const form = el('form', null, 'agent-login');
  const open = link('Open Google sign-in', data.url, 'btn sub');
  const input = el('input');
  Object.assign(input, {
    id: 'agent-code',
    type: 'password',
    autocomplete: 'one-time-code',
    maxLength: 4096,
    required: true,
    placeholder: 'Paste code or callback link',
  });
  const label = el('label', 'One-time code');
  label.htmlFor = input.id;
  const submit = el('button', 'Finish sign-in');
  submit.type = 'submit';
  const expiry = el('p', null, 'micro');
  const restart = button('Get a new link', () => void prepare({ installed: true }), 'quiet compact-btn');
  const row = el('div', null, 'agent-actions');
  row.append(submit, restart);
  form.append(label, input, row, expiry);
  const current = show(heading, qr, open, form);
  const expires = Date.now() + Math.min(300000, Math.max(0, data.lifetime));
  const tick = () => {
    const seconds = Math.max(0, Math.ceil((expires - Date.now()) / 1000));
    expiry.textContent = seconds
      ? 'Link expires in ' + Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
      : 'This link expired. Get a new link to sign in.';
    if (!seconds) {
      input.value = '';
      input.disabled = submit.disabled = true;
      qr.remove();
      open.remove();
      clearInterval(timer);
    }
  };
  const timer = setInterval(tick, 1000);
  tick();
  form.onsubmit = async (event) => {
    event.preventDefault();
    const code = input.value.trim();
    input.value = '';
    input.disabled = submit.disabled = restart.disabled = true;
    submit.textContent = 'Checking…';
    try {
      await action('verify', { id: data.id, code });
      if (current()) await home();
    } catch (e) {
      if (!current()) return;
      error.textContent = e.message;
      input.disabled = submit.disabled = restart.disabled = false;
      submit.textContent = 'Finish sign-in';
      tick();
    }
  };
  return () => {
    clearInterval(timer);
    input.value = '';
  };
}
export async function usage({ el, button, action }, node) {
  const refresh = button('Refresh', () => void update(), 'quiet compact-btn');
  const header = el('div', null, 'card-row');
  header.append(el('strong', 'Antigravity allowance'), refresh);
  const content = el('div', 'Checking remaining usage…', 'micro');
  node.replaceChildren(header, content);
  const lock = (disabled) => {
    refresh.disabled = disabled;
    for (const item of node.parentElement?.querySelectorAll('button') ?? []) item.disabled = disabled;
  };
  async function update() {
    lock(true);
    try {
      const { windows } = await action('usage');
      content.replaceChildren();
      if (!windows.length) content.textContent = 'Google hasn’t reported a remaining allowance.';
      for (const window of windows) {
        const row = el('div', null, 'agent-window');
        row.append(
          el('span', [window.name, window.period].filter(Boolean).join(' · ')),
          el('strong', window.percent + '% left')
        );
        if (window.reset) row.append(el('small', 'Resets ' + new Date(window.reset).toLocaleString()));
        content.append(row);
      }
    } catch {
      content.textContent = 'Remaining usage is temporarily unavailable.';
    } finally {
      lock(false);
    }
  }
  await update();
}

export function chat({ el, button, launch, action, show, dialog, error, pause }, { models, model }) {
  const header = el('div', null, 'agent-chat-tools');
  const selector = el('select');
  selector.setAttribute('aria-label', 'Gemini model');
  for (const option of models)
    selector.append(new Option(option.name, option.id, false, option.id === model));
  const reset = button('New chat', () => void launch(), 'sub compact-btn');
  header.append(selector, reset);
  const log = el('div', null, 'agent-log');
  log.tabIndex = 0;
  log.setAttribute('role', 'log');
  log.setAttribute('aria-label', 'Gemini conversation');
  const welcome = el('p', 'Ask Gemini a question to start a chat.', 'micro');
  log.append(welcome);
  const compose = el('form', null, 'agent-composer');
  const message = el('textarea');
  message.setAttribute('aria-label', 'Message Gemini');
  Object.assign(message, { rows: 2, maxLength: 16000, required: true, placeholder: 'Message Gemini' });
  const send = el('button', 'Send');
  send.type = 'submit';
  const stop = button(
    'Stop',
    async () => {
      stop.disabled = true;
      try {
        await action('stop');
      } catch (e) {
        if (current()) error.textContent = e.message;
      }
    },
    'sub'
  );
  stop.hidden = true;
  compose.append(message, send, stop);
  const current = show(
    header,
    log,
    compose,
    el('p', 'Uses your Antigravity plan. Tools and extra AI credits are off.', 'micro')
  );
  dialog.className = 'agent-chat';
  message.focus();
  message.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !matchMedia('(pointer: coarse)').matches) {
      e.preventDefault();
      if (!send.disabled) compose.requestSubmit();
    }
  };
  compose.onsubmit = async (e) => {
    e.preventDefault();
    const text = message.value.trim();
    if (!text || send.disabled) return;
    welcome.remove();
    error.textContent = '';
    const question = el('p', text, 'agent-question');
    const answer = el('p', 'Thinking…', 'agent-answer');
    log.append(question, answer);
    log.scrollTop = log.scrollHeight;
    selector.disabled = reset.disabled = send.hidden = send.disabled = true;
    stop.hidden = stop.disabled = false;
    message.value = '';
    let accepted = false;
    try {
      await action('prompt', { model: selector.value, text });
      accepted = true;
      let output = '';
      while (current()) {
        const result = await action('read', { offset: output.length });
        if (!current()) return;
        const scroll = log.scrollHeight - log.scrollTop - log.clientHeight < 65;
        output += result.text;
        if (output) answer.textContent = output;
        if (scroll) log.scrollTop = log.scrollHeight;
        if (!result.working && !result.more) {
          if (result.error) error.textContent = result.error;
          if (!output)
            answer.textContent = result.stopped
              ? 'Stopped'
              : result.denied
                ? 'This request needs a tool that is disabled.'
                : 'No reply.';
          if (result.ended) send.dataset.ended = 'true';
          break;
        }
        if (!result.more) await pause(350);
      }
    } catch (e) {
      if (!current()) return;
      if (!accepted) {
        if (!message.value) message.value = text;
        question.remove();
        answer.remove();
      } else if (answer.textContent === 'Thinking…') answer.textContent = 'Connection interrupted.';
      error.textContent = e.message;
    } finally {
      if (current()) {
        selector.disabled = reset.disabled = send.hidden = false;
        send.disabled = !!send.dataset.ended;
        stop.hidden = true;
        if (!matchMedia('(pointer: coarse)').matches) message.focus();
      }
    }
  };
}
