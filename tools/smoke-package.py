#!/usr/bin/env python3
"""Test the exact Chromium ZIP or unsigned Firefox XPI in a disposable browser profile."""

import argparse
import json
import os
from pathlib import Path
import socket
import subprocess
import tempfile
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
from uuid import uuid4
from zipfile import ZipFile


API = '(globalThis.browser || globalThis.chrome)'
PLUS = '.score-button[data-delta="1"]'
SETTINGS_READY = 'return document.querySelector("#saveButton")?.disabled === false;'


def require(condition, message):
    if not condition:
        raise AssertionError(message)


def wait_for(probe, message):
    deadline = time.monotonic() + 20
    while time.monotonic() < deadline:
        if result := probe():
            return result
        time.sleep(0.1)
    raise AssertionError(message)


class Driver:
    def __init__(self, port):
        self.origin = f'http://127.0.0.1:{port}'
        self.session = ''

    def request(self, route, data=None, method=None):
        body = json.dumps(data).encode() if data is not None else None
        request = Request(self.origin + route, body, {'Content-Type': 'application/json'}, method=method)
        try:
            with urlopen(request, timeout=40) as result:
                return json.load(result)['value']
        except HTTPError as error:
            raise AssertionError(f'WebDriver {route}: {error.read().decode()}') from error

    def command(self, route, data=None, method=None):
        return self.request(self.session + route, data, method)

    def evaluate(self, script, *args):
        return self.command('/execute/sync', {'script': script, 'args': args})

    def await_js(self, script):
        result = self.command('/execute/async', {'args': [], 'script':
            'const done = arguments[arguments.length - 1]; '
            '(async () => {' + script + '})().then(value => done({value}), error => done({error: String(error)}));'})
        require('error' not in result, result.get('error'))
        return result.get('value')

    def goto(self, url):
        self.command('/url', {'url': url})

    def switch(self, handle):
        self.command('/window', {'handle': handle})

    def new_tab(self, url):
        handle = self.command('/window/new', {'type': 'tab'})['handle']
        self.switch(handle)
        self.goto(url)
        return handle

    def click(self, selector, index=0):
        self.evaluate('document.querySelectorAll(arguments[0])[arguments[1]].click();', selector, index)

    def space(self):
        self.command('/actions', {'actions': [{'type': 'key', 'id': 'keyboard', 'actions': [
            {'type': 'keyDown', 'value': ' '}, {'type': 'keyUp', 'value': ' '}
        ]}]})

    def state(self):
        return self.await_js(f'return (await {API}.storage.local.get("letsGameState")).letsGameState;')

    def wait(self, script, reason, *args):
        return wait_for(lambda: self.evaluate(script, *args), reason)


def start_browser(driver, browser, binary, archive, work, manifest):
    if browser == 'chromium':
        with ZipFile(archive) as package:
            package.extractall(work / 'extension')
        caps = {'browserName': 'chrome', 'goog:chromeOptions': {
            'binary': binary, 'enableExtensionTargets': True,
            'args': ['--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--no-first-run',
                     '--disable-background-networking', '--proxy-server=http://127.0.0.1:9',
                     '--host-resolver-rules=MAP * ~NOTFOUND', '--window-size=1200,900',
                     f'--load-extension={work / "extension"}'],
        }}
    else:
        expected_id = manifest['browser_specific_settings']['gecko']['id']
        extension_uuid = str(uuid4())
        caps = {'browserName': 'firefox', 'moz:firefoxOptions': {
            'binary': binary, 'args': ['-headless'],
            # Give this disposable profile a known extension origin without privileged browser scripting.
            'prefs': {'extensions.webextensions.uuids': json.dumps({expected_id: extension_uuid}),
                      'network.proxy.type': 1, 'network.proxy.http': '127.0.0.1', 'network.proxy.http_port': 9,
                      'network.proxy.ssl': '127.0.0.1', 'network.proxy.ssl_port': 9, 'network.dns.disablePrefetch': True},
        }}
    session = driver.request('/session', {'capabilities': {'alwaysMatch': caps}})
    driver.session = '/session/' + session['sessionId']
    driver.command('/timeouts', {'script': 15000, 'pageLoad': 20000})
    if browser == 'chromium':
        def worker_url():
            targets = driver.command('/goog/cdp/execute', {'cmd': 'Target.getTargets', 'params': {}})['targetInfos']
            return next((target['url'] for target in targets if target['type'] == 'service_worker'
                         and target['url'].startswith('chrome-extension://') and target['url'].endswith('/background.js')), None)
        origin = wait_for(worker_url, 'The packaged Chromium service worker did not start').rsplit('/', 1)[0]
    else:
        actual_id = driver.command('/moz/addon/install', {'path': str(archive), 'temporary': True})
        require(actual_id == expected_id, f'Wrong Firefox extension ID: {actual_id}')
        origin = 'moz-extension://' + extension_uuid
    return origin, session['capabilities']['browserVersion']


