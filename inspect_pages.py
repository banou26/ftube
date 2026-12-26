"""Web Inspector for a booted iPhone simulator, without Safari: writes what every page logs, and runs code in a page on command.

    python3 inspect_pages.py <folder> [device]

It speaks to the simulator's own inspector socket (RWI_LISTEN_SOCKET), one binary plist per message behind its length.
  <folder>/console.log   a line for every page that comes, goes or logs, frames inside it included
  <folder>/ask/<n>       {"page": "<part of the address>", "code": "...", "gesture": true, "frame": "<part of a frame's address>"}
  <folder>/told/<n>      what it came to, a promise waited for
"""
import json
import os
import plistlib
import select
import socket
import struct
import subprocess
import sys
import time
import uuid
from pathlib import Path

folder = Path(sys.argv[1])
device = sys.argv[2] if len(sys.argv) > 2 else 'booted'
for part in ('ask', 'told'):
    (folder / part).mkdir(parents=True, exist_ok=True)
asked = 1 + sum(name.isdigit() for name in os.listdir(folder / 'ask'))
log = open(folder / 'console.log', 'a', buffering=1)
raw = open(folder / 'raw.log', 'a', buffering=1)


def say(*words):
    line = time.strftime('%H:%M:%S ') + ' '.join(str(word) for word in words)
    print(line, flush=True)
    log.write(line + '\n')


path = os.environ.get('RWI_LISTEN_SOCKET') or subprocess.run(['xcrun', 'simctl', 'getenv', device, 'RWI_LISTEN_SOCKET'], capture_output=True, text=True).stdout.strip()
if not path:
    found = subprocess.run("lsof -aUc launchd_sim 2>/dev/null | grep -o '/[^ ]*webinspectord_sim.socket' | head -1", shell=True, capture_output=True, text=True).stdout.strip()
    path = found
say('socket', path or 'NONE')
sock = socket.socket(socket.AF_UNIX)
sock.connect(path)
me = str(uuid.uuid4()).upper()


def send(selector, **argument):
    data = plistlib.dumps({'__selector': selector, '__argument': {'WIRConnectionIdentifierKey': me, **argument}}, fmt=plistlib.FMT_BINARY)
    sock.sendall(struct.pack('>I', len(data)) + data)


