(() => {
  'use strict';

  if (!globalThis.LetsGameCore && typeof importScripts === 'function') {
    importScripts('core.js');
  }

  const Core = globalThis.LetsGameCore;
  const api = globalThis.browser || globalThis.chrome;
  const { MESSAGE_TYPES } = Core;
  let mutationQueue = Promise.resolve();

  function reject(code, error) {
    return { ok: false, code, error };
  }

  async function applyMutation(message) {
    const stored = await api.storage.local.get(Core.STORAGE_KEY);
    const previous = Core.normalizeState(stored[Core.STORAGE_KEY]);
    let state = previous;

    if (message.type === MESSAGE_TYPES.updateScore) {
      if ((message.delta !== 1 && message.delta !== -1) ||
          !previous.teams.some((team) => team.id === message.teamId)) {
        return reject('invalid-score-change', 'This score change no longer applies.');
      }
      const score = previous.scores[message.teamId] + message.delta;
      if (!Number.isSafeInteger(score)) {
        return reject('invalid-score-change', 'This score exceeds the supported range.');
      }
      state.scores[message.teamId] = score;
    } else if (message.type === MESSAGE_TYPES.saveTeams || message.type === MESSAGE_TYPES.resetState) {
      // Check the draft revision inside the write queue, not in the settings tab.
      if (message.teamsRevision !== previous.teamsRevision) {
        return reject('team-conflict', 'Team settings changed in another tab. Your draft is still here. Copy any edits you want to keep, then reload this page.');
      }
      if (message.type === MESSAGE_TYPES.resetState) {
        state = Core.createDefaultState();
      } else {
        if (!Array.isArray(message.teams) || message.teams.length > Core.MAX_TEAMS ||
            (message.resetScores === true && message.teams.length === 0)) {
          return reject('invalid-teams', 'The team list is not valid for this action.');
        }
        state = Core.normalizeState({
          teams: message.teams,
          scores: message.resetScores === true ? {} : previous.scores
        });
        const duplicate = Core.getDuplicateTeamName(state.teams);
        if (duplicate !== null) {
          return reject('duplicate-name', `“${duplicate}” is already in use. Team names must be unique, ignoring capitalisation and surrounding spaces.`);
        }
      }
      // Use the normalized, ordered team list only: scores never invalidate a draft.
      const teamsChanged = JSON.stringify(state.teams) !== JSON.stringify(previous.teams);
      state.teamsRevision = previous.teamsRevision + Number(teamsChanged);
      if (!Number.isSafeInteger(state.teamsRevision)) throw new Error('Team revision limit reached.');
    } else if (message.type === MESSAGE_TYPES.startNewGame) {
      state.scores = Object.fromEntries(state.teams.map((team) => [team.id, 0]));
    }

    await api.storage.local.set({ [Core.STORAGE_KEY]: state });
    return { ok: true, state };
  }

  function enqueueMutation(message) {
    // All state read-modify-write operations run in one extension context and in order.
    const operation = mutationQueue.then(() => applyMutation(message));
    mutationQueue = operation.then(() => undefined, () => undefined);
    return operation;
  }

  api.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || !Object.values(MESSAGE_TYPES).includes(message.type)) return false;

    enqueueMutation(message).then(
      (response) => sendResponse(response),
      (error) => {
        console.error('Could not update game state', error);
        sendResponse({ ok: false, error: 'Could not update game state.' });
      }
    );
    return true;
  });
})();