def launch_game(driver, origin, manifest):
    previous = set(driver.command('/window/handles'))
    driver.goto(origin + '/' + manifest['action']['default_popup'])
    game = wait_for(lambda: next(iter(set(driver.command('/window/handles')) - previous), None),
                    'The packaged extension action did not open a game tab')
    driver.switch(game)
    driver.wait('return location.pathname.endsWith("/game.html") && document.querySelectorAll(".team-entry").length === 2;',
                'The packaged game did not load with its default teams')
    require(driver.evaluate(f'return {API}.runtime.getManifest().version;') == manifest['version'],
            'The loaded extension version does not match the archive')
    return game


def wait_score(driver, score, index=0):
    driver.wait('return document.querySelectorAll(".score-value")[arguments[1]]?.textContent === arguments[0];',
                f'Team {index + 1} never displayed {score} points', str(score), index)


def wait_podium(driver, score):
    driver.wait('return location.pathname.endsWith("/podium.html") && '
                'document.querySelector(".rank-1 .podium-score")?.textContent === arguments[0];',
                f'The podium never displayed {score} points for first place', f'{score} points')


def score_and_finish(driver):
    driver.evaluate('document.querySelector(arguments[0]).focus();', PLUS)
    for score in (1, 2, 3):
        driver.space()
        wait_score(driver, score)
        require(driver.evaluate('return document.activeElement === document.querySelector(arguments[0]);', PLUS),
                'A confirmed score replaced the keyboard-focused score button')

    # Only interpose on the UI reply; successful changes still go through the actual packaged background and storage.
    driver.evaluate(f'''
      const runtime = {API}.runtime;
      const send = runtime.sendMessage.bind(runtime);
      window.sentScores = 0;
      const hold = new Promise(resolve => {{ window.releaseScore = resolve; }});
      runtime.sendMessage = async message => {{
        if (message.type === 'lets-game/update-score' && ++window.sentScores === 1) await hold;
        return send(message);
      }};
      const plus = document.querySelector(arguments[0]);
      for (let i = 0; i < 3; i += 1) plus.click();
      document.querySelector('#finishButton').click();
    ''', PLUS)
    driver.wait('return window.sentScores === 1 && document.querySelector("#finishButton").disabled;',
                'Finish did not wait for the pending score queue')
    require(driver.evaluate('return location.pathname.endsWith("/game.html");'), 'Finish navigated before writes completed')
    require(driver.state()['scores']['team-1'] == 3, 'Already confirmed scores should still be saved while the queue waits')
    driver.evaluate('window.releaseScore();')
    wait_podium(driver, 6)
    require(driver.state()['scores']['team-1'] == 6, 'The last three score changes were not all saved')
    driver.command('/refresh', {})
    wait_podium(driver, 6)


def replay(driver):
    before = driver.state()
    driver.evaluate('''
      window.allowReset = false;
      window.confirm = prompt => { window.resetPrompt = prompt; return window.allowReset; };
    ''')
    driver.click('#replayButton')
    require(driver.evaluate('return window.resetPrompt?.includes("reset all scores to zero");'),
            'Play again did not request confirmation')
    wait_podium(driver, 6)
    require(driver.state() == before, 'Cancelling Play again changed saved results')

    driver.evaluate(f'''
      const runtime = {API}.runtime;
      const send = runtime.sendMessage.bind(runtime);
      window.allowReset = true;
      let fail = true;
      runtime.sendMessage = async message => {{
        if (message.type === 'lets-game/start-new-game' && fail) {{
          fail = false;
          return {{ok: false, error: 'Simulated storage write failure'}};
        }}
        return send(message);
      }};
    ''')
    driver.click('#replayButton')
    driver.wait('return document.querySelector("#podiumStatus")?.dataset.type === "error" && !document.querySelector("#replayButton").disabled;',
                'A failed reset did not keep the podium open and offer a retry')
    require(driver.state() == before, 'A failed reset changed saved results')
    wait_podium(driver, 6)
    driver.click('#replayButton')
    wait_score(driver, 0)
    after = driver.state()
    require(after['teams'] == before['teams'] and after['teamsRevision'] == before['teamsRevision']
            and set(after['scores'].values()) == {0}, 'Replay did not exclusively reset scores')