class Page:
    def __init__(self, app, key, listing):
        self.app, self.key, self.listing = app, key, listing
        self.sender = str(uuid.uuid4()).upper()
        self.target = None
        self.next = 1
        self.waiting = {}
        self.contexts = {}
        self.frames = {}
        self.held = b''
        self.fresh = time.time()

    @property
    def url(self):
        return self.listing.get('WIRURLKey', '')

    def name(self):
        return f"{self.app}/{self.key} {self.url[:110]}"

    # also where its process was put in another's place, whose targets it never hears of
    def attach(self):
        self.sender, self.target, self.waiting, self.held = str(uuid.uuid4()).upper(), None, {}, b''
        send('_rpc_forwardSocketSetup:', WIRApplicationIdentifierKey=self.app, WIRPageIdentifierKey=self.key, WIRSenderKey=self.sender, WIRAutomaticallyPause=False)

    def raw(self, message):
        send('_rpc_forwardSocketData:', WIRApplicationIdentifierKey=self.app, WIRPageIdentifierKey=self.key, WIRSenderKey=self.sender, WIRSocketDataKey=json.dumps(message).encode())

    def call(self, method, params=None, then=None):
        number, self.next = self.next, self.next + 1
        if then:
            self.waiting[number] = then
        message = {'id': number, 'method': method, 'params': params or {}}
        if self.target is None:
            self.raw(message)
        else:
            outer, self.next = self.next, self.next + 1
            self.raw({'id': outer, 'method': 'Target.sendMessageToTarget', 'params': {'targetId': self.target, 'message': json.dumps(message)}})

    def begin(self):
        self.contexts, self.frames = {}, {}
        for method in ('Inspector.enable', 'Page.enable', 'Runtime.enable', 'Console.enable'):
            self.call(method)
        early = folder / 'early.js'
        if early.exists():
            self.call('Page.setBootstrapScript', {'source': early.read_text()}, lambda answer: say('early script', json.dumps(answer)[:200]))
        self.call('Inspector.initialized')
        self.call('Page.getResourceTree', then=lambda answer: self.tree((answer.get('result') or {}).get('frameTree')))

    def tree(self, node):
        if not node:
            return
        frame = node.get('frame', {})
        self.frames[frame.get('id')] = frame.get('url', '')
        for child in node.get('childFrames', []):
            self.tree(child)

    def heard(self, message):
        method, params = message.get('method'), message.get('params', {})
        if method == 'Target.targetCreated':
            info = params.get('targetInfo', {})
            if info.get('type') in (None, 'page', 'service-worker', 'worker', 'frame') and not info.get('isProvisional') and info.get('type') != 'frame':
                self.target = info.get('targetId')
                self.begin()
        elif method == 'Target.didCommitProvisionalTarget':
            self.target = params.get('newTargetId')
            self.begin()
        elif method == 'Target.dispatchMessageFromTarget':
            self.heard(json.loads(params['message']))
        elif method == 'Console.messageAdded':
            entry = params.get('message', {})
            values = [str(part.get('value', part.get('description', part.get('type')))) for part in entry.get('parameters', [])]
            say(f"[{entry.get('level')}] {self.app}/{self.key}", entry.get('text') if not values else ' '.join(values), '|', (entry.get('url') or '')[:140])
        elif method == 'Runtime.executionContextCreated':
            context = params['context']
            self.contexts[context['id']] = context
        elif method == 'Page.frameNavigated':
            frame = params['frame']
            self.frames[frame['id']] = frame.get('url', '')
            self.contexts = {key: value for key, value in self.contexts.items() if value.get('frameId') != frame['id']}
            say('at', self.app, self.key, 'frame', frame.get('url', '')[:200])
        elif method == 'Page.frameDetached':
            self.frames.pop(params.get('frameId'), None)
        elif 'id' in message:
            then = self.waiting.pop(message['id'], None)
            if then:
                then(message)

    def ask(self, code, gesture, frame, then):
        params = {'expression': code, 'returnByValue': True, 'emulateUserGesture': bool(gesture), 'includeCommandLineAPI': False}
        if frame:
            ids = [key for key, value in self.contexts.items() if frame in self.frames.get(value.get('frameId'), '') and value.get('type', 'normal') == 'normal']
            if not ids:
                return then({'error': f'no frame like {frame}', 'frames': self.frames})
            params['contextId'] = ids[-1]
        self.call('Runtime.evaluate', params, then)


pages = {}
apps = {}


def listing(app, pages_now):
    seen = set()
    for number, entry in (pages_now or {}).items():
        key = entry.get('WIRPageIdentifierKey', number)
        seen.add((app, key))
        page = pages.get((app, key))
        if page is None:
            page = pages[(app, key)] = Page(app, key, entry)
            say('page', page.name(), entry.get('WIRTypeKey'), repr(entry.get('WIRTitleKey', ''))[:80])
            page.attach()
        elif page.url != entry.get('WIRURLKey', ''):
            page.listing = entry
            say('page moved', page.name())
        else:
            page.listing = entry
    for known in [known for known in pages if known[0] == app and known not in seen]:
        say('page gone', pages.pop(known).name())


def application(entry):
    app = entry['WIRApplicationIdentifierKey']
    if app not in apps:
        apps[app] = entry
        say('app', app, entry.get('WIRApplicationBundleIdentifierKey'), entry.get('WIRApplicationNameKey'), 'host', entry.get('WIRHostApplicationIdentifierKey'))
    send('_rpc_forwardGetListing:', WIRApplicationIdentifierKey=app)


partial = b''


