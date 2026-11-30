# Let's Game

[![MIT License](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

A lightweight browser extension for setting up teams, keeping score, and showing the podium.

## Download

The [GitHub Releases page](https://github.com/Korrozyf/lets-game/releases/latest) has the Chromium ZIP for Chrome and Edge and an **unsigned Firefox XPI for temporary testing**.

## Features

- **Team settings:** Create up to eight teams with unique names, emoji, and preset colours. Name comparisons ignore capitalisation and surrounding spaces; suggestions omit names already taken. If an older setup has duplicate names, rename the duplicates before saving or starting from Settings. Resetting settings restores the two default teams and clears their scores.
- **Game:** Square team cards display two teams per row for up to four teams, or four per row for five to eight teams. Use `+` and `−` to change scores; negative scores are allowed. You can press Space repeatedly on a focused score button. **Finish game** waits for queued score changes before opening the podium.
- **Podium:** Teams tied on score share a podium place. Subsequent places are based on the next distinct scores, and the podium shows up to three score groups. **Play again** asks before resetting the scores. Cancel leaves the podium intact; confirming keeps the teams and resets their scores to zero.
- **Local saves:** **Save settings** preserves scores for teams that stay in the list. **Start a new game** in Settings saves the teams and clears their scores. Both store data on this browser only.
- **Privacy:** No account, network requests, or data collection.

## Install in Chrome or Edge

1. Download and extract `lets-game-<version>-chromium.zip` from the [GitHub Releases page](https://github.com/Korrozyf/lets-game/releases/latest).
2. Open `chrome://extensions` in Chrome or `edge://extensions` in Edge.
3. Turn on **Developer mode**.
4. Select **Load unpacked** and choose the extracted folder.
5. Select the Let's Game icon. The game opens in a new tab.

To edit teams, select **Settings** from the game. Changes are saved only after selecting **Save settings** or **Start a new game**. If another tab changed the teams since Settings loaded, the older tab cannot overwrite them. Your draft stays visible: copy any edits you want to keep, reload Settings, and reapply them. Score changes alone do not make a draft out of date.

If a score change cannot be confirmed, the game stays open. Compare the displayed scores with the intended result, correct them if needed, then select **Scores checked** before finishing. The game does not automatically retry an unconfirmed score change, because the original write may already have succeeded.

## Temporarily install in Firefox

1. Download the Firefox package, `lets-game-<version>-firefox.xpi`, from the [GitHub Releases page](https://github.com/Korrozyf/lets-game/releases/latest), not the Chromium package.
2. Extract the `.xpi` file to a folder using an archive utility. An XPI is a ZIP archive; if needed, rename a copy to use the `.zip` extension before extracting it.
3. Open `about:debugging#/runtime/this-firefox` and select **Load Temporary Add-on…**.
4. In the extracted folder, select `manifest.json`. Confirm that the Firefox manifest has `background.scripts` containing `core.js` and `background.js`, and does **not** contain `background.service_worker`.

Do not use the Chromium package or the source `manifest.json` at the repository root. Select the manifest extracted from the Firefox XPI. This installation is temporary and must be repeated after Firefox closes.

The supplied `.xpi` is unsigned. For a permanent Firefox installation, Mozilla must sign the extension (for example, by submitting it as an unlisted add-on).

## Test and build packages

Requirements: Node.js 22 or newer, Python 3, `zip`, and `unzip`.

```sh
./tools/build.sh
```

The script runs syntax checks and Node tests, then creates and validates the Chromium ZIP and Firefox XPI in `dist/`. Both include the licence.

Pull requests and pushes to `main` run the same checks as release tags: build both archives, then launch the exact packages in Chrome for Testing and Firefox with isolated profiles. The browser tests exercise startup, keyboard scoring, delayed and failed score changes, reload persistence, stale team drafts, name validation and replay. They use local fixture data and simulated message delays/failures; the extension does not contact external services.

To repeat the browser checks locally, use Chrome for Testing with its matching ChromeDriver and Firefox with GeckoDriver 0.36 or newer. Both tests use disposable profiles:

```sh
VERSION=$(node -p 'require("./manifest.json").version')
python3 tools/smoke-package.py chromium "dist/lets-game-$VERSION-chromium.zip" \
  --binary /path/to/chrome-for-testing --driver /path/to/chromedriver
python3 tools/smoke-package.py firefox "dist/lets-game-$VERSION-firefox.xpi" \
  --binary /path/to/firefox --driver /path/to/geckodriver
```

A tag matching the manifest version (for example, `v1.4.4`) publishes the tested archives only after the checks pass. The Firefox release asset remains unsigned and is not suitable for permanent installation.

## Licence

The original source code and assets in this repository are distributed under the [MIT Licence](LICENSE). The `LICENSE` file is included in the Chromium and Firefox packages. Any third-party components remain subject to their respective licence notices.
