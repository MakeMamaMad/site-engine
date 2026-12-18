"""Funnel hooks in the four calculator pages (data-specavto-calc + report(ok)).

The behaviour of the counter script itself is covered by
tests/js/metrika_funnel.test.js (node --test).
"""
from __future__ import annotations

import re
import shutil
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
TOOLS = ROOT / "tools"
if str(TOOLS) not in sys.path:
    sys.path.insert(0, str(TOOLS))

import axle_calculator  # noqa: E402
import build_seo  # noqa: E402
import fuel_calculator  # noqa: E402
import load_distribution_calculator  # noqa: E402
import rto_calculator  # noqa: E402

BASE = "https://spec-avtoportal.ru"
NODE = shutil.which("node")

PAGES = {
    "axle": lambda: axle_calculator.render_axle_calculator_page(BASE, ""),
    "load_distribution": lambda: load_distribution_calculator.render_distribution_calculator_page(BASE, ""),
    "fuel": lambda: fuel_calculator.render_fuel_calculator_page(BASE, ""),
    "rto": lambda: rto_calculator.render_rto_calculator_page(BASE, ""),
}

# <script ... src="...metrika.js..."> — an actual script tag, not any text.
METRIKA_TAG_RE = re.compile(r"""<script\b[^>]*\bsrc\s*=\s*["']?[^"'\s>]*/metrika\.js(?:[?#][^"'\s>]*)?["']?[^>]*>""", re.I)
INLINE_SCRIPT_RE = re.compile(r"<script>(.*?)</script>", re.S)


def inline_js(page: str) -> str:
    scripts = INLINE_SCRIPT_RE.findall(page)
    assert len(scripts) == 1, len(scripts)
    return scripts[0]


def calc_body(js: str) -> str:
    start = js.index("function calc(){")
    end = js.index("\n  }\n", start)
    return js[start:end]


class MarkupTest(unittest.TestCase):
    def test_each_calculator_container_is_marked_once(self) -> None:
        for calc_id, render in PAGES.items():
            page = render()
            marks = re.findall(r'<section class="calc-card" id="[\w-]+" data-specavto-calc="([\w-]+)">', page)
            self.assertEqual(marks, [calc_id], calc_id)
            self.assertEqual(len(re.findall(r"data-specavto-calc=", page)), 1, calc_id)

    def test_controls_live_inside_the_marked_container(self) -> None:
        ids = {
            "axle": ["calc-road", "calc-kind", "calc-add", "calc-groups", "calc-verdict"],
            "load_distribution": ["calc-road", "d-kind", "t-rear", "dist-add", "f-wheelbase", "calc-verdict"],
            "fuel": ["f-km", "f-emptyL", "f-fullL", "f-price", "calc-verdict"],
            "rto": ["rto-hours", "rto-km", "rto-start", "rto-ext", "rto-verdict"],
        }
        for calc_id, render in PAGES.items():
            page = render()
            m = re.search(r'<section class="calc-card"[^>]*data-specavto-calc="%s">(.*?)\n        </section>' % calc_id, page, re.S)
            self.assertIsNotNone(m, calc_id)
            for el_id in ids[calc_id]:
                self.assertIn(f'id="{el_id}"', m.group(1), (calc_id, el_id))
            if calc_id in ("axle", "load_distribution"):
                self.assertIn("data-preset=", m.group(1))
            if calc_id == "rto":
                self.assertIn('data-mode="time"', m.group(1))


