import { icons } from './icons.js';
import { activityPanel } from './activity.js';
import { exampleRequest } from './examples.js';
import { updatePanel } from './updates.js';
import { providerPanel } from './providers.js';

icons(document.querySelector('#rail'));
const root = document.querySelector('#app');
let timer, refreshTimer, lifetime;
let selectedProfile = 'main';
try {
  selectedProfile = sessionStorage.getItem('promptport.profile') || 'main';
} catch {}
function rememberProfile(id) {
  selectedProfile = id;
  try {
    sessionStorage.setItem('promptport.profile', id);
  } catch {}
}
const tabs = ['overview', 'access', 'integration', 'security'];
function setPage() {
  const hash = location.hash.slice(1);
  const page = tabs.includes(hash) ? hash : 'overview';
  document.body.dataset.page = page;
  const title = document.querySelector('#' + page + ' h1');
  document.title =
    (title?.textContent || document.querySelector('.auth h1')?.textContent || 'Dashboard') + ' · PromptPort';
  if (title) {
    window.scrollTo(0, 0);
    title.tabIndex = -1;
    title.focus({ preventScroll: true });
  }
  for (const a of document.querySelectorAll('.rail nav a')) {
    if (a.getAttribute('href') === '#' + page) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
}
window.addEventListener('hashchange', setPage);
setPage();
const get = (id) => document.getElementById(id);
const toggle = get('toggle-rail');
function sidebar(compact) {
  document.body.classList.toggle('compact-rail', compact);
  toggle.setAttribute('aria-expanded', String(!compact));
  toggle.title = compact ? 'Expand sidebar' : 'Collapse sidebar';
  toggle.setAttribute('aria-label', toggle.title);
}
try {
  sidebar(localStorage.getItem('promptport.sidebar') === 'compact');
} catch {}
toggle.onclick = () => {
  const compact = !document.body.classList.contains('compact-rail');
  sidebar(compact);
  try {
    localStorage.setItem('promptport.sidebar', compact ? 'compact' : 'full');
  } catch {}
};
const switchTheme = get('quick-theme');
function themeAction() {
  const dark = document.documentElement.dataset.colour === 'dark';
  switchTheme.title = dark ? 'Light mode' : 'Dark mode';
  switchTheme.setAttribute('aria-label', switchTheme.title);
  switchTheme.querySelector('span').textContent = switchTheme.title;
}
new MutationObserver(themeAction).observe(document.documentElement, {
  attributes: true,
  attributeFilter: ['data-colour'],
});
themeAction();
switchTheme.onclick = () => {
  const theme = document.documentElement.dataset.colour === 'dark' ? 'light' : 'dark';
  window.promptportTheme.set(theme);
  get('theme-picker').value = theme;
};
for (const link of document.querySelectorAll('#navigation a, #logout')) {
  link.title = link.getAttribute('aria-label') || 'Settings';
}
function el(tag, t) {
  const n = document.createElement(tag);
  if (t) n.textContent = t;
  return n;
}
async function api(path, method = 'GET', data) {
  const headers = { 'X-PromptPort-Profile': selectedProfile };
  if (data) headers['Content-Type'] = 'application/json';
  const r = await fetch('/admin/' + path, {
    signal: lifetime?.signal,
    method,
    credentials: 'same-origin',
    headers,
    body: data ? JSON.stringify(data) : undefined,
  });
  if (r.status === 401 && document.body.classList.contains('has-nav')) {
    location.reload();
    throw Error('Session expired. Sign in again.');
  }
  const x = await r.json().catch(() => null);
  if (!r.ok || !x)
    throw Error(x?.error?.message || 'Could not reach PromptPort. Check the server and retry.');
  return x;
}
const output = (id, value) => {
  const target = get(id);
  if (target) target.textContent = value;
};
function act(id, f) {
  get(id).addEventListener('click', async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    output('notice', '');
    try {
      await f();
    } catch (e) {
      output('notice', e.message);
    } finally {
      b.disabled = false;
    }
  });
}
function submit(id, f) {
  get(id).addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget,
      b = form.querySelector('button:not([type="button"])');
    b.disabled = true;
    output('notice', '');
    try {
      await f(Object.fromEntries(new FormData(form)));
    } catch (e) {
      output('notice', e.message);
    } finally {
      b.disabled = false;
    }
  });
}
// Try standard clipboard access, then the selection-based copy command for
// browsers that omit it on HTTP LAN pages. Never report success if blocked.
async function copyText(value) {
  if (!document.hasFocus()) return false;
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {}
  }
  const field = el('textarea');
  field.value = value;
  field.readOnly = true;
  field.className = 'copy-buffer';
  const previous = document.activeElement;
  (document.querySelector('dialog[open]') || document.body).append(field);
  try {
    field.focus({ preventScroll: true });
    field.select();
    field.setSelectionRange(0, value.length);
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    field.remove();
    if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
  }
}
function startAutomaticCodeCopy(request) {
  if (!navigator.clipboard?.write || typeof ClipboardItem !== 'function') return Promise.resolve(false);
  const blob = request.then(({ code }) => new Blob([code], { type: 'text/plain' }));
  blob.catch(() => {});
  // Start the write in the original button activation; the text arrives later.
  try {
    return navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })]).then(
      () => true,
      () => false
    );
  } catch {
    return Promise.resolve(false);
  }
}
function qrcode(parent, data) {
  const im = el('img');
  im.className = 'qr';
  im.alt = 'Sign-in QR code';
  im.src = data;
  parent.append(im);
}
async function draw() {
  clearTimeout(timer);
  clearTimeout(refreshTimer);
  lifetime?.abort();
  lifetime = new AbortController();
  const signal = lifetime.signal;
  const state = await api('state');
  const rail = get('rail');
  rail.hidden = !state.logged;
  document.body.classList.toggle('has-nav', state.logged);
  if (!state.logged) {
    rememberProfile('main');
    const setup = !state.configured;
    const brand = '<div class="brand"><span class="mark"></span><strong>PromptPort</strong></div>';
    if (setup && !state.localSetup) {
      root.innerHTML =
        '<section class="auth">' +
        brand +
        '<h1>Set up locally</h1><p>Open PromptPort at your server’s local IP and port to create your admin account. Then you can sign in here.</p></section>';
      return;
    }
    root.innerHTML = `<section class="auth">
      ${brand}
      <h1>${setup ? 'Create your admin account' : 'Sign in to PromptPort'}</h1>
      <p>${setup ? 'Use this account to manage your server.' : 'Use your server administrator account.'}</p>
      <form id="account">
        <label for="name">Username</label>
        <input id="name" name="name" required maxlength="32" autocomplete="username" autocapitalize="none" spellcheck="false">
        <label for="password">Password</label>
        <div class="password-wrap">
          <input id="password" name="password" type="password" maxlength="128" required
            autocomplete="${setup ? 'new-password' : 'current-password'}" ${setup ? 'minlength="8"' : ''}>
          <button type="button" id="reveal-password" class="quiet icon-btn" aria-label="Show password" aria-controls="password">
            <i data-icon="eye"></i><i data-icon="concealed"></i>
          </button>
        </div>
        ${setup ? '<p>Use at least 8 characters.</p>' : '<label for="code">Authenticator code <span class="optional">If enabled</span></label><input id="code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6">'}
        <button type="submit">${setup ? 'Create account' : 'Sign in'}</button>
      </form>
      <p id="notice" class="error" role="status"></p>
    </section>`;
    icons(root);
    const reveal = get('reveal-password');
    reveal.onclick = () => {
      const field = get('password');
      const visible = field.type === 'password';
      field.type = visible ? 'text' : 'password';
      reveal.setAttribute('aria-label', visible ? 'Hide password' : 'Show password');
    };
    setPage();
    submit('account', async (values) => {
      await api(setup ? 'setup' : 'login', 'POST', values);
      await draw();
    });
    return;
  }
  root.replaceChildren(get('dashboard').content.cloneNode(true));
  icons(root);
  output('installation', state.localSetup ? 'Local gateway' : 'Remote gateway');
  output('version', 'Version ' + state.version);
  updatePanel(api, signal, state.version);
  const showActivity = activityPanel(root);
  const current = state.profiles.find((p) => p.id === selectedProfile) || state.profiles[0];
  rememberProfile(current.id);
  const chooser = get('profile-choice');
  get('profile-bar').hidden = state.profiles.length === 1;
  function profileLabel(p) {
    const label = state.providers[p.provider].label;
    const name = p.name === label ? label : p.name + ' · ' + label;
    return state.providers[p.provider].available ? name : name + ' (inactive)';
  }
  for (const p of state.profiles) chooser.add(new Option(profileLabel(p), p.id));
  chooser.value = current.id;
  async function switchProfile(id, overview = false) {
    rememberProfile(id);
    if (overview) history.replaceState(null, '', '#overview');
    await draw();
  }
  chooser.onchange = () => switchProfile(chooser.value).catch((e) => output('notice', e.message));
  const { label, available, automatic } = state.providers[current.provider];
  const updateKeyHint = providerPanel({ state, current, switchProfile, signal });
  const source = available ? 'Codex' : label;
  get('profile-name-input').value = current.name;
  get('remove-profile').hidden = current.id === 'main';
  get('add-profile').hidden = state.profiles.length >= state.maxProfiles;
  output(
    'profile-help',
    state.profiles.length +
      ' of ' +
      state.maxProfiles +
      ' profiles in use. Connect each account from Overview.'
  );
  async function editProfile(fn) {
    const result = get('profile-result');
    result.textContent = '';
    result.classList.remove('error');
    chooser.disabled = true;
    try {
      await fn(result);
    } catch (e) {
      result.classList.add('error');
      result.textContent = e.message;
    } finally {
      chooser.disabled = false;
    }
  }
  submit('rename-profile', (values) =>
    editProfile(async (result) => {
      const updated = await api('profiles', 'PATCH', values);
      current.name = updated.name;
      chooser.selectedOptions[0].textContent = profileLabel(current);
      updateKeyHint();
      get('profile-name-input').value = updated.name;
      result.textContent = 'Profile renamed.';
    })
  );
  submit('add-profile', (values) =>
    editProfile(async () => {
      const added = await api('profiles', 'POST', values);
      await switchProfile(added.id, true);
    })
  );
  act('remove-profile', () =>
    editProfile(async () => {
      if (
        !confirm(
          'Remove “' +
            current.name +
            '” and disconnect ' +
            label +
            '? Its historic usage will no longer be visible.'
        )
      )
        return;
      await api('profiles', 'DELETE');
      await switchProfile('main');
    })
  );
  setPage();
  const baseOnThisPage = state.base || state.localBase || state.remoteBase;
  const alternateBase = state.localSetup ? state.remoteBase : state.localBase;
  output('base', baseOnThisPage);
  output('base-label', state.localSetup ? 'Local base URL' : 'Base URL');
  if (alternateBase && alternateBase !== baseOnThisPage) {
    get('alternate-base').hidden = false;
    output('alternate-label', state.localSetup ? 'Remote base URL' : 'Local base URL');
    output('alternate-url', alternateBase);
  }
  output(
    'remote-state',
    state.remoteBase
      ? 'A remote address is configured for this installation. Use the URL that your client can reach.'
      : 'A remote address hasn’t been set up here. The local URL is ready to use on your home network.'
  );
  output(
    'mfaState',
    state.totp
      ? 'Authenticator enabled.'
      : 'Add a six-digit code from your authenticator app when you sign in.'
  );
  get('mfa').hidden = state.totp;
  const picker = get('model-picker'),
    effort = get('effort-picker'),
    theme = get('theme-picker');
  if (available) {
    picker.options[0].value = automatic;
    output('model-id', automatic);
  }
  theme.value = window.promptportTheme.get();
  theme.onchange = () => window.promptportTheme.set(theme.value);
  let catalog = { models: [], defaultModel: automatic, defaultEffort: null },
    loadedModels = false,
    modelLoad = 0;
  const effortName = (id) =>
    id === 'xhigh' ? 'Extra high' : id.replace(/[-_]/g, ' ').replace(/^./, (c) => c.toUpperCase());
  function selectedRow() {
    const id = picker.value;
    return catalog.models.find((x) => (id === automatic ? x.isDefault : x.id === id));
  }
  function showEfforts(preferred = '') {
    const model = selectedRow(),
      levels = model?.efforts || [];
    const fallback = el(
      'option',
      model?.defaultEffort ? 'Model default (' + effortName(model.defaultEffort) + ')' : 'Model default'
    );
    fallback.value = '';
    effort.replaceChildren(
      fallback,
      ...levels.map((x) => {
        const o = el('option', effortName(x.id));
        o.value = x.id;
        return o;
      })
    );
    effort.disabled = !levels.length;
    effort.value = levels.some((x) => x.id === preferred) ? preferred : '';
  }
  function example() {
    return exampleRequest({
      api: get('example-api').value,
      lang: get('example-lang').value,
      base: baseOnThisPage,
      model: picker.value,
      effort: effort.value,
    });
  }
  function updateExample() {
    const lang = get('example-lang').value;
    output('example-json', example());
    output('copyExample', 'Copy ' + lang);
    output(
      'example-help',
      lang === 'JSON'
        ? 'POST /v1/' + get('example-api').value + ' with your app key as a bearer token.'
        : 'Set PROMPTPORT_KEY in your environment. ' +
            (lang === 'cURL' ? 'Run this in a POSIX shell.' : 'Use the OpenAI SDK on your server.')
    );
  }
  get('example-api').onchange = get('example-lang').onchange = updateExample;
  function showSelectedModel() {
    output('model-id', picker.value);
    output('model-result', '');
    get('copyModel').textContent = 'Copy model ID';
    get('copy-setup').textContent = 'Copy connection details';
    get('saveModel').hidden =
      !loadedModels ||
      !catalog.connected ||
      (picker.value === catalog.defaultModel && effort.value === (catalog.defaultEffort || ''));
    const levels = selectedRow()?.efforts || [];
    const level = levels.find((x) => x.id === effort.value);
    output(
      'effort-help',
      level?.description ||
        (!levels.length
          ? 'No selectable thinking levels reported for this model.'
          : 'Higher effort can take longer and use more of your allowance.')
    );
    updateExample();
    get('testModel').hidden = !catalog.connected || catalog.unavailable;
    const selected = catalog.models.find((x) => x.id === catalog.defaultModel);
    const label =
      selected?.name ||
      (catalog.defaultModel === automatic ? 'Codex automatic' : catalog.defaultModel + ' (not listed)');
    if (loadedModels)
      output(
        'settings-model',
        catalog.unavailable
          ? 'Models unavailable'
          : !catalog.connected
            ? 'Connect in Overview'
            : label + (catalog.defaultEffort ? ' · ' + effortName(catalog.defaultEffort) : '')
      );
    output(
      'model-default',
      !loadedModels
        ? ''
        : 'Saved default: ' +
            label +
            ' · ' +
            (catalog.defaultEffort ? effortName(catalog.defaultEffort) : 'Model default') +
            '. Applies to apps using promptport-codex unless they send an override.'
    );
  }
  async function models(refresh = false) {
    if (!available) return;
    const request = ++modelLoad;
    output('model-list-state', 'Checking the Codex model list…');
    try {
      const next = await api('provider/models' + (refresh ? '?refresh=1' : ''));
      if (request !== modelLoad) return;
      const previouslySelected = loadedModels ? picker.value : next.defaultModel;
      const previousEffort = loadedModels ? effort.value : next.defaultEffort;
      loadedModels = true;
      catalog = next;
      const fallback = el('option', 'Automatic (Codex picks)');
      fallback.value = automatic;
      picker.replaceChildren(
        fallback,
        ...next.models.map((m) => {
          const o = el(
            'option',
            m.name + (m.isDefault ? ' (Codex default)' : '') + (m.images ? ' · images' : '')
          );
          o.value = m.id;
          return o;
        })
      );
      picker.value = [...picker.options].some((x) => x.value === previouslySelected)
        ? previouslySelected
        : automatic;
      output(
        'model-list-state',
        next.unavailable
          ? 'Couldn’t load models. Try refreshing the list.'
          : !next.connected
            ? 'Connect ChatGPT in Overview to see more models.'
            : !next.models.length
              ? 'Codex didn’t return additional text models.'
              : 'Pick a model here or in your connected app. Use Test model to check access for your account.'
      );
      showEfforts(previousEffort);
      showSelectedModel();
    } catch (e) {
      if (request === modelLoad && !signal.aborted) {
        output('model-list-state', 'Couldn’t load models. Try refreshing the list.');
        output('settings-model', 'Models unavailable');
      }
    }
  }
  picker.addEventListener('change', () => {
    showEfforts(picker.value === catalog.defaultModel ? catalog.defaultEffort : '');
    showSelectedModel();
  });
  effort.addEventListener('change', showSelectedModel);
  let connected = false,
    activeKeys;
  function onboarding() {
    get('next-step').hidden = !connected || activeKeys !== 0;
    const overview = get('overview');
    const first = !connected || !activeKeys;
    const cards = get('connection-cards');
    if (first !== (cards.previousElementSibling === overview.querySelector('header'))) {
      if (first) get('totals').before(cards, get('next-step'));
      else overview.append(cards, get('next-step'));
    }
  }
  function profile(model, level) {
    const label = model === automatic ? 'Automatic' : model;
    output('profile-name', label + (level ? ' · ' + effortName(level) : ''));
  }
  const status = async () => {
    const p = await api('provider');
    if (!available) {
      get('disconnect').hidden = !p.savedKey;
      return false;
    }
    connected = p.connected;
    const plan = p.plan ? String(p.plan).replace(/^./, (c) => c.toUpperCase()) : '';
    get('status').dataset.connected = String(connected && !p.issue);
    output(
      'status',
      p.issue ? 'Check connection' : connected ? 'Connected' : p.unavailable ? 'Unavailable' : 'Not connected'
    );
    for (const id of ['disconnect', 'test', 'test-help', 'profile']) get(id).hidden = !connected;
    get('connect').hidden = connected || p.unavailable;
    output(
      'provider-help',
      connected
        ? (plan ? plan + ' plan · ' : '') + 'Default model'
        : p.unavailable
          ? source + ' is unavailable. Check the server and refresh.'
          : 'Connect ChatGPT to use your Codex allowance here.'
    );
    onboarding();
    return connected;
  };
  function queueStatus(q) {
    output('queue', q.active || q.waiting ? q.active + ' running · ' + q.waiting + ' queued' : 'Queue idle');
    output(
      'limits',
      q.concurrency +
        ' running at once, ' +
        q.capacity +
        ' waiting. Requests can wait up to ' +
        q.waitMs / 1000 +
        ' seconds.'
    );
  }
  async function stats() {
    const x = await api('overview');
    activeKeys = x.activeKeys;
    for (const name of ['activeKeys', 'callsToday', 'lifetimeCalls']) output(name, number(x[name]));
    output('tokensToday', showTokens(x.tokensToday));
    queueStatus(x.queue);
    showActivity(x.activity);
    if (available) profile(x.defaultModel, x.defaultEffort);
    onboarding();
  }
  const formatNumber = new Intl.NumberFormat();
  const number = (n) => formatNumber.format(n || 0);
  const inputTokens = (t) => (t?.reportedInput || 0) + (t?.estimatedInput || 0);
  const outputTokens = (t) => (t?.reportedOutput || 0) + (t?.estimatedOutput || 0);
  const showTokens = (t) =>
    t && (t.reportedTurns || t.estimatedTurns)
      ? (t.estimatedTurns ? '~' : '') + number(inputTokens(t) + outputTokens(t))
      : '–';
  const fmtDate = (value) =>
    new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
  function windowName(w) {
    const n = w.durationMins;
    if (!n) return w.kind === 'primary' ? 'Primary window' : 'Secondary window';
    if (n % 10080 === 0) return n === 10080 ? 'Weekly window' : n / 10080 + '-week window';
    if (n % 1440 === 0) return n / 1440 + '-day window';
    if (n % 60 === 0) return n / 60 + '-hour window';
    return n + '-minute window';
  }
  async function usage() {
    const box = get('usage-body');
    if (!available) return;
    box.replaceChildren(el('p', 'Checking usage…'));
    const info = await api('provider/usage');
    box.replaceChildren();
    if (info.unavailable) {
      box.append(el('p', 'OpenAI usage is temporarily unavailable. Try refreshing in a minute.'));
      return;
    }
    if (!info.connected) {
      box.append(el('p', 'Connect ChatGPT to see your Codex allowance.'));
      return;
    }
    if (!info.available) {
      box.append(el('p', 'OpenAI didn’t return allowance figures for this connection.'));
      return;
    }
    for (const w of info.windows) {
      const block = el('div'),
        title = el('strong', windowName(w)),
        amount = el('span', w.remaining + '% left'),
        head = el('div');
      block.className = 'usage-window';
      head.className = 'row';
      head.append(title, amount);
      const bar = el('progress');
      bar.max = 100;
      bar.value = w.remaining;
      bar.setAttribute('aria-label', windowName(w) + ' remaining');
      block.append(head, bar);
      if (w.resetsAt) block.append(el('small', 'Resets ' + fmtDate(w.resetsAt * 1000)));
      box.append(block);
    }
    const stamp = el(
      'p',
      'Updated ' +
        new Intl.DateTimeFormat(undefined, { timeStyle: 'short' }).format(info.checkedAt) +
        ' · Reported by OpenAI'
    );
    stamp.className = 'micro';
    box.append(stamp);
  }
  let usageKey = null,
    usageExport = null;
  const usageDialog = get('key-usage-dialog'),
    usageRange = get('usage-range'),
    usageBody = get('key-usage-body'),
    exportButton = get('export-usage');
  get('close-usage').onclick = () => usageDialog.close();
  usageDialog.addEventListener('close', () => {
    usageKey = null;
    usageExport = null;
    usageBody.replaceChildren();
  });
  async function loadKeyUsage(key) {
    const days = usageRange.value;
    usageBody.replaceChildren(el('p', 'Loading token usage…'));
    exportButton.disabled = true;
    usageExport = null;
    try {
      const data = await api('keys/' + encodeURIComponent(key.id) + '/usage?days=' + days);
      if (usageKey !== key || usageRange.value !== days || !usageDialog.open) return;
      usageBody.replaceChildren();
      if (!data.rows.length) {
        usageBody.append(el('p', 'No token usage in this period. Older requests may predate tracking.'));
        return;
      }
      usageExport = data;
      exportButton.disabled = false;
      const t = data.totals,
        stats = el('dl');
      stats.className = 'usage-stats';
      for (const [label, value] of [
        ['Input', number(inputTokens(t))],
        ['Output', number(outputTokens(t))],
        ['Total', showTokens(t)],
      ]) {
        const part = el('div');
        part.append(el('dt', label), el('dd', value));
        stats.append(part);
      }
      usageBody.append(
        stats,
        el(
          'p',
          number(t.reportedInput + t.reportedOutput) +
            ' reported by ' +
            source +
            ' · ' +
            number(t.estimatedInput + t.estimatedOutput) +
            ' estimated from text'
        )
      );
      const foot = el(
        'p',
        'Reported input includes cached input; reported output includes reasoning. Estimates don’t include hidden instructions or reasoning. Days use UTC.'
      );
      foot.className = 'micro';
      usageBody.append(foot);
      const daysTable = el('table');
      daysTable.className = 'usage-days';
      daysTable.setAttribute('aria-label', 'Daily token activity (UTC)');
      const th = el('thead'),
        hr = el('tr'),
        tb = el('tbody');
      for (const name of ['UTC day', 'Input', 'Output', 'Total']) {
        const h = el('th', name);
        h.scope = 'col';
        hr.append(h);
      }
      th.append(hr);
      for (const row of data.rows) {
        const tr = el('tr');
        for (const value of [row.day, number(inputTokens(row)), number(outputTokens(row)), showTokens(row)])
          tr.append(el('td', value));
        tb.append(tr);
      }
      daysTable.append(th, tb);
      usageBody.append(daysTable);
    } catch (e) {
      if (usageKey === key && usageRange.value === days) usageBody.replaceChildren(el('p', e.message));
    }
  }
  usageRange.onchange = () => {
    if (usageKey) void loadKeyUsage(usageKey);
  };
  exportButton.onclick = () => {
    if (!usageExport) return;
    const header =
      'date_utc,reported_input,reported_output,estimated_input,estimated_output,cached_input_subset,reasoning_output_subset,reported_turns,estimated_turns';
    const rows = usageExport.rows.map((x) =>
      [
        x.day,
        x.reportedInput,
        x.reportedOutput,
        x.estimatedInput,
        x.estimatedOutput,
        x.cachedInput,
        x.reasoningOutput,
        x.reportedTurns,
        x.estimatedTurns,
      ].join(',')
    );
    const url = URL.createObjectURL(
      new Blob([[header, ...rows].join('\n') + '\n'], { type: 'text/csv;charset=utf-8' })
    );
    const link = el('a');
    link.href = url;
    link.download = 'promptport-token-usage.csv';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const getPermissions = (k) =>
    k.permissions || {
      mode: k.scope === 'models' ? 'read_only' : 'all',
      models: 'read',
      chatCompletions: k.scope === 'models' ? 'none' : 'write',
    };
  const permissionLabels = { all: 'All', restricted: 'Restricted', read_only: 'Read only' };
  function permissionDetail(p) {
    return [
      p.models === 'read' ? 'Models' : null,
      p.chatCompletions === 'write' ? 'Chat' : null,
      p.responses === 'write' ? 'Responses' : null,
    ]
      .filter(Boolean)
      .join(' · ');
  }
  let loadedKeys = [];
  function table() {
    const target = get('keys'),
      filter = get('key-filter').value;
    const query = get('key-search').value.trim().toLowerCase();
    target.replaceChildren();
    const rows = loadedKeys.filter(
      (x) =>
        x.name.toLowerCase().includes(query) &&
        (filter === 'all' || (filter === 'revoked' ? !!x.revoked : !x.revoked))
    );
    const empty = get('keys-empty');
    empty.hidden = rows.length > 0;
    empty.textContent =
      !query && filter === 'active'
        ? available
          ? 'No active keys. Create one to connect an app.'
          : 'No inactive keys.'
        : 'No keys match this filter.';
    const cell = (v, label) => {
      const td = el('td');
      td.dataset.label = label;
      td.append(el('span', v));
      return td;
    };
    for (const k of rows) {
      const tr = el('tr'),
        name = el('th', k.name),
        statusCell = cell(k.revoked ? 'Revoked' : available ? 'Active' : 'Inactive', 'Status');
      name.scope = 'row';
      statusCell.className = k.revoked || !available ? 'key-revoked' : 'key-active';
      const p = getPermissions(k),
        permission = cell(permissionLabels[p.mode] || 'Restricted', 'Permissions');
      if (p.mode === 'restricted') {
        const detail = el('small', permissionDetail(p));
        detail.className = 'permission-detail';
        permission.querySelector('span').append(detail);
      }
      const action = el('td'),
        usageLink = el('button', 'Usage');
      action.className = 'key-actions';
      usageLink.className = 'sub compact-btn';
      usageLink.setAttribute('aria-label', 'View usage for ' + k.name);
      usageLink.onclick = () => {
        usageKey = k;
        usageRange.value = '30';
        output('key-usage-title', k.name + ' · token usage');
        usageDialog.showModal();
        void loadKeyUsage(k);
      };
      action.append(usageLink);
      if (!k.revoked && !available) {
        const revoke = el('button', 'Revoke');
        revoke.className = 'sub compact-btn danger';
        revoke.setAttribute('aria-label', 'Revoke ' + k.name);
        revoke.onclick = () => {
          if (confirm('Revoke “' + k.name + '”? This cannot be undone.'))
            void manageKey(() => api('keys/' + k.id, 'DELETE'));
        };
        action.append(revoke);
      } else if (!k.revoked) {
        const edit = el('button', 'Edit');
        edit.className = 'sub compact-btn';
        edit.setAttribute('aria-label', 'Edit ' + k.name);
        edit.onclick = () => openKey(k);
        action.append(edit);
      }
      tr.append(
        name,
        permission,
        cell(k.lastUsed ? fmtDate(k.lastUsed) : 'Never', 'Last used'),
        cell(number(k.requests), 'Requests'),
        cell(showTokens(k.tokens), 'Tokens'),
        statusCell,
        action
      );
      target.append(tr);
    }
  }
  async function list() {
    loadedKeys = await api('keys');
    table();
  }
  get('key-filter').onchange = get('key-search').oninput = table;
  const dialog = get('key-dialog'),
    form = get('newKey'),
    newSecret = get('newSecret');
  let editing = null;
  const mode = () => form.querySelector('input[name="permissionMode"]:checked').value;
  function updatePermissions() {
    const selected = mode(),
      custom = selected === 'restricted';
    get('restricted-endpoints').hidden = !custom;
    get('perm-models').disabled = !custom;
    get('perm-chat').disabled = get('perm-responses').disabled = !custom;
    output(
      'permission-hint',
      custom
        ? 'Choose the endpoints this key can use. Without Models access, enter the model ID in your client.'
        : selected === 'read_only'
          ? 'List models only. This key can’t send a message.'
          : 'List models and send requests to Chat Completions and Responses.'
    );
  }
  form
    .querySelectorAll('input[name="permissionMode"]')
    .forEach((r) => r.addEventListener('change', updatePermissions));
  function openKey(key = null) {
    editing = key;
    newSecret.replaceChildren();
    output('key-error', '');
    form.reset();
    form.hidden = false;
    get('key-maintenance').hidden = !key;
    if (key) {
      const p = getPermissions(key);
      get('keyname').value = key.name;
      const radio = [...form.querySelectorAll('input[name="permissionMode"]')].find(
        (x) => x.value === p.mode
      );
      if (radio) radio.checked = true;
      get('perm-models').value = p.models;
      get('perm-chat').value = p.chatCompletions;
      get('perm-responses').value = p.responses || 'none';
    }
    updatePermissions();
    output('key-dialog-title', key ? 'Edit API key' : 'Create an API key');
    output('key-save', key ? 'Save changes' : 'Create key');
    dialog.showModal();
    (key ? form.querySelector('input[name="permissionMode"]:checked') : get('keyname')).focus();
  }
  get('open-key').onclick = () => openKey();
  get('close-key').onclick = () => {
    newSecret.replaceChildren();
    dialog.close();
  };

  dialog.addEventListener('close', () => {
    editing = null;
    newSecret.replaceChildren();
    form.reset();
  });
  async function manageKey(action) {
    if (dialog.hasAttribute('aria-busy')) return;
    dialog.setAttribute('aria-busy', 'true');
    const buttons = [get('key-save'), get('close-key'), get('rotate-key'), get('revoke-key')];
    for (const button of buttons) button.disabled = true;
    output('key-error', '');
    try {
      await action();
      await Promise.all([list(), stats()]);
    } catch (e) {
      output(dialog.open ? 'key-error' : 'notice', e.message);
    } finally {
      dialog.removeAttribute('aria-busy');
      for (const button of buttons) button.disabled = false;
    }
  }
  dialog.oncancel = (e) => {
    if (dialog.hasAttribute('aria-busy')) e.preventDefault();
  };
  function reveal(d) {
    form.hidden = true;
    output('key-dialog-title', 'Copy your new key');
    const display = el('code', d.token),
      copy = el('button', 'Copy key');
    newSecret.replaceChildren(
      el('p', 'Save this key now. You can’t see it again after closing this window.'),
      display,
      copy
    );
    copy.focus();
    copy.onclick = async () => {
      if (await copyText(d.token)) copy.textContent = 'Copied';
      else output('key-error', 'Select the key and copy it manually.');
    };
  }
  get('rotate-key').onclick = () => {
    if (
      !editing ||
      !confirm(
        'Rotate the key for “' +
          editing.name +
          '”? The current key will stop working immediately. Update your app with the new key.'
      )
    )
      return;
    void manageKey(async () => reveal(await api('keys/' + editing.id + '/rotate', 'POST')));
  };
  get('revoke-key').onclick = () => {
    if (
      !editing ||
      !confirm('Revoke “' + editing.name + '”? This stops active and queued requests for this key.')
    )
      return;
    void manageKey(async () => {
      await api('keys/' + editing.id, 'DELETE');
      dialog.close();
    });
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    const permissions = {
      mode: mode(),
      models: get('perm-models').value,
      chatCompletions: get('perm-chat').value,
      responses: get('perm-responses').value,
    };
    if (
      permissions.mode === 'restricted' &&
      [permissions.models, permissions.chatCompletions, permissions.responses].every((v) => v === 'none')
    ) {
      output('key-error', 'Allow at least one endpoint.');
      return;
    }
    const payload = { name: get('keyname').value, permissions };
    void manageKey(async () => {
      if (editing) {
        await api('keys/' + editing.id, 'PATCH', payload);
        dialog.close();
        return;
      }
      const data = await api('keys', 'POST', { ...payload, provider: current.provider });
      get('key-filter').value = 'active';
      get('key-search').value = '';
      reveal(data);
    });
  };
  get('logout').onclick = async () => {
    try {
      await api('logout', 'POST');
      await draw();
    } catch (e) {
      output('notice', e.message);
    }
  };
  act('copyBase', async () => {
    if (await copyText(baseOnThisPage)) get('copyBase').textContent = 'Copied';
    else output('notice', 'Select the URL and copy it manually.');
  });
  act('copyAlternate', async () => {
    if (alternateBase && (await copyText(alternateBase))) get('copyAlternate').textContent = 'Copied';
    else output('notice', 'Select the URL and copy it manually.');
  });
  act('copyModel', async () => {
    if (await copyText(picker.value)) get('copyModel').textContent = 'Copied';
    else output('notice', 'Select the model name and copy it manually.');
  });
  act('copy-setup', async () => {
    const ok = await copyText(
      'Base URL: ' +
        baseOnThisPage +
        '\nModel: ' +
        picker.value +
        (effort.value ? '\nThinking effort: ' + effort.value : '') +
        '\nAPI Key: <your PromptPort app key>'
    );
    if (ok) get('copy-setup').textContent = 'Copied';
    else output('notice', 'Your browser blocked copying. Copy each field manually.');
  });
  act('copyExample', async () => {
    if (await copyText(example())) get('copyExample').textContent = 'Copied';
    else output('model-result', 'Select the example to copy it manually.');
  });
  act('refreshModels', () => models(true));
  act('saveModel', async () => {
    const model = picker.value;
    try {
      const updated = await api('provider/models', 'PUT', { model, reasoning_effort: effort.value || null });
      catalog.defaultModel = updated.defaultModel;
      catalog.defaultEffort = updated.defaultEffort;
      profile(updated.defaultModel, updated.defaultEffort);
      if (picker.value === automatic) showEfforts(updated.defaultEffort);
      showSelectedModel();
      output('model-result', 'Default saved.');
    } catch (e) {
      output('model-result', e.message);
    }
  });
  act('testModel', async () => {
    const model = picker.value,
      level = effort.value;
    output('model-result', 'Waiting for a reply from ' + source + '…');
    try {
      const result = await api('provider/test', 'POST', {
        model,
        reasoning_effort: level || null,
        useSavedDefault: false,
      });
      const label = catalog.models.find((x) => x.id === result.model)?.name || result.model;
      const tokens = result.tokens;
      if (picker.value === model && effort.value === level)
        output(
          'model-result',
          label +
            ' returned a reply.' +
            (result.effort ? ' ' + effortName(result.effort) + ' effort.' : '') +
            (Number.isFinite(result.durationMs) ? ' ' + (result.durationMs / 1000).toFixed(1) + ' s.' : '') +
            (tokens
              ? ' ' +
                (tokens.source === 'estimated' ? 'About ' : '') +
                number(tokens.input + tokens.output) +
                ' tokens.'
              : '')
        );
      void usage().catch(() => {});
    } catch (e) {
      if (picker.value === model && effort.value === level) output('model-result', e.message);
    }
  });
  act('refreshUsage', async () => {
    await Promise.all([status(), stats(), usage(), list()]);
  });
  act('test', async () => {
    const n = get('device');
    n.replaceChildren(el('p', 'Waiting for a reply from ' + source + '…'));
    try {
      await api('provider/test', 'POST');
      n.replaceChildren(el('p', 'Test passed. ' + source + ' returned a reply.'));
      await usage();
    } catch (e) {
      n.replaceChildren();
      throw e;
    }
  });
  act('connect', async () => {
    if (!available) return;
    clearTimeout(timer);
    const request = api('provider/connect', 'POST'),
      automatic = startAutomaticCodeCopy(request);
    const d = await request,
      n = get('device'),
      hint = el('p', '1. Copy this code.');
    hint.setAttribute('role', 'status');
    n.replaceChildren(hint);
    const code = el('code', d.code),
      copy = el('button', 'Copy code');
    copy.type = 'button';
    copy.className = 'sub';
    code.setAttribute('aria-label', 'OpenAI device code');
    const copied = () => {
      if (!code.isConnected) return;
      hint.textContent = '1. Code copied. Paste it on the OpenAI page.';
      copy.textContent = 'Copy again';
    };
    copy.onclick = async () => {
      if (await copyText(d.code)) {
        copied();
        return;
      }
      const range = document.createRange();
      range.selectNodeContents(code);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      hint.textContent = '1. Your browser blocked copying. Press and hold the code to copy it.';
    };
    const row = el('div');
    row.className = 'kv';
    row.append(code, copy);
    n.append(row, el('p', '2. Open OpenAI, choose your sign-in method, and enter the code.'));
    const a = el('a', 'Open OpenAI sign-in');
    a.className = 'btn';
    a.href = d.url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    n.append(a);
    const details = el('details');
    details.append(el('summary', 'Scan on another device'));
    qrcode(details, d.qr);
    n.append(details);
    void automatic
      .then(async (ok) => {
        if (!code.isConnected) return;
        if (ok || (await copyText(d.code))) copied();
      })
      .catch(() => {});
    const expires = Date.now() + 14 * 60000;
    const poll = async () => {
      try {
        if (await status()) {
          n.replaceChildren(el('p', 'ChatGPT connected.'));
          await Promise.allSettled([usage(), models(true)]);
          return;
        }
        if (Date.now() < expires) timer = setTimeout(poll, 3000);
        else
          n.replaceChildren(el('p', 'This sign-in attempt expired. Select Connect ChatGPT for a new code.'));
      } catch (e) {
        output('notice', e.message);
      }
    };
    timer = setTimeout(poll, 3000);
  });
  act('disconnect', async () => {
    if (!available) {
      if (!confirm('Remove the saved ' + label + ' key from this server? Your past usage will remain.'))
        return;
      await api('provider/disconnect', 'POST');
      await status();
      output('device', 'Saved key removed. You can also revoke it directly with ' + label + '.');
      return;
    }
    if (
      !confirm(
        'Disconnect ' +
          label +
          '? Apps on this profile will stop receiving replies and its default model will reset.'
      )
    )
      return;
    clearTimeout(timer);
    await api('provider/disconnect', 'POST');
    get('device').replaceChildren();
    loadedModels = false;
    await Promise.all([status(), usage(), models(), stats()]);
  });
  act('mfa', async () => {
    const d = await api('2fa/start', 'POST'),
      n = get('totp');
    n.replaceChildren();
    qrcode(n, d.qr);
    n.append(el('p', 'Scan with your authenticator app, or enter the setup key:'), el('code', d.manual));
    const f = el('form');
    f.id = 'mfaConfirm';
    f.innerHTML =
      '<label for="mfaCode">Current code</label><input name="code" id="mfaCode" required inputmode="numeric" maxlength="6" autocomplete="one-time-code"><button>Enable authenticator</button>';
    n.append(f);
    submit('mfaConfirm', async (v) => {
      await api('2fa/confirm', 'POST', v);
      await draw();
    });
  });
  let ticks = 0;
  async function pollOverview() {
    if (signal.aborted) return;
    try {
      if (!document.hidden && document.body.dataset.page === 'overview') {
        if (++ticks % 6 === 0) await stats();
        else queueStatus(await api('queue'));
      }
    } catch {
      if (!signal.aborted) output('queue', 'Updates paused');
    }
    if (!signal.aborted) refreshTimer = setTimeout(pollOverview, 5000);
  }
  window.addEventListener(
    'hashchange',
    () => {
      const page = document.body.dataset.page;
      if (page === 'access') void list().catch((e) => output('notice', e.message));
      if (page === 'overview' || page === 'security') void stats().catch((e) => output('notice', e.message));
    },
    { signal }
  );
  if (available) updateExample();
  await Promise.allSettled([
    models(),
    status().catch((e) => {
      output('status', 'Unavailable');
      output('notice', e.message);
    }),
    list().catch((e) => output('notice', e.message)),
    stats().catch((e) => output('notice', e.message)),
    usage().catch(() => {
      get('usage-body')?.replaceChildren(el('p', 'Usage is unavailable right now.'));
    }),
  ]);
  if (!signal.aborted) refreshTimer = setTimeout(pollOverview, 5000);
}
draw().catch((e) => {
  root.textContent = e.message;
});
