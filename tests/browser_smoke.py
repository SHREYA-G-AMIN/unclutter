"""Chromium DOM integration regression checks (requires Python Playwright).
Run: python tests/browser_smoke.py
Chrome messaging/storage and Gemini are stubbed; real layout and DOM are used.
"""
from pathlib import Path
from playwright.sync_api import sync_playwright
import os
root=Path(__file__).resolve().parents[1]
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get("CHROMIUM"),args=["--no-sandbox"])
    page=browser.new_page()
    errors=[]
    page.on("pageerror",lambda e: errors.append(str(e)))
    page.set_content("""<html><head><title>Reading fixture</title></head><body style="filter:contrast(1.1)">
    <nav>Navigation and sidebar links</nav><main><h1>Short heading</h1>
    <p>This is a useful paragraph containing content for the reader.</p><p>Keep short facts.</p>
    <p style="display:none">HIDDEN_SECRET</p><p style="visibility:hidden">OTHER_SECRET</p>
    <table><tr><th>Price</th><td>42</td></tr></table><form><input value="PRIVATE_FORM"></form>
    <p>More explanation for the user to read at their own pace.</p></main><aside>Distraction</aside>
    </body></html>""")
    page.evaluate("""() => {
      window.listeners=[]; window.requests=[];
      window.chrome={runtime:{id:'test',onMessage:{addListener:f=>listeners.push(f)},sendMessage:(m,cb)=>requests.push({m,cb})},
      storage:{local:{get:(k,cb)=>cb({theme:'dark'}),set:()=>{}},onChanged:{addListener:()=>{}}}};
      window.dispatch=(m)=>{let r; for(const listener of listeners) listener(m,{id:'test'},x=>r=x);return r;};
    }""")
    page.add_style_tag(content="@keyframes fixture-motion { to { transform: translateX(1px); } } main { animation: fixture-motion 1s infinite; }")
    assert page.locator("main").evaluate("el=>getComputedStyle(el).animationName") == "fixture-motion"
    for f in ["content/content.css","content/ai.css"]:
        page.add_style_tag(path=str(root/f))
    for f in ["shared/core.js","content/content.js","content/ai.js"]:
        page.add_script_tag(path=str(root/f))
    source=page.evaluate("UnclutterCore.extract(document)")
    assert "Short heading" in source["text"] and "Keep short facts." in source["text"] and "Price 42" in source["text"], source
    for text in ["HIDDEN_SECRET","OTHER_SECRET","PRIVATE_FORM"]: assert text not in source["text"]
    assert not page.evaluate("dispatch({type:'GET_PAGE_STATE'}).aiConsent")
    # A stale checkbox value on ACTIVATE_MODE must not grant permission.
    page.evaluate("dispatch({type:'ACTIVATE_MODE',mode:'eyes-hurt',consent:true})")
    assert page.locator("#unclutter-ai-overlay").is_visible()
    # The source page remains visible through a lightly blurred, translucent
    # backdrop. The reader content itself must stay crisp in both themes.
    overlay = page.locator("#unclutter-ai-overlay")
    assert overlay.evaluate("el=>getComputedStyle(el).backdropFilter").startswith("blur(5px)")
    assert overlay.evaluate("el=>getComputedStyle(el).backgroundColor") == "rgba(8, 12, 10, 0.26)"
    assert page.locator(".unclutter-ai-panel").evaluate("el=>getComputedStyle(el).backgroundColor") == "rgb(30, 32, 30)"
    overlay.locator(".unclutter-ai-theme-toggle").click()
    page.wait_for_function("getComputedStyle(document.querySelector('#unclutter-ai-overlay')).backgroundColor === 'rgba(230, 238, 233, 0.18)'")
    page.wait_for_function("getComputedStyle(document.querySelector('.unclutter-ai-panel')).backgroundColor === 'rgb(247, 244, 237)'")
    overlay.locator(".unclutter-ai-theme-toggle").click()
    assert page.evaluate("requests.length") == 0
    assert page.evaluate("dispatch({type:'GET_PAGE_STATE'}).resultSource")=="local"
    assert len(page.evaluate("dispatch({type:'GET_READING_LAYERS'}).layers"))==3
    # Manipulate eye comfort slider directly because it lives behind the reader overlay.
    page.evaluate("""() => {let el=document.querySelector('#unclutter-dim-slider');el.value=30;el.dispatchEvent(new Event('input'))}""")
    assert "brightness" in page.evaluate("document.body.style.filter")
    page.evaluate("dispatch({type:'RESET'})")
    assert page.evaluate("document.body.style.filter")=="contrast(1.1)"
    assert not page.locator("#unclutter-ai-overlay").count()
    assert page.locator("nav").is_visible()
    assert page.evaluate("dispatch({type:'SET_AI_CONSENT',enabled:true,url:location.href}).ok")
    assert page.evaluate("requests.length")==0
    page.evaluate("dispatch({type:'ACTIVATE_MODE',mode:'overwhelmed'})")
    assert page.evaluate("requests.length")==1
    assert page.evaluate("!('url' in requests[0].m.payload)")
    # Host motion stays disabled, but the reader's loading feedback moves.
    assert page.locator("#unclutter-ai-overlay").get_attribute("aria-busy") == "true"
    assert page.locator(".unclutter-loading-track span").evaluate("el=>getComputedStyle(el).animationName") == "unclutter-progress"
    assert page.locator(".unclutter-loading-dots span").first.evaluate("el=>getComputedStyle(el).animationName") == "unclutter-breathe"
    assert page.locator("main").evaluate("el=>getComputedStyle(el).animationName") == "none"
    page.wait_for_function("document.querySelector('#unclutter-loading-elapsed').textContent !== '0s'")
    assert page.get_by_role("progressbar").get_attribute("aria-valuenow") is None
    page.emulate_media(reduced_motion="reduce")
    assert page.locator(".unclutter-loading-track span").evaluate("el=>getComputedStyle(el).animationName") == "none"
    assert page.locator(".unclutter-loading-dots span").first.evaluate("el=>getComputedStyle(el).animationName") == "none"
    page.emulate_media(reduced_motion="no-preference")
    page.locator(".unclutter-ai-close").click()
    page.evaluate("requests[0].cb({ok:false})")
    assert not page.locator("#unclutter-ai-overlay").count(), "Closed overlay must not reappear"
    assert page.evaluate("dispatch({type:'GET_PAGE_STATE'}).aiConsent")
    page.evaluate("dispatch({type:'ACTIVATE_MODE',mode:'overwhelmed'})")
    assert page.evaluate("dispatch({type:'SET_AI_CONSENT',enabled:false,url:location.href}).ok")
    assert not page.evaluate("dispatch({type:'GET_PAGE_STATE'}).aiConsent")
    page.evaluate("dispatch({type:'ACTIVATE_MODE',mode:'cant-focus'})")
    page.evaluate("requests[1].cb({ok:false})")
    assert page.evaluate("dispatch({type:'GET_PAGE_STATE'}).mode")=="cant-focus"
    assert page.evaluate("dispatch({type:'GET_PAGE_STATE'}).metrics.before.score")>=0
    # Selection mode preserves original text instead of summarizing, including
    # markup-shaped text. A queued AI callback must not replace the new reader.
    assert page.evaluate("dispatch({type:'SET_AI_CONSENT',enabled:true,url:location.href}).ok")
    page.evaluate("dispatch({type:'ACTIVATE_MODE',mode:'overwhelmed'})")
    passage="<img src=x onerror=alert(1)> Original text.\n\n" + ("Preserve every word. " * 75) + "🐦"
    assert page.evaluate("(text)=>dispatch({type:'FOCUS_SELECTION',text}).ok",passage)
    assert page.locator(".unclutter-selection-passage").text_content()==passage
    assert not page.locator(".unclutter-selection-passage img").count()
    assert page.evaluate("dispatch({type:'GET_PAGE_STATE'}).resultSource")=="selection"
    assert page.evaluate("dispatch({type:'GET_PAGE_STATE'}).metrics.before") is None
    assert page.evaluate("dispatch({type:'GET_READING_LAYERS'}).layers")==[]
    assert page.evaluate("requests.length")==3
    page.evaluate("requests[2].cb({ok:false})")
    assert page.locator(".unclutter-selection-passage").text_content()==passage
    page.evaluate("()=>{const slider=document.querySelector('#unclutter-selection-size');slider.value=26;slider.dispatchEvent(new Event('input'))}")
    assert page.locator("#unclutter-selection-size-value").text_content()=="26 px"
    assert page.locator(".unclutter-selection-passage").evaluate("el=>getComputedStyle(el).fontSize")=="26px"
    page.keyboard.press("Escape")
    assert not page.locator("#unclutter-ai-overlay").count()
    assert page.locator("nav").is_visible()
    assert page.evaluate("dispatch({type:'GET_PAGE_STATE'}).aiConsent")
    page.evaluate("location.hash='different-page'")
    assert not page.evaluate("dispatch({type:'GET_PAGE_STATE'}).aiConsent")
    page.evaluate("location.hash=''")
    assert not page.evaluate("dispatch({type:'GET_PAGE_STATE'}).aiConsent")
    page.evaluate("dispatch({type:'ACTIVATE_MODE',mode:'overwhelmed'})")
    assert page.evaluate("requests.length")==3
    assert not errors, errors
    print("Chromium DOM integration: extraction, consent, local fallback, metrics, reset, stale response handling and Focus Selection passed")
    browser.close()