def score_failures(driver):
    # The first write is rejected; the second is committed but its response is lost.
    driver.evaluate(f'''
      const runtime = {API}.runtime;
      const send = runtime.sendMessage.bind(runtime);
      let attempt = 0;
      runtime.sendMessage = async message => {{
        if (message.type === 'lets-game/update-score') {{
          attempt += 1;
          if (attempt === 1) return {{ok: false, error: 'Simulated storage write failure'}};
          if (attempt === 2) {{
            await send(message);
            throw new Error('Simulated lost reply after commit');
          }}
        }}
        return send(message);
      }};
      const plus = document.querySelector(arguments[0]);
      plus.click();
      plus.click();
      document.querySelector('#finishButton').click();
    ''', PLUS)
    driver.wait('return document.querySelector("#gameStatus")?.dataset.type === "error" && '
                '!document.querySelector("#reviewScores").disabled;', 'Score failures did not trigger corrective review')
    require(driver.evaluate('return location.pathname.endsWith("/game.html") && document.querySelector("#finishButton").disabled;'),
            'The game allowed a false final score after a write failure')
    require(driver.state()['scores']['team-1'] == 1, 'The game retried a delta or failed to continue the queue')
    wait_score(driver, 1)
    driver.click(PLUS)
    wait_score(driver, 2)
    driver.wait('return !document.querySelector("#reviewScores").disabled;', 'Score review did not become available')
    driver.click('#reviewScores')
    driver.wait('return !document.querySelector("#finishButton").disabled;', 'Checking corrected scores did not let the game finish')
    driver.click('#finishButton')
    wait_podium(driver, 2)


def change_name(driver, index, name):
    driver.evaluate('''
      const input = document.querySelectorAll('.team-name-input')[arguments[0]];
      input.value = arguments[1];
      input.dispatchEvent(new Event('input', {bubbles: true}));
    ''', index, name)


def team_settings(driver, origin, game, manifest):
    settings = origin + '/' + manifest['options_ui']['page']
    stale_tab = driver.new_tab(settings)
    driver.wait(SETTINGS_READY, 'Settings did not load from the packaged extension')
    change_name(driver, 0, 'Unsaved draft name')
    fresh_tab = driver.new_tab(settings)
    driver.wait(SETTINGS_READY, 'The second Settings tab did not load')

    driver.click('.suggestions-toggle')
    suggestions = driver.evaluate('return [...document.querySelectorAll(".team-name-suggestions:not([hidden]) button")].map(el => el.textContent);')
    require(suggestions and all(name not in suggestions for name in ('The Comets', 'The Foxes')),
            'The name picker offered a name already taken')
    driver.click('.suggestions-toggle')
    snapshot = driver.state()
    change_name(driver, 0, '  THE FOXES  ')
    driver.click('#saveButton')
    driver.wait('return document.querySelector("#saveStatus").textContent.includes("must be unique");',
                'A duplicate team name was not rejected with a useful error')
    require(driver.state() == snapshot, 'Saving a duplicate name changed storage')
    change_name(driver, 0, 'The Comets')

    selector = '.team-editor:first-child .logo-choice:nth-child(3)'
    driver.evaluate('document.querySelector(arguments[0]).focus();', selector)
    driver.space()
    require(driver.evaluate('''
      const choice = document.querySelector(arguments[0]);
      return document.activeElement === choice && choice.getAttribute('aria-pressed') === 'true' &&
        choice.textContent === document.querySelector('.editor-logo-preview').textContent;
    ''', selector), 'Selecting an emoji lost keyboard focus or failed to update the preview')

    driver.click('#addTeamButton')
    driver.click('.remove-team', 1)
    driver.click('#addTeamButton')
    names = driver.evaluate('return [...document.querySelectorAll(".team-name-input")].map(el => el.value);')
    require(len(names) == 3 and len({name.strip().lower() for name in names}) == 3,
            'Adding a team after a removal proposed a duplicate name')
    driver.click('#saveButton')
    driver.wait('return document.querySelector("#saveStatus").textContent === "Settings saved!";', 'Three new team settings did not save')
    updated = driver.state()
    require(updated['scores']['team-1'] == 2, 'Saving team settings did not preserve the score of a surviving team')

    driver.switch(game)
    driver.goto(origin + '/game.html')
    wait_score(driver, 2)
    for _ in range(3):
        driver.click(PLUS, 2)
    wait_score(driver, 3, 2)
    scored = driver.state()
    require(scored['teamsRevision'] == updated['teamsRevision'], 'Score-only changes advanced the team revision')
    driver.switch(fresh_tab)
    change_name(driver, 2, 'The Owls')
    driver.click('#saveButton')
    driver.wait('return document.querySelector("#saveStatus").textContent === "Settings saved!";',
                'Score-only changes invalidated a current team draft')
    saved = driver.state()
    require(saved['scores'] == scored['scores'] and saved['teams'][2]['name'] == 'The Owls',
            'A fresh team draft discarded newly saved scores')

    driver.switch(stale_tab)
    driver.click('#saveButton')
    driver.wait('return document.querySelector("#saveStatus").textContent.includes("Your draft is still here");',
                'A stale team draft did not report a conflict')
    require(driver.evaluate('return document.querySelector(".team-name-input").value === "Unsaved draft name" && '
                            'document.querySelector("#saveButton").disabled;'), 'The stale draft was overwritten or could still write')
    require(driver.state() == saved, 'The stale draft changed a newer team or its score')


