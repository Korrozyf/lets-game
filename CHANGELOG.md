# Changelog

## 1.4.4

- Wait for all queued score changes before opening the podium. If a change cannot be confirmed, stay on the game page and require a score check before finishing.
- Prevent team saves, starts and resets before Settings loads or from an outdated draft. Keep the draft on conflict and preserve scores for surviving teams when saving Settings.
- Keep keyboard focus when changing scores or choosing a team emoji, and exclude taken names from suggestions. Reject duplicate team names, ignoring capitalisation and surrounding spaces.
- Ask before **Play again** resets scores. Cancelling leaves the podium unchanged; a failed reset leaves the user on the podium with an error.
- Verify both packages on pull requests, pushes to `main`, and release tags, including launch and gameplay smoke tests in Chrome and Firefox. The Firefox XPI is unsigned and for temporary testing only.

## 1.4.3

- Translated the extension interface, accessibility text, default team names, documentation, and developer instructions into English.
- Set page language and locale-sensitive formatting and sorting to English (United Kingdom).
- No changes to gameplay, scoring, or state serialization.

## 1.4.2

- Centralized game-state writes in the background context and serialized updates to prevent score changes from being lost across open game tabs.

## 1.4.1

- Added the MIT license to the repository and included it in the Chromium and Firefox packages.

## 1.4.0

- First launch and reset now restore the default two-team configuration with scores set to zero.
- The game grid displays two teams per row for up to four teams, then four per row for five to eight teams.
- The grid and controls resize to the window so the entire game fits without scrolling.
