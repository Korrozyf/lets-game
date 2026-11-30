(() => {
  'use strict';

  const Core = globalThis.LetsGameCore;
  const api = globalThis.browser || globalThis.chrome;
  const elements = {
    teamsList: document.querySelector('#teamsList'),
    count: document.querySelector('#teamCount'),
    add: document.querySelector('#addTeamButton'),
    reset: document.querySelector('#resetButton'),
    save: document.querySelector('#saveButton'),
    start: document.querySelector('#startButton'),
    status: document.querySelector('#saveStatus')
  };
  let teams = [];
  let teamsRevision = null;
  let conflicted = false;
  let busy = false;

  const makeElement = (tag, className, text) => {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  };

  function setStatus(message, type = 'success') {
    elements.status.textContent = message;
    elements.status.dataset.type = type;
  }

  function setPending(message) {
    if (!conflicted) setStatus(message, 'pending');
  }

  function canWrite() {
    return teamsRevision !== null && !busy && !conflicted;
  }

  function acceptState(value) {
    const state = Core.normalizeState(value);
    teams = state.teams;
    teamsRevision = state.teamsRevision;
    renderTeams();
  }

  async function submit(message, success, failure) {
    busy = true;
    updateControls();
    setStatus('Saving team settings…', 'pending');
    try {
      const response = await api.runtime.sendMessage({ ...message, teamsRevision });
      if (!response?.ok) {
        conflicted = response?.code === 'team-conflict';
        setStatus(response?.code ? response.error : failure, 'error');
        return;
      }
      if (!response.state) throw new Error('The write was not confirmed.');
      acceptState(response.state);
      success();
    } catch (error) {
      console.error(failure, error);
      setStatus(failure, 'error');
    } finally {
      busy = false;
      updateControls();
    }
  }

  function makeTeamCard(team, index) {
    const card = makeElement('article', 'team-editor');
    card.style.setProperty('--team-color', team.color);

    const head = makeElement('div', 'team-editor-head');
    const title = makeElement('div', 'team-editor-title');
    const preview = makeElement('span', 'editor-logo-preview', team.emoji);
    preview.setAttribute('aria-hidden', 'true');
    const heading = makeElement('h3', '', `Team ${index + 1}`);
    heading.style.margin = '0';
    title.append(preview, heading);

    const remove = makeElement('button', 'remove-team', 'Remove');
    remove.type = 'button';
    remove.setAttribute('aria-label', `Remove team ${team.name || index + 1}`);
    remove.addEventListener('click', () => {
      teams = teams.filter((item) => item.id !== team.id);
      renderTeams();
      setPending('Removal pending. Save to apply your changes.');
    });
    head.append(title, remove);

    const fields = makeElement('div', 'editor-fields');
    const nameField = makeElement('div', 'team-name-field');
    const nameLabel = makeElement('label', 'field-label', 'Team name');
    const nameControl = makeElement('div', 'team-name-control');
    const input = makeElement('input', 'team-name-input');
    const inputId = `team-name-${team.id}`;
    nameLabel.htmlFor = inputId;
    input.id = inputId;
    input.type = 'text';
    input.maxLength = 32;
    input.value = team.name;
    input.placeholder = 'e.g. The Champions';
    input.setAttribute('autocomplete', 'off');
    input.setAttribute('aria-haspopup', 'listbox');
    input.setAttribute('aria-controls', `team-name-options-${team.id}`);
    input.setAttribute('aria-expanded', 'false');

    const toggleSuggestions = makeElement('button', 'suggestions-toggle', '▾');
    toggleSuggestions.type = 'button';
    toggleSuggestions.setAttribute('aria-label', 'Show suggested team names');
    toggleSuggestions.setAttribute('aria-controls', `team-name-options-${team.id}`);
    toggleSuggestions.setAttribute('aria-expanded', 'false');
    toggleSuggestions.setAttribute('aria-haspopup', 'listbox');
    toggleSuggestions.setAttribute('title', 'Show suggestions');

    const suggestionMenu = makeElement('div', 'team-name-suggestions');
    suggestionMenu.id = `team-name-options-${team.id}`;
    suggestionMenu.setAttribute('role', 'listbox');
    suggestionMenu.setAttribute('aria-label', 'Suggested team names');
    suggestionMenu.hidden = true;

    function availableNames() {
      return Core.getAlternativeNames(input.value, teams.filter((item) => item !== team).map((item) => item.name));
    }

    function renderNameOptions() {
      const options = availableNames().map((name) => {
        const option = makeElement('button', 'name-suggestion', name);
        option.type = 'button';
        option.setAttribute('role', 'option');
        option.setAttribute('aria-selected', 'false');
        option.addEventListener('click', () => {
          if (!availableNames().includes(name)) {
            renderNameOptions();
            input.focus();
            return;
          }
          team.name = name;
          input.value = name;
          remove.setAttribute('aria-label', `Remove team ${team.name || index + 1}`);
          setSuggestionsOpen(false);
          input.focus();
          setPending('Changes pending. Save to keep them.');
        });
        return option;
      });
      if (!options.length) {
        const message = makeElement('span', 'name-suggestion', 'No unused suggestions. You can type a custom name.');
        message.setAttribute('role', 'option');
        message.setAttribute('aria-disabled', 'true');
        options.push(message);
      }
      suggestionMenu.replaceChildren(...options);
    }

    function setSuggestionsOpen(open) {
      if (open) renderNameOptions();
      suggestionMenu.hidden = !open;
      toggleSuggestions.setAttribute('aria-expanded', String(open));
      input.setAttribute('aria-expanded', String(open));
    }

    input.addEventListener('input', () => {
      team.name = input.value;
      remove.setAttribute('aria-label', `Remove team ${team.name || index + 1}`);
      if (!suggestionMenu.hidden) renderNameOptions();
      setPending('Changes pending. Save to keep them.');
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        if (suggestionMenu.hidden) setSuggestionsOpen(true);
        suggestionMenu.querySelector('button.name-suggestion')?.focus();
      } else if (event.key === 'Escape' && !suggestionMenu.hidden) {
        setSuggestionsOpen(false);
      }
    });
    toggleSuggestions.addEventListener('click', () => {
      setSuggestionsOpen(suggestionMenu.hidden);
    });
    nameField.addEventListener('focusout', (event) => {
      if (!event.relatedTarget || !nameField.contains(event.relatedTarget)) {
        window.setTimeout(() => {
          if (!nameField.contains(document.activeElement)) setSuggestionsOpen(false);
        }, 0);
      }
    });

    nameControl.append(input, toggleSuggestions, suggestionMenu);
    nameField.append(nameLabel, nameControl);

    const logoField = makeElement('div');
    const logoLabel = makeElement('span', 'field-label', 'Team logo');
    const logoChoices = makeElement('div', 'logo-options');
    logoChoices.setAttribute('role', 'group');
    logoChoices.setAttribute('aria-label', `Choose the logo for team ${index + 1}`);
    for (const logo of Core.LOGOS) {
      const choice = makeElement('button', 'logo-choice', logo.emoji);
      choice.type = 'button';
      choice.title = logo.label;
      choice.setAttribute('aria-label', logo.label);
      choice.setAttribute('aria-pressed', String(team.emoji === logo.emoji));
      choice.addEventListener('click', () => {
        team.emoji = logo.emoji;
        preview.textContent = team.emoji;
        for (const button of logoChoices.children) button.setAttribute('aria-pressed', String(button === choice));
        setPending('Changes pending. Save to keep them.');
      });
      logoChoices.append(choice);
    }
    logoField.append(logoLabel, logoChoices);

    const colorField = makeElement('div');
    const colorLabel = makeElement('span', 'field-label', 'Team colour');
    const colorChoices = makeElement('div', 'color-options');
    colorChoices.setAttribute('role', 'group');
    colorChoices.setAttribute('aria-label', `Choose the colour for team ${index + 1}`);
    for (const color of Core.COLORS) {
      const choice = makeElement('button', 'color-choice');
      choice.type = 'button';
      choice.title = color.label;
      choice.setAttribute('aria-label', color.label);
      choice.setAttribute('aria-pressed', String(team.color === color.hex));
      const swatch = makeElement('span', 'color-swatch');
      swatch.style.setProperty('--swatch', color.hex);
      swatch.setAttribute('aria-hidden', 'true');
      const colorName = makeElement('span', '', color.label);
      choice.append(swatch, colorName);
      choice.addEventListener('click', () => {
        team.color = color.hex;
        card.style.setProperty('--team-color', team.color);
        for (const button of colorChoices.children) button.setAttribute('aria-pressed', String(button === choice));
        setPending('Changes pending. Save to keep them.');
      });
      colorChoices.append(choice);
    }
    colorField.append(colorLabel, colorChoices);

    fields.append(nameField, logoField, colorField);
    card.append(head, fields);
    return card;
  }

  function renderTeams() {
    elements.teamsList.replaceChildren(...teams.map(makeTeamCard));
    elements.count.textContent = `${teams.length} / ${Core.MAX_TEAMS} team${teams.length === 1 ? '' : 's'}`;
    updateControls();
  }

  function updateControls() {
    elements.teamsList.inert = busy;
    elements.start.disabled = !canWrite() || teams.length === 0;
    elements.reset.disabled = !canWrite();
    elements.save.disabled = !canWrite();
    elements.add.disabled = teamsRevision === null || busy || teams.length >= Core.MAX_TEAMS;
  }

  elements.add.addEventListener('click', () => {
    if (elements.add.disabled) return;
    const index = teams.length;
    const [name] = Core.getAlternativeNames('', teams.map((team) => team.name));
    teams.push({
      id: Core.createId(),
      name,
      emoji: Core.LOGOS[index % Core.LOGOS.length].emoji,
      color: Core.COLORS[index % Core.COLORS.length].hex
    });
    renderTeams();
    setPending('New team added. Save to keep your changes.');
    const inputs = elements.teamsList.querySelectorAll('.team-name-input');
    inputs[inputs.length - 1]?.focus();
    inputs[inputs.length - 1]?.select();
  });

  elements.reset.addEventListener('click', () => {
    if (!canWrite() || !window.confirm(
      'Remove custom teams and restore the 2 default teams? Scores will also be reset to zero.'
    )) return;
    void submit({ type: Core.MESSAGE_TYPES.resetState },
      () => setStatus('Default setup restored: 2 teams; scores reset to zero.'),
      'Could not reset settings. Please try again.');
  });

  elements.save.addEventListener('click', () => {
    if (!canWrite()) return;
    void submit({ type: Core.MESSAGE_TYPES.saveTeams, teams },
      () => setStatus('Settings saved!'), 'Could not save settings. Please try again.');
  });

  elements.start.addEventListener('click', () => {
    if (!canWrite() || teams.length === 0) return;
    void submit({ type: Core.MESSAGE_TYPES.saveTeams, teams, resetScores: true },
      () => window.location.assign('game.html'), 'Could not start the game. Please try again.');
  });

  updateControls();
  api.storage.local.get(Core.STORAGE_KEY).then((stored) => {
    acceptState(stored[Core.STORAGE_KEY]);
    setStatus('');
  }).catch((error) => {
    console.error('Could not load team settings', error);
    setStatus('Could not load team settings. Reload this page to try again.', 'error');
  });
})();
