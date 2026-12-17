"""Генерирует страницы коротких ссылок для QR: /<код>/index.html -> /?src=...&jk=...

Запуск из папки сайта:  python tools/make_short_links.py
Список кодов — tools/short_links.json. Старые сгенерированные папки, которых нет в списке, удаляются.
"""
import json
import pathlib
import re
import shutil
from html import escape
from urllib.parse import urlencode

ROOT = pathlib.Path(__file__).resolve().parent.parent
CFG = ROOT / "tools" / "short_links.json"
MARK = "<!-- vm-short-link -->"  # метка, по которой узнаём свои страницы

TEMPLATE = """<!DOCTYPE html>
{mark}
<html lang="ru"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Вежливые мастера × LALAPART</title>
<meta http-equiv="refresh" content="0;url={url}">
<script>location.replace({url_js} + location.hash);</script>
</head><body style="font-family:Arial,sans-serif;background:#082c25;color:#fffdf6;text-align:center;padding-top:30vh">
<a href="{url}" style="color:#efd095">Открыть сайт «Вежливые мастера»</a>
</body></html>
"""


def main():
    links = json.loads(CFG.read_text(encoding="utf-8"))["links"]
    # удалить свои старые папки
    for d in ROOT.iterdir():
        f = d / "index.html"
        if d.is_dir() and f.exists() and MARK in f.read_text(encoding="utf-8", errors="ignore") and d.name not in links:
            shutil.rmtree(d)
            print("удалено:", d.name)
    for code, params in links.items():
        if not re.fullmatch(r"[a-z0-9-]{1,20}", code):
            raise SystemExit(f"плохой код: {code}")
        if code in {"css", "js", "img", "tools", "backend"}:
            raise SystemExit(f"код совпадает со служебной папкой: {code}")
        url = "../?" + urlencode(params)
        d = ROOT / code
        d.mkdir(exist_ok=True)
        (d / "index.html").write_text(
            TEMPLATE.format(mark=MARK, url=escape(url), url_js=json.dumps(url)), encoding="utf-8"
        )
        print(f"/{code}  ->  {url}")


if __name__ == "__main__":
    main()
