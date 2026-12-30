# کیت بازسازی صفحات مجله و PDF با کمترین توکن (`page_reconstructor`)

این پوشه کل سیستم بازسازی صفحه‌به‌صفحه با کیفیت برداری چاپی را طوری بسته‌بندی کرده است که **هر ایجنت هوش مصنوعی** (Antigravity، Claude Code، Cursor، Codex، Windsurf و حتی مدل‌های اقتصادی مثل Gemini Flash) فقط با خواندن فایل `AI_MASTER_PROMPT.md` و دریافت مسیر PDF، کل کار را خودکار، دقیق و با کمترین مصرف توکن انجام دهد و هم‌زمان خروجی‌های زیر را تحویل دهد:

1. **PDF برداری چاپی** (`outputs/<id>_HD.pdf`) با متن انتخاب‌پذیر و فونت‌های چاپی Embed شده
2. **فایل لایه‌دار Adobe Illustrator** (`outputs/<id>_Illustrator.svg` + `outputs/fonts/*.ttf`) با لایه‌های مجزا برای متن، تصاویر/نمودارها و آیکون‌های برداری (`0` توکن اضافه!)
3. **پروژه قابل ویرایش PageStudio** (`outputs/<id>_HD.pagesstudio`)

---

## محتویات این پوشه

- `AI_MASTER_PROMPT.md` — **مسترپرامپت آماده و استاندارد** برای همه ایجنت‌های هوش مصنوعی
- `analyze_page.py` — **تحلیلگر محلی (`0` توکن)**: تشخیص برداری/اسکن بودن صفحه، برش تایل‌های خوانا برای متن ریز، اندازه‌گیری میلی‌متری ستون‌ها و رنگ‌های دقیق Hex با OpenCV
- `render_page.py` — **موتور رندر، خروجی Illustrator و اصلاح خودکار (`0` توکن)**: تبدیل `page_spec.json` به PDF چاپی + فایل لایه‌دار `.svg` برای Illustrator + پروژه `.pagesstudio` + **`--auto-fit` خودکار** برای رفع سرریز متن در کرومیوم + تصویر مقایسه `compare_page_1.png`
- `examples/the_week_page6_spec.json` — نمونه واقعی کامل برای الگوبرداری ایجنت
- `templates/` — فایل‌های SVG برداری آماده و قابل استفاده مجدد

---

## طریقه استفاده در هر چت جدید (فقط ۲ خط!)

کافی است این مخزن را روی سیستم کلون کنید، در ایجنت دلخواه خود باز کنید و دقیقاً این دستور را بدهید:

```text
طبق دستورالعمل فایل page_reconstructor/AI_MASTER_PROMPT.md
صفحه <شماره صفحه> از فایل <مسیر فایل PDF> رو با بالاترین کیفیت، بدون هیچ تغییری و همراه با خروجی قابل ویرایش Illustrator بازسازی کن.
```

---

## اجرای دستی ابزارها (در صورت نیاز)

### Windows (PowerShell)
```powershell
# ۱. تحلیل محلی صفحه (۰ توکن)
backend\.venv\Scripts\python.exe page_reconstructor\analyze_page.py --pdf "path\to\file.pdf" --page 6 --out "page_reconstructor\work\p6"

# ۲. رندر از روی JSON با --auto-fit + خروجی PDF، فایل Illustrator SVG و پروژه PageStudio
backend\.venv\Scripts\python.exe page_reconstructor\render_page.py --spec "page_reconstructor\examples\the_week_page6_spec.json" --work "page_reconstructor\work\p6" --out "outputs" --auto-fit
```

### macOS / Linux
```bash
backend/.venv/bin/python page_reconstructor/analyze_page.py --pdf "/path/to/file.pdf" --page 6 --out "page_reconstructor/work/p6"
backend/.venv/bin/python page_reconstructor/render_page.py --spec "page_reconstructor/examples/the_week_page6_spec.json" --work "page_reconstructor/work/p6" --out "outputs" --auto-fit
```
