import { openTerminal } from './terminal-client.js';
import { googleSignIn, usage, chat } from './gemini.js';

const get = (id) => document.getElementById(id);
function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
function link(text, url, cls) {
  const a = el('a', text, cls);
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  return a;
}
function button(text, fn, cls) {
  const b = el('button', text, cls);
  b.type = 'button';
  b.onclick = fn;
  return b;
}
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function openAgent({ provider, logo, api, signal, remoteBase }) {
  const google = provider === 'gemini';
  const name = google ? 'Gemini' : 'Claude Code';
  const dialog = get('agent-dialog'),
    body = get('agent-body'),
    error = get('agent-error');
  const secure = window.isSecureContext && crypto.randomUUID;
  const view = secure && crypto.randomUUID();
  const path = 'agents/' + provider + '/';
  let closed = false,
    clean,
    stage = 0;
  get('agent-title').replaceChildren(logo, document.createTextNode(name));
  const close = () => {
    if (closed) return;
    closed = true;
    ++stage;
    clean?.();
    window.removeEventListener('pagehide', close);
    signal.removeEventListener('abort', close);
    dialog.removeEventListener('close', close);
    dialog.close();
    body.replaceChildren();
    dialog.className = '';
    error.textContent = '';
    if (view)
      void fetch('/admin/' + path + 'close', {
        method: 'POST',
        credentials: 'same-origin',
        keepalive: true,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ view }),
      }).catch(() => {});
  };
  get('agent-close').onclick = close;
  signal.addEventListener('abort', close, { once: true });
  window.addEventListener('pagehide', close, { once: true });
  dialog.addEventListener('close', close, { once: true });
  dialog.showModal();

  function show(...children) {
    clean?.();
    clean = null;
    dialog.className = '';
    error.textContent = '';
    body.replaceChildren(...children);
    dialog.scrollTop = 0;
    const current = ++stage;
    return () => stage === current;
  }
  function action(key, data = {}) {
    if (closed) throw Error('Window closed.');
    return api(path + key, 'POST', { view, ...data });
  }
  function pending(message) {
    const node = el('p', message, 'agent-wait');
    node.setAttribute('role', 'status');
    return show(node);
  }
  function report(e) {
    if (closed) return;
    show(button('Back to ' + name, () => void home(), 'sub'));
    error.textContent = e.message;
  }
  function why() {
    const details = el('details', null, 'agent-why');
    details.append(el('summary', 'Can I use this with Chatbox?'));
    const reason = el(
      'p',
      google
        ? 'Google lets you use its Antigravity agent here. Its sign-in can’t be turned into an app key. '
        : 'Anthropic requires Claude account sign-in to stay inside Claude Code. It can’t supply an app key. '
    );
    reason.append(
      link(
        google ? 'Google’s terms' : 'Anthropic’s rules',
        google ? 'https://antigravity.google/terms/' : 'https://code.claude.com/docs/en/legal-and-compliance'
      )
    );
    details.append(reason);
    return details;
  }
  const ui = { el, button, link, show, error, dialog, action, pause, prepare, home, launch };
  async function home(replace = false) {
    const current = pending('Checking ' + name + '…');
    try {
      const info = await action(replace ? 'replace' : 'status');
      if (!current()) return;
      if (info.unavailable) {
        show(
          el(
            'p',
            'This server needs the ' +
              name +
              ' service. Update and rebuild the Docker Compose installation once.'
          ),
          link(
            'See installation steps',
            'https://github.com/JNathan34/PromptPort/blob/main/docs/install.md#signed-in-agents'
          ),
          why()
        );
        return;
      }
      if (info.busy) {
        show(
          el('p', name + ' is open in another window. Continuing here closes that session.'),
          button('Continue here', () => void home(true))
        );
        return;
      }
      const introduction = el(
        'p',
        google
          ? 'Sign in with Google to chat using your Antigravity allowance. Availability depends on your Google account.'
          : 'Choose your Claude subscription in the official Claude Code screen. Check your account’s extra usage settings if you want to stay within your plan.'
      );
      const options = el('div', null, 'agent-actions');
      if (info.signedIn) {
        const connection = el('div', null, 'agent-account');
        connection.append(
          el('strong', google ? 'Google connected' : 'Signed in to Claude Code'),
          button('Sign out', () => void disconnect(), 'quiet compact-btn')
        );
        options.append(button(google ? 'Chat with Gemini' : 'Open Claude Code', () => void launch()));
        if (google) {
          const quota = el('div', null, 'agent-usage');
          show(connection, quota, options, why());
          await usage(ui, quota);
        } else {
          show(connection, el('p', 'Use /usage in Claude Code to check your limits.'), options, why());
        }
        return;
      }
      show(introduction);
      const launchButton = button(
        google ? 'Connect with Google' : 'Open Claude Code',
        () => void prepare(info)
      );
      if (!info.installed && !info.installing) {
        const note = el(
          'p',
          google
            ? 'First use downloads Google’s Antigravity CLI to this server.'
            : 'First use downloads Claude Code directly from Anthropic to this server.',
          'micro'
        );
        body.append(note);
        if (!google) {
          const consent = el('label', null, 'agent-consent');
          const checkbox = el('input');
          checkbox.type = 'checkbox';
          const terms = el('span', 'I meet ');
          terms.append(
            link('Anthropic’s hosting requirements', 'https://code.claude.com/docs/en/legal-and-compliance'),
            ' and have agreed to the applicable terms.'
          );
          launchButton.disabled = true;
          checkbox.onchange = () => {
            launchButton.disabled = !checkbox.checked;
          };
          consent.append(checkbox, terms);
          body.append(consent);
        }
      }
      options.append(launchButton);
      body.append(options, why());
    } catch (e) {
      if (current()) report(e);
    }
  }
  async function disconnect() {
    if (!confirm('Sign out of ' + name + ' on this server?')) return;
    const current = pending('Signing out…');
    try {
      const result = await action('logout');
      if (result.signedIn) throw Error('Sign-out did not finish. Please retry.');
      if (current()) await home();
    } catch (e) {
      if (current()) report(e);
    }
  }
  async function prepare(info) {
    const current = pending(
      info.installed ? 'Opening ' + name + '…' : 'Downloading and verifying ' + name + '…'
    );
    try {
      if (!info.installed) {
        let state = await action('prepare', { confirmed: true });
        while (current() && state.installing) {
          await pause(900);
          if (!current()) return;
          state = await action('progress');
        }
        if (!state.installed)
          throw Error(
            'The download could not be verified. Check the server’s connection and free space, then retry.'
          );
      }
      if (!current()) return;
      if (google) {
        const data = await action('login');
        if (current()) clean = googleSignIn(ui, data);
      } else await launch();
    } catch (e) {
      if (current()) report(e);
    }
  }
  async function launch() {
    const current = pending('Opening ' + name + '…');
    try {
      if (google) {
        const info = await action('start');
        if (current()) chat(ui, info);
      } else {
        const host = el('div', null, 'agent-terminal');
        const text = el(
          'p',
          'Follow the prompts in Claude Code. Use /usage for your limits and /logout to sign out.',
          'micro'
        );
        const active = show(text, host);
        dialog.className = 'agent-wide';
        clean = openTerminal(
          host,
          action,
          (e) => {
            if (active()) report(e);
          },
          () => {
            if (active()) void home();
          }
        );
      }
    } catch (e) {
      if (current()) report(e);
    }
  }
  if (!secure) {
    show(el('p', 'Open your HTTPS dashboard or use localhost to sign in securely.'));
    if (remoteBase && new URL(remoteBase).protocol === 'https:')
      body.append(link('Open secure dashboard', new URL(remoteBase).origin, 'btn'));
    body.append(why());
  } else void home();
}
