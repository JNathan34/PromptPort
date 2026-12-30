const details = {
  codex: { summary: 'ChatGPT sign-in · Codex allowance' },
  gemini: {
    summary: 'Google AI Studio · Free tier available',
    description:
      'Create a key in a free Google AI Studio project. Keep billing off so requests stop at the free limit. Your Gemini chat plan is separate.',
    keyLink: 'https://aistudio.google.com/apikey',
    billing: 'https://aistudio.google.com/projects',
    action: 'Get a key in Google AI Studio',
    check:
      'I checked that billing is off for this project. Google may use free-tier content to improve its products.',
    allowance: 'This profile uses the project’s Gemini API quota. Keep billing off to avoid charges.',
    usageLink: 'https://aistudio.google.com/rate-limit',
    usageLabel: 'Check limits in AI Studio',
    test: 'Tests use Gemini API quota.',
  },
  claude: {
    summary: 'Anthropic Console · API credits required',
    description:
      'Claude chat access alone won’t work. Only connect if you already have included API credits. Skip this step if you don’t.',
    keyLink: 'https://platform.claude.com/keys/api-keys',
    billing: 'https://platform.claude.com/spending/billing',
    action: 'Open Claude Console keys',
    check:
      'I checked that only included credits are available, with no auto-reload or invoicing. Otherwise API calls can cost money.',
    allowance:
      'Claude uses Console credits. PromptPort can’t check the balance or prevent charges if paid usage is enabled.',
    usageLink: 'https://platform.claude.com/spending/billing',
    usageLabel: 'Check credits and billing',
    test: 'Tests use Claude API credits.',
  },
};

export function providerPanel({ state, current, api, switchProfile, draw }) {
  const get = (id) => document.getElementById(id);
  const menu = get('providers-dialog'),
    list = get('provider-list');
  const dialog = get('connect-dialog'),
    form = get('provider-key-form');
  const info = details[current.provider];
  const { label } = state.providers[current.provider];
  const external = current.provider !== 'codex';
  for (const button of document.querySelectorAll('[data-providers]')) {
    button.onclick = () => {
      get('providers-error').textContent = '';
      menu.showModal();
    };
  }
  get('providers-close').onclick = get('provider-settings').onclick = () => menu.close();
  for (const [provider, meta] of Object.entries(state.providers)) {
    get('new-provider').add(new Option(meta.label, provider));
    const profiles = state.profiles.filter((p) => p.provider === provider);
    const active = profiles.find((p) => p.id === current.id);
    const profile = active || profiles[0];
    const button = document.createElement('button');
    const title = document.createElement('span'),
      hint = document.createElement('small');
    const action = document.createElement('span');
    button.className = 'sub';
    button.dataset.provider = provider;
    title.textContent = meta.label;
    hint.textContent = details[provider].summary;
    title.append(hint);
    action.textContent = active ? 'Current' : profile ? 'Open' : 'Add';
    button.append(title, action);
    list.append(button);
    button.onclick = async () => {
      for (const row of list.children) row.disabled = true;
      try {
        if (!profile && state.profiles.length >= state.maxProfiles)
          throw Error('Remove an unused profile in Settings first.');
        let name = meta.label;
        for (
          let suffix = 2;
          state.profiles.some((p) => p.name.toLowerCase() === name.toLowerCase());
          suffix++
        )
          name = meta.label + ' ' + suffix;
        const target = profile || (await api('profiles', 'POST', { provider, name }));
        menu.close();
        await switchProfile(target.id, true);
        if (provider !== 'codex' && !get('connect').hidden) get('connect').click();
      } catch (e) {
        get('providers-error').textContent = e.message;
      } finally {
        for (const row of list.children) row.disabled = false;
      }
    };
  }
  get('chatbox-host').textContent = new URL(state.remoteBase || state.base).origin;
  get('app-key-help').textContent =
    'Keys created here use ' + label + ' on the “' + current.name + '” profile.';
  if (!external) return;
  get('provider-title').textContent = label;
  get('model-provider').textContent = label + ' models';
  get('allowance-title').textContent = label + (current.provider === 'claude' ? ' credits' : ' quota');
  get('test-help').textContent = info.test;
  get('connect-title').textContent = get('connect-label').textContent = 'Connect ' + label;
  get('connect-description').textContent = info.description;
  get('provider-key-link').href = info.keyLink;
  get('check-billing').href = info.billing;
  get('provider-key-link').textContent = info.action;
  get('provider-key-label').textContent = label + ' API key';
  get('billing-description').textContent = info.check;
  const usageLink = document.createElement('a');
  usageLink.href = info.usageLink;
  usageLink.target = '_blank';
  usageLink.rel = 'noopener noreferrer';
  usageLink.textContent = info.usageLabel;
  const secure =
    location.protocol === 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  form.hidden = !secure;
  if (!secure) {
    const help = get('secure-connect');
    help.hidden = false;
    help.textContent = 'Use HTTPS or localhost to enter a provider key. ';
    if (state.remoteBase) {
      const link = document.createElement('a');
      link.href = new URL(state.remoteBase).origin;
      link.textContent = 'Open secure dashboard';
      help.append(link);
    }
  }
  const field = get('provider-key'),
    check = get('billing-confirm');
  const save = get('connect-save'),
    close = get('connect-close'),
    error = get('connect-error');
  close.onclick = () => dialog.close();
  dialog.oncancel = (e) => {
    if (save.disabled) e.preventDefault();
  };
  dialog.onclose = () => {
    form.reset();
    error.textContent = '';
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (save.disabled || !secure || !check.checked) return;
    close.disabled = save.disabled = true;
    save.textContent = 'Checking models…';
    error.textContent = '';
    try {
      const request = api('provider/connect', 'POST', {
        provider: current.provider,
        apiKey: field.value,
        noExtraSpend: check.checked,
      });
      field.value = '';
      await request;
      dialog.close();
      await draw();
    } catch (e) {
      error.textContent = e.message;
    } finally {
      close.disabled = save.disabled = false;
      save.textContent = 'Check key and connect';
    }
  };
  return {
    connect: () => dialog.showModal(),
    usage(box) {
      const p = document.createElement('p');
      p.textContent = info.allowance;
      box.replaceChildren(p, usageLink);
    },
  };
}