class ReportHookTest(unittest.TestCase):
    def test_report_is_guarded_and_uses_own_id(self) -> None:
        for calc_id, render in PAGES.items():
            js = inline_js(render())
            m = re.search(r"function report\(ok\)\{ try \{ const F = window\.SpecAvtoFunnel; "
                          r"if \(F && typeof F\.result === 'function'\) F\.result\('([\w-]+)', ok === true\); \} catch \(e\) \{\} \}", js)
            self.assertIsNotNone(m, calc_id)
            self.assertEqual(m.group(1), calc_id)
            # the calculator never starts the funnel on its own
            self.assertNotIn("SpecAvtoFunnel.start", js)
            self.assertNotIn("reachGoal", js)

    def test_every_calc_path_reports(self) -> None:
        for calc_id, render in PAGES.items():
            body = calc_body(inline_js(render()))
            # a top-level (4-space) report(...) call on the normal path of calc()
            self.assertRegex(body, r"\n    report\((?!false\))[^\n]+\);", calc_id)
            if calc_id == "axle":
                continue  # its returns are inside the per-group forEach callback
            for m in re.finditer(r"return;", body):
                self.assertTrue(body[: m.start()].rstrip().endswith("report(false);"), (calc_id, body[m.start() - 80 : m.end()]))

    def test_invalid_branches_report_false(self) -> None:
        dist = calc_body(inline_js(PAGES["load_distribution"]()))
        self.assertRegex(dist, r"'Заполните все поля\.'; report\(false\); return; \}")
        rto = calc_body(inline_js(PAGES["rto"]()))
        self.assertRegex(rto, r"if \(!isFinite\(drive\) \|\| drive <= 0 \|\| !isFinite\(start\)\) \{.*report\(false\); return; \}")
        self.assertRegex(rto, r"report\(!!p && .*p\.days > 0\);")

    def test_validity_rules_exist_per_calculator(self) -> None:
        axle = inline_js(PAGES["axle"]())
        self.assertIn("function resultOk(road, axles, missing, total, massLimit)", axle)
        self.assertIn("report(resultOk(road, axles, missing, total, massLimit));", axle)
        dist = inline_js(PAGES["load_distribution"]())
        self.assertIn("report(resultOk(cfg, truck, road, outside, mass, l, lim));", dist)
        fuel = inline_js(PAGES["fuel"]())
        self.assertIn("const REQUIRED = ['km','emptyL','fullL','price']", fuel)
        self.assertIn("report(resultOk(r));", fuel)

    def test_formulas_untouched(self) -> None:
        # The funnel hook must not change the engineering JS that other tests run.
        self.assertNotIn("report", load_distribution_calculator.DISTRIBUTION_JS)
        self.assertNotIn("report", fuel_calculator.FUEL_JS)
        self.assertNotIn("report", rto_calculator.PLANNER_JS)
        self.assertNotIn("SpecAvtoFunnel", load_distribution_calculator.DISTRIBUTION_JS + fuel_calculator.FUEL_JS + rto_calculator.PLANNER_JS)

    @unittest.skipUnless(NODE, "node is not installed")
    def test_page_scripts_parse(self) -> None:
        for calc_id, render in list(PAGES.items()) + [("axle-embed", lambda: axle_calculator.render_axle_embed_page(BASE))]:
            js = inline_js(render())
            res = subprocess.run(
                [NODE, "-e", "new Function(require('fs').readFileSync(0, 'utf8'))"],
                input=js, capture_output=True, text=True, encoding="utf-8",
            )
            self.assertEqual(res.returncode, 0, (calc_id, res.stderr[-500:]))


class EmbedTest(unittest.TestCase):
    def test_embed_page_has_no_counter_script_tag_of_its_own(self) -> None:
        page = axle_calculator.render_axle_embed_page(BASE)
        self.assertIsNone(METRIKA_TAG_RE.search(page))

    def test_site_injection_still_adds_exactly_one_tag_to_embed(self) -> None:
        # build_seo adds the counter to every HTML file, iframes included; the
        # funnel is switched off in the script itself by the /embed/ path.
        page = axle_calculator.render_axle_embed_page(BASE)
        injected = page.replace("</head>", f"  {build_seo.METRIKA_SCRIPT_TAG}\n</head>", 1)
        self.assertEqual(len(METRIKA_TAG_RE.findall(injected)), 1)
        self.assertTrue(axle_calculator.EMBED_PATH.startswith("/embed/"))

    def test_tag_regex_ignores_mentions_outside_script_src(self) -> None:
        text = '<script>// loaded later from /metrika.js\n</script><p>metrika.js</p><a href="/metrika.js">x</a>'
        self.assertIsNone(METRIKA_TAG_RE.search(text))
        self.assertIsNotNone(METRIKA_TAG_RE.search('<script defer src="/metrika.js?v=2"></script>'))
        self.assertIsNotNone(METRIKA_TAG_RE.search("<script src='https://spec-avtoportal.ru/metrika.js' defer></script>"))


class CounterScriptTest(unittest.TestCase):
    def test_existing_init_kept(self) -> None:
        src = (ROOT / "frontend" / "metrika.js").read_text(encoding="utf-8")
        self.assertRegex(src, r'ym\(106240080, "init", \{\s*clickmap: true,\s*trackLinks: true,\s*accurateTrackBounce: true\s*\}\);')
        self.assertIn('"https://mc.yandex.ru/metrika/tag.js"', src)
        self.assertIn("if (!window.__specavtoNoTrack) {", src)


if __name__ == "__main__":
    unittest.main()
