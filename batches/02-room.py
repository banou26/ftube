light(); clean()
FIELD = '(o => { const r = o.getBoundingClientRect(), v = document.querySelector("[data-player-root]")?.getBoundingClientRect(); return { field: [r.top, r.bottom, r.left, r.width].map(Math.round), what: o.placeholder || o.ariaLabel, font: getComputedStyle(o).fontSize, window: innerHeight, seen: Math.round(visualViewport.height), from: Math.round(visualViewport.offsetTop), scale: visualViewport.scale, keyboard: document.documentElement.hasAttribute("data-phone-keyboard"), video: v && [v.top, v.bottom].map(Math.round), panel: (p => p && [p.top, p.bottom, p.left, p.width].map(Math.round))(document.querySelector("[data-party-chat-root] .panel")?.getBoundingClientRect()) } })(document.activeElement)'
@step('a video')
def _(): enter(HOME + '/watch?v=aqz-KE-bpKQ'); app(); plays(90); still(); see('watch')
@step('a room')
def _(): tap('Watch together'); time.sleep(1); tap('Start a room'); time.sleep(6); see('room')
@step('chat opened')
def _(): hand('xy 0.5 0.8', quiet=True); time.sleep(6); tap('chat', css='[data-party-chat-root] button'); time.sleep(1.5); see('chat')
@step('the message field')
def _(): tap('Message', css='[data-party-chat-root] input'); time.sleep(3); see('typing'); say(js(FIELD))
@step('typed and sent')
def _(): hand('type hello from the sofa'); time.sleep(1.5); shot('typed'); hand('type \\n'); time.sleep(2); see('sent'); say(js(FIELD))
@step('sideways while typing')
def _(): turn('left'); time.sleep(2); see('sideways'); say(js(FIELD)); 
@step('the field sideways')
def _():
    tap('Message', css='[data-party-chat-root] input'); time.sleep(3); see('typing'); say(js(FIELD)); shot('typing sideways'); hand('type again'); time.sleep(1); hand('type \\n'); time.sleep(1.5); see('sent')
@step('the keyboard put away')
def _(): say(hand('dump', quiet=True).count("'Hide keyboard'")); hand('tap Hide keyboard'); time.sleep(2); see('away'); turn('up'); see('upright')