def archive_manifest(browser, archive):
    source = json.loads((Path(__file__).resolve().parent.parent / 'manifest.json').read_text(encoding='utf-8'))
    with ZipFile(archive) as package:
        require(package.testzip() is None, 'The archive failed its integrity check')
        manifest = json.loads(package.read('manifest.json'))
        require(manifest['manifest_version'] == 3 and manifest['version'] == source['version'], 'Manifest version mismatch')
        expected = {'service_worker': 'background.js'} if browser == 'chromium' else {'scripts': ['core.js', 'background.js']}
        require(manifest['background'] == expected, f'Invalid {browser} background entry points')
        if browser == 'firefox':
            require(manifest['browser_specific_settings']['gecko']['id'] == source['browser_specific_settings']['gecko']['id'],
                    'The packaged Firefox extension changed ID')
        pages = {manifest['action']['default_popup'], manifest['options_ui']['page'], 'game.html', 'podium.html'}
        require(pages <= set(package.namelist()), 'The package is missing a UI entry point')
    return manifest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('browser', choices=['chromium', 'firefox'])
    parser.add_argument('archive', type=lambda value: Path(value).resolve())
    parser.add_argument('--binary', required=True, type=lambda value: str(Path(value).resolve()))
    parser.add_argument('--driver', required=True, type=lambda value: str(Path(value).resolve()))
    args = parser.parse_args()
    manifest = archive_manifest(args.browser, args.archive)
    with tempfile.TemporaryDirectory(prefix='lets-game-smoke-') as directory:
        work = Path(directory)
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            port = sock.getsockname()[1]
        driver = Driver(port)
        env = {**os.environ, 'NO_PROXY': 'localhost,127.0.0.1', 'no_proxy': 'localhost,127.0.0.1'}
        if args.browser == 'firefox':
            # Firefox otherwise blocks WebDriver from navigating to extension pages.
            driver_options = ['--host', '127.0.0.1', '--allow-system-access']
        else:
            driver_options = ['--allowed-ips=127.0.0.1']
        with (work / 'webdriver.log').open('w+') as log:
            process = subprocess.Popen([args.driver, f'--port={port}', *driver_options], stdout=log, stderr=log, env=env)
            try:
                def driver_ready():
                    require(process.poll() is None, 'WebDriver exited before starting')
                    try:
                        return driver.request('/status')['ready']
                    except URLError:
                        return False
                wait_for(driver_ready, 'WebDriver did not start')
                origin, version = start_browser(driver, args.browser, args.binary, args.archive, work, manifest)
                game = launch_game(driver, origin, manifest)
                score_and_finish(driver)
                replay(driver)
                score_failures(driver)
                team_settings(driver, origin, game, manifest)
                print(f'PASS {args.browser} {version}: {args.archive.name}; startup, queued scoring, replay, '
                      'score failure recovery, and concurrent team settings')
            except Exception:
                log.seek(0)
                print(log.read()[-8000:], flush=True)
                raise
            finally:
                try:
                    if driver.session:
                        driver.command('', method='DELETE')
                finally:
                    process.terminate()
                    try:
                        process.wait(timeout=5)
                    except subprocess.TimeoutExpired:
                        process.kill()
                        process.wait()


if __name__ == '__main__':
    main()
