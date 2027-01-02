"""Offline Chromium regression for the question-composer drag handle."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import os

source = Path(__file__).resolve().parents[1].joinpath("src/browser-composer-resize.mjs").read_text().replace("export function", "function")
url = "https://chatgpt.com/c/6b0ec74e-de40-83eb-8de6-086941872515"
draft = "\n".join(f"Draft line {i}" for i in range(50))
html = """<!doctype html><style>
* { box-sizing: border-box; }
body { margin: 0; background: #101010; color: white; font: 16px monospace; }
main { height: 100vh; display: flex; flex-direction: column; }
article { flex: 1; min-height: 0; overflow: auto; }
form { margin: 0 24px 12px; }
[data-composer-surface-variant] { border: 1px solid white; padding: 10px; }
.attachment { height: 32px; }
.viewport { max-height: 100px; overflow-y: auto; }
#prompt-textarea { min-height: 60px; white-space: pre-wrap; line-height: 20px; outline: none; }
footer { height: 42px; display: flex; align-items: center; justify-content: flex-end; }
</style><main><article>Conversation</article><form data-chatgpt-composer>
<div data-composer-surface-variant><div class="attachment"><button type="button" aria-label="Remove attachment.txt">attachment.txt</button></div>
<div class="viewport"><div id="prompt-textarea" contenteditable="true" data-composer-markdown></div></div>
<footer><button type="button" aria-label="Send message">Send</button></footer>
</div></form></main>"""

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH", "/usr/bin/chromium"), headless=True, args=["--no-sandbox"])
    page = browser.new_page(viewport={"width":1000,"height":800})
    page.route("https://chatgpt.com/**", lambda route: route.fulfill(status=200, content_type="text/html", body=html))
    page.add_init_script(source + '\ninstallComposerResize("https://chatgpt.com");')
    page.goto(url)
    grip = page.get_by_role("button", name="Resize question composer")
    editor = page.locator("#prompt-textarea")
    text_view = page.locator(".viewport")
    surface = page.locator("[data-composer-surface-variant]")
    footer = page.locator("footer")
    def height(locator):
        return locator.bounding_box()["height"]
    def drag(delta):
        box = grip.bounding_box()
        x, y = box["x"]+box["width"]/2, box["y"]+box["height"]/2
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x, y+delta, steps=8)
        page.mouse.up()
    def near_height(target):
        page.wait_for_function("(target)=>Math.abs(document.querySelector('#prompt-textarea').getBoundingClientRect().height-target)<2",arg=target)

    assert grip.count() == 1
    editor.fill(draft)
    initial = height(text_view)
    assert 95 <= initial <= 105 and height(editor) > 500, (initial, height(editor))
    # Dragging the already-overflowing native draft starts at its visible height.
    old_bottom = surface.bounding_box()["y"]+height(surface)
    drag(-160)
    near_height(initial+160)
    expanded = height(editor)
    assert abs(surface.bounding_box()["y"]+height(surface)-old_bottom)<2
    assert editor.inner_text() == draft
    assert editor.evaluate("e=>e.scrollHeight>e.clientHeight")
    assert height(footer) == 42
    assert page.get_by_role("button", name="Remove attachment.txt").is_visible()
    assert page.get_by_role("button", name="Send message").is_visible()
    box = grip.bounding_box()
    assert abs(box["y"]+16-surface.bounding_box()["y"]) < 2
    drag(80)
    near_height(expanded-80)
    saved = height(editor)
    assert editor.inner_text() == draft
    page.reload()
    near_height(saved)
    # Framework replacing the entire native composer must not duplicate handles.
    page.evaluate("()=>{const f=document.querySelector('form'); f.replaceWith(f.cloneNode(true));}")
    near_height(saved)
    assert grip.count() == 1

    page.set_viewport_size({"width":1000,"height":320})
    page.wait_for_function("document.querySelector('[data-composer-surface-variant]').getBoundingClientRect().height <= 320*.70+2")
    page.set_viewport_size({"width":1000,"height":800})
    near_height(saved)
    # A new edit unlocks the drag height and grows naturally to the viewport cap.
    editor.fill(draft)
    page.wait_for_function("document.querySelector('#prompt-textarea').getBoundingClientRect().height > "+str(saved))
    grip.dblclick()
    page.wait_for_function("!document.querySelector('#prompt-textarea').hasAttribute('data-ctl-composer-resized')")
    assert page.evaluate("localStorage.getItem('chatgpt-ctl:composer-height-v2')") is None
    assert not text_view.evaluate("e=>e.hasAttribute('data-ctl-composer-resize-wrapper')")
    grip.focus()
    grip.press("ArrowUp")
    near_height(84)
    grip.press("Home")
    page.wait_for_function("!document.querySelector('#prompt-textarea').hasAttribute('data-ctl-composer-resized')")
    browser.close()
    print("composer resize Chromium fixture passed")