def take(message):
    global partial
    if 'WIRPartialMessageKey' in message:
        partial += message['WIRPartialMessageKey']
        return
    if 'WIRFinalMessageKey' in message:
        message, partial = plistlib.loads(partial + message['WIRFinalMessageKey']), b''
    selector, argument = message.get('__selector'), message.get('__argument', {})
    raw.write(time.strftime('%H:%M:%S ') + str(selector) + ' ' + repr(argument)[:4000] + '\n')
    if selector == '_rpc_reportConnectedApplicationList:':
        for entry in argument.get('WIRApplicationDictionaryKey', {}).values():
            application(entry)
    elif selector in ('_rpc_applicationConnected:', '_rpc_applicationUpdated:'):
        application(argument)
    elif selector == '_rpc_applicationDisconnected:':
        app = argument.get('WIRApplicationIdentifierKey')
        listing(app, {})
        say('app gone', app, apps.pop(app, {}).get('WIRApplicationBundleIdentifierKey'))
    elif selector == '_rpc_applicationSentListing:':
        listing(argument['WIRApplicationIdentifierKey'], argument.get('WIRListingKey'))
    elif selector == '_rpc_applicationSentData:':
        for page in list(pages.values()):
            if page.sender == argument.get('WIRDestinationKey'):
                page.held += argument.get('WIRMessageDataKey', b'')
                if argument.get('WIRMessageDataTypeKey', 'WIRMessageDataTypeFull') == 'WIRMessageDataTypeChunk':
                    return
                data, page.held = page.held, b''
                page.heard(json.loads(data))


unanswered = {}  # number: (page, how to ask, since)


def questions():
    global asked
    now = time.time()
    for number, (page, again, since) in list(unanswered.items()):
        if now - since > 60:
            del unanswered[number]
        elif now - since > 15 and now - page.fresh > 25:
            page.fresh = now
            say('asks again after no answer', page.name())
            page.attach()
            again_ = [again]
            held.append((now + 4, lambda: [one() for one in again_]))
    for item in list(held):
        if time.time() > item[0]:
            held.remove(item)
            item[1]()
    while True:
        file = folder / 'ask' / str(asked)
        try:
            text = file.read_text()
        except OSError:
            return
        if not text.endswith('\n'):
            return
        number, asked = asked, asked + 1
        want = json.loads(text)

        def tell(answer, number=number):
            unanswered.pop(number, None)
            result = (answer.get('result') or {}).get('result', {})
            (folder / 'told' / str(number)).write_text(json.dumps(answer if 'error' in answer or not result else result.get('value', result), indent=1) + '\n')

        fits = [page for page in pages.values() if want['page'] in f'{page.app}/{page.key} {page.url}']
        if not fits:
            tell({'error': f"no page like {want['page']}", 'pages': [page.name() for page in pages.values()]})
        else:
            page = fits[-1]
            again = lambda page=page, want=want, tell=tell: page.ask(want['code'], want.get('gesture'), want.get('frame'), tell)
            unanswered[number] = (page, again, time.time())
            again()


held = []
send('_rpc_reportIdentifier:')
send('_rpc_getConnectedApplications:')
buffer, beat = b'', time.time()
while True:
    ready, _, _ = select.select([sock], [], [], 0.2)
    if ready:
        chunk = sock.recv(1 << 20)
        if not chunk:
            say('the inspector closed')
            break
        buffer += chunk
        while len(buffer) >= 4 and len(buffer) >= 4 + struct.unpack('>I', buffer[:4])[0]:
            size = struct.unpack('>I', buffer[:4])[0]
            data, buffer = buffer[4:4 + size], buffer[4 + size:]
            try:
                take(plistlib.loads(data))
            except Exception as error:  # one message it does not understand ends nothing
                say('could not take a message:', repr(error)[:300])
    questions()
    if time.time() - beat > 5:  # a page that came without a word is found by asking again
        beat = time.time()
        for app in list(apps):
            send('_rpc_forwardGetListing:', WIRApplicationIdentifierKey=app)
