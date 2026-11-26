"""python test/e2e/browser_smoke.py URL [--browser path/to/chrome]"""
import argparse
import json
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright, expect

parser = argparse.ArgumentParser(description="在浏览器中回放全部固定首战样例")
parser.add_argument("url")
parser.add_argument("--browser", help="已有 Chromium、Chrome 或 Edge 的可执行文件")
args = parser.parse_args()
fixture = json.loads((Path(__file__).resolve().parents[2] / "fixtures/first-battle.json").read_text(encoding="utf-8"))
cards = {item["id"]: item["name"] for item in fixture["cards"]}
distances = {"near": "近距", "middle": "中距", "far": "远距"}

with sync_playwright() as driver:
    flags = ["--disable-crashpad-for-testing"] if sys.platform == "win32" else []
    with driver.chromium.launch(executable_path=args.browser, args=flags, timeout=20_000) as browser:
        for width, height in [(1366, 768), (390, 844)]:
            page = browser.new_page(viewport={"width": width, "height": height})
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.on("response", lambda response: errors.append(f"{response.status} {response.url}") if response.status >= 400 else None)
            page.goto(args.url, wait_until="networkidle")
            page.get_by_role("button", name="进入首战").click()
            assert page.locator(".figures img").evaluate_all("xs => xs.every(x => x.complete && x.naturalWidth > 0)")
            for route in fixture["routes"]:
                page.get_by_role("button", name="重试首战").click()
                for token in route["actions"]:
                    action, _, value = token.partition(":")
                    label = cards[value] if action == "play" else {"undo": "撤销上一步", "endTurn": "结束回合", "chooseStance": "选重劲"}[action]
                    page.get_by_role("button", name=label).click()
                expected = route["expected"]
                expect(page.locator("#player")).to_have_text(str(expected["playerHp"]))
                expect(page.locator("#enemy")).to_have_text(str(expected["enemyHp"]))
                expect(page.locator("#distance")).to_have_text(distances[expected["distance"]])
                if "rejection" in expected:
                    expect(page.get_by_role("status")).to_contain_text("距离不够")
                if expected.get("result") == "win":
                    expect(page.get_by_role("heading",name="首战告捷")).to_be_visible()
                assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
                print(f"{width}x{height} PASS {route['name']}")
            page.get_by_role("button",name="回到首页").click()
            expect(page.get_by_role("button",name="进入首战")).to_be_focused()
            assert not errors, errors
            page.close()
