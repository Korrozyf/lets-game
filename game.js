(() => {
  'use strict';

  const Core = globalThis.LetsGameCore;
  const api = globalThis.browser || globalThis.chrome;
  const grid = document.querySelector('#teamsGrid');
  const empty = document.querySelector('#emptyGame');
  const finish = document.querySelector('#finishButton');
  const status = document.querySelector('#gameStatus');
  const review = document.querySelector('#reviewScores');
  const scoreFormatter = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 });
  const scoreOutputs = new Map();
  let state;
  let updateQueue = Promise.resolve();
  let pendingScores = 0;
  let scoreNeedsReview = false;
  let checkingScores = false;
  let finishing = false;
  let storageChanges = 0;
  let layoutFrame = 0;

  function setStatus(message, type = 'pending') {
    if (status.textContent === message) return;
    status.dataset.type = type;
    status.textContent = message;
  }

  function updateControls() {
    finish.disabled = !state?.teams.length || finishing || scoreNeedsReview;
    review.hidden = !scoreNeedsReview;
    review.disabled = finishing || checkingScores || pendingScores > 0;
    review.setAttribute('aria-busy', String(checkingScores));
    grid.inert = finishing || checkingScores;
  }

  function fitTeamsGrid() {
    if (!state?.teams.length || grid.hidden) return;
    const { columns, rows } = Core.getGameGridLayout(state.teams.length);
    grid.style.setProperty('--team-columns', columns);
    grid.style.setProperty('--team-rows', rows);

    const styles = getComputedStyle(grid);
    const columnGap = Number.parseFloat(styles.columnGap) || 0;
    const rowGap = Number.parseFloat(styles.rowGap) || 0;
    const maxTileByWidth = Math.max(1, (grid.clientWidth - columnGap * (columns - 1)) / columns);
    const maxEntryHeight = Math.max(1, (grid.clientHeight - rowGap * (rows - 1)) / rows);
    let tileSize = Math.max(1, Math.min(maxTileByWidth, maxEntryHeight - 24));
    let scoreArea = 0;

    for (let attempt = 0; attempt < 4; attempt += 1) {
      scoreArea = Math.max(22, Math.min(52, tileSize * 0.22));
      tileSize = Math.max(1, Math.min(maxTileByWidth, maxEntryHeight - scoreArea));
    }
    scoreArea = Math.max(22, Math.min(52, tileSize * 0.22));

    const px = (value) => `${Math.round(value * 10) / 10}px`;
    const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
    const logoSize = clamp(tileSize * 0.24, 14, 88);
    grid.style.setProperty('--team-tile-size', px(tileSize));
    grid.style.setProperty('--team-entry-size', px(tileSize + scoreArea));
    grid.style.setProperty('--score-area-size', px(scoreArea));
    grid.style.setProperty('--team-logo-size', px(logoSize));
    grid.style.setProperty('--team-logo-font-size', px(clamp(tileSize * 0.13, 9, 70)));
    grid.style.setProperty('--team-name-font-size', px(clamp(tileSize * 0.11, 7, 27)));
    grid.style.setProperty('--score-button-size', px(clamp(tileSize * 0.19, 18, 48)));
    grid.style.setProperty('--score-button-font-size', px(clamp(tileSize * 0.11, 12, 28)));
    grid.style.setProperty('--score-font-size', px(clamp(tileSize * 0.13, 10, 39)));
    grid.style.setProperty('--team-tile-padding', px(clamp(tileSize * 0.06, 2, 20)));
    grid.style.setProperty('--team-tile-gap', px(clamp(tileSize * 0.035, 1, 10)));
    grid.style.setProperty('--team-tile-radius', px(clamp(tileSize * 0.07, 6, 25)));
    grid.style.setProperty('--team-logo-radius', px(clamp(logoSize * 0.31, 4, 27)));
    grid.style.setProperty('--score-control-gap', px(clamp(tileSize * 0.025, 1, 8)));
  }

  function scheduleGridFit() {
    if (layoutFrame) cancelAnimationFrame(layoutFrame);
    layoutFrame = requestAnimationFrame(() => {
      layoutFrame = 0;
      fitTeamsGrid();
    });
  }

  function renderTeams() {
    grid.replaceChildren();
    scoreOutputs.clear();
    const hasTeams = state.teams.length > 0;
    const { columns, rows } = Core.getGameGridLayout(state.teams.length);
    grid.hidden = !hasTeams;
    grid.style.setProperty('--team-columns', columns);
    grid.style.setProperty('--team-rows', rows);
    empty.hidden = hasTeams;

    for (const [index, team] of state.teams.entries()) {
      const entry = document.createElement('article');
      entry.className = 'team-entry';
      if (state.teams.length % columns === 1 && index === state.teams.length - 1) {
        entry.style.gridColumn = '1 / -1';
      }
      const tile = document.createElement('div');
      tile.className = 'team-tile';
      tile.style.setProperty('--team-color', team.color);
      tile.style.setProperty('--team-ink', Core.readableInk(team.color));
      const logo = document.createElement('span');
      logo.className = 'team-logo';
      logo.textContent = team.emoji;
      logo.setAttribute('aria-hidden', 'true');
      const name = document.createElement('span');
      name.className = 'team-name';
      name.textContent = team.name;
      tile.append(logo, name);

      const panel = document.createElement('div');
      panel.className = 'score-panel';
      panel.style.setProperty('--team-color', team.color);
      const minus = document.createElement('button');
      minus.className = 'score-button';
      minus.type = 'button';
      minus.textContent = '−';
      minus.setAttribute('aria-label', `Decrease the score for ${team.name}`);
      minus.dataset.teamId = team.id;
      minus.dataset.delta = '-1';
      const score = document.createElement('output');
      score.className = 'score-value';
      score.textContent = scoreFormatter.format(state.scores[team.id] ?? 0);
      score.setAttribute('aria-label', `Score for ${team.name}`);
      score.setAttribute('aria-live', 'polite');
      scoreOutputs.set(team.id, score);
      const plus = document.createElement('button');
      plus.className = 'score-button';
      plus.type = 'button';
      plus.textContent = '+';
      plus.setAttribute('aria-label', `Increase the score for ${team.name}`);
      plus.dataset.teamId = team.id;
      plus.dataset.delta = '1';
      panel.append(minus, score, plus);
      entry.append(tile, panel);
      grid.append(entry);
    }
    scheduleGridFit();
  }

  function showState(value) {
    const next = Core.normalizeState(value);
    const teamsChanged = !state || JSON.stringify(next.teams) !== JSON.stringify(state.teams);
    if (!state) setStatus('');
    state = next;
    if (teamsChanged) {
      renderTeams();
    } else {
      // Leave the buttons (and keyboard focus) in place on score-only updates.
      for (const [teamId, output] of scoreOutputs) {
        const text = scoreFormatter.format(state.scores[teamId]);
        if (output.textContent !== text) output.textContent = text;
      }
    }
    updateControls();
  }

  async function changeScore(teamId, delta) {
    const changesBefore = storageChanges;
    const response = await api.runtime.sendMessage({
      type: Core.MESSAGE_TYPES.updateScore,
      teamId,
      delta
    });
    if (!response?.ok || !response.state) throw new Error(response?.error || 'Could not confirm the score change.');
    // An older response must not overwrite a newer storage notification.
    if (changesBefore === storageChanges) showState(response.state);
  }

  grid.addEventListener('click', (event) => {
    const button = event.target.closest('.score-button');
    if (!button || !state || finishing || checkingScores) return;
    const teamId = button.dataset.teamId;
    const delta = Number(button.dataset.delta);
    pendingScores += 1;
    updateControls();
    updateQueue = updateQueue.then(async () => {
      try {
        await changeScore(teamId, delta);
      } catch (error) {
        console.error('Could not confirm a score change', error);
        // Never retry a delta automatically: the write could have succeeded before its reply was lost.
        scoreNeedsReview = true;
        setStatus('A score change was not confirmed. Check the displayed scores and correct them if needed before continuing.', 'error');
      } finally {
        pendingScores -= 1;
        updateControls();
      }
    });
  });

  review.addEventListener('click', async () => {
    if (review.disabled || !scoreNeedsReview) return;
    const reviewed = JSON.stringify(state);
    const changesBefore = storageChanges;
    checkingScores = true;
    updateControls();
    try {
      const stored = await api.storage.local.get(Core.STORAGE_KEY);
      if (changesBefore === storageChanges) showState(stored[Core.STORAGE_KEY]);
      if (pendingScores || JSON.stringify(state) !== reviewed) {
        setStatus('The scoreboard changed. Check the updated scores before continuing.', 'error');
      } else {
        scoreNeedsReview = false;
        setStatus('');
      }
    } catch (error) {
      console.error('Could not verify the saved scores', error);
      setStatus('Could not verify the saved scores. Try again before continuing.', 'error');
    } finally {
      checkingScores = false;
      updateControls();
      if (!finish.disabled) finish.focus();
      else if (!review.disabled) review.focus();
    }
  });

  finish.addEventListener('click', async () => {
    if (finish.disabled) return;
    finishing = true;
    updateControls();
    if (pendingScores) setStatus('Saving scores before opening the podium…');
    await updateQueue;
    if (!scoreNeedsReview && state.teams.length) {
      window.location.assign('podium.html');
      return;
    }
    finishing = false;
    updateControls();
    if (scoreNeedsReview) review.focus();
    else setStatus('No teams are available for the podium.', 'error');
  });

  api.storage.onChanged?.addListener((changes, areaName) => {
    if (areaName !== 'local' || !changes[Core.STORAGE_KEY]) return;
    storageChanges += 1;
    showState(changes[Core.STORAGE_KEY].newValue);
  });

  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(scheduleGridFit).observe(grid);
  }
  window.addEventListener('resize', scheduleGridFit, { passive: true });

  api.storage.local.get(Core.STORAGE_KEY).then((stored) => {
    if (!state) showState(stored[Core.STORAGE_KEY]);
  }).catch((error) => {
    console.error('Could not load the game', error);
    if (!state) setStatus('Could not load scores. Reload this page to try again.', 'error');
  });
})();
