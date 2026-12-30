# PageStudio — Local-First Editorial Document Studio & Universal AI Agent Kit

**PageStudio** یک استودیوی کامل و **۱۰۰٪ آفلاین (بدون نیاز به کلید API هوش مصنوعی یا سرویس پولی)** برای صفحه‌آرایی حرفه‌ای، بازسازی صفحات PDF/مجله و تولید هم‌زمان **PDF چاپی**، **فایل لایه‌دار قابل ویرایش در Adobe Illustrator (`.svg`)** و **پروژه قابل ویرایش `.pagesstudio`** است — به‌همراه یک **کیت آماده کم‌توکن (`page_reconstructor/`) و مسترپرامپت استاندارد (`AGENTS.md` و `page_reconstructor/AI_MASTER_PROMPT.md`)** که **همه ایجنت‌های هوش مصنوعی** (Antigravity، Claude Code، Cursor، Codex، Windsurf و...) می‌توانند مستقیماً از آن استفاده کنند.

> **English Summary:** A 100% local-first, zero-external-API document & magazine layout studio (React + TypeScript + Python/FastAPI + PyMuPDF + Chromium) bundled with a low-token **Universal AI Agent Reconstruction Kit** (`page_reconstructor/`) that converts PDF pages into print-grade vector PDFs, **Adobe Illustrator-ready layered `.svg` files** (with real editable `<text>`/`<tspan>`, vector paths, lossless charts/images, and bundled SIL-OFL editorial `.ttf` fonts), and editable `.pagesstudio` archives.

---

## قابلیت‌های کلیدی (Key Features)

- **صفر وابستگی به APIهای پولی یا ابری:** تمام پردازش‌ها (تحلیل OpenCV، کرومیوم محلی، PyMuPDF، تولید PDF و SVG لایه‌دار) روی سیستم خودتان با هزینه صفر اجرا می‌شود.
- **خروجی هم‌زمان ۳ فرمت کاملاً قابل ویرایش (با `0` توکن اضافه):**
  1. **PDF چاپی برداری (`_HD.pdf`)**: متن انتخاب‌پذیر، فونت‌های Embed شده، ابعاد میلی‌متری دقیق.
  2. **فایل لایه‌دار مخصوص Adobe Illustrator (`_Illustrator.svg` / `.zip`)**: لایه‌های منظم (`Layer_Background`، `Layer_Shapes_and_Panels`، `Layer_Images_and_Charts`، `Layer_Vector_Graphics`، `Layer_Typography`)، آیکون‌های برداری واقعی، تصاویر با کیفیت اصلی و فایل‌های فونت `.ttf` همراه بسته.
  3. **پروژه بومی `.pagesstudio`**: قابل بازگشایی و ویرایش مجدد در محیط گرافیکی PageStudio.
- **تایپوگرافی واقعی چاپی و پشتیبانی کامل فارسی (RTL) و انگلیسی (LTR):**
  - فونت‌های متن‌باز چاپی همراه پروژه (`backend/assets/fonts/`): **Adobe `Source Sans 3`**، **`Jost`**، **Adobe `Source Serif 4`**، **`Vazirmatn`** (فارسی با پشتیبانی کامل نیم‌فاصله) و **`Inter`**.
- **کیت کم‌توکن برای تمام ایجنت‌های هوش مصنوعی (`page_reconstructor/`):**
  - `analyze_page.py` (`0` توکن): استخراج خودکار ابعاد، ستون‌ها، حاشیه‌ها، کد رنگ‌های Hex و تایل‌های زوم‌شده.
  - `render_page.py --auto-fit` (`0` توکن): رندر PDF + SVG لایه‌دار Illustrator + رفع خودکار سرریز متن در کرومیوم بدون رفت‌وبرگشت‌های پرهزینه با مدل.
- **ویرایشگر تحت وب کامل (شبیه ترکیب Canva و InDesign):**
  - ورود PDF، DOCX، تصاویر (JPG/PNG/WebP) و TXT، ویرایش مستقیم متن روی بوم، مدیریت صفحات و لایه‌ها، Undo/Redo، ذخیره خودکار، حالت روشن/تاریک و دوزبانه فارسی/انگلیسی.

---

## پیش‌نیازها (Prerequisites)

- **Python 3.11+**
- **Node.js 20+**
- **Google Chrome** یا **Microsoft Edge** (به‌صورت محلی و خودکار توسط Playwright برای رندر چاپی و اندازه‌گیری خطوط استفاده می‌شود)
- *(اختیاری)* Microsoft Word یا LibreOffice برای تبدیل DOCX و Tesseract OCR (`fas+eng`) برای OCR محلی

---

## نصب و راه‌اندازی سریع (Quick Start)

### روش ۱ — ویندوز (PowerShell)
```powershell
git clone https://github.com/amirhs83/pagestudio-agent-kit.git
cd pagestudio-agent-kit
.\start.ps1
```
*(این دستور به‌صورت خودکار محیط مجازی پایتون و پکیج‌های فرانت‌اند را نصب کرده و PageStudio را روی `http://localhost:5173` و بک‌اند را روی `http://127.0.0.1:8765` اجرا می‌کند.)*

### روش ۲ — مک و لینوکس (macOS / Linux)
```bash
git clone https://github.com/amirhs83/pagestudio-agent-kit.git
cd pagestudio-agent-kit
chmod +x setup.sh
./setup.sh
```

### نصب فقط موتور پایتون (برای استفاده صرفاً از طریق ایجنت بدون UI)
```powershell
# Windows
python -m venv backend\.venv
backend\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt

# macOS / Linux
python3 -m venv backend/.venv
backend/.venv/bin/python -m pip install -r backend/requirements.txt
```

---

## طریقه استفاده توسط ایجنت‌های هوش مصنوعی (How Any AI Agent Uses This)

کافی است این مخزن را در هر ایجنتی (**Antigravity، Claude Code، Cursor، Codex، Windsurf، Gemini CLI**) باز کنید. فایل [`AGENTS.md`](AGENTS.md) در ریشه پروژه به‌صورت خودکار توسط ایجنت‌ها شناسایی می‌شود و مسترپرامپت کامل در [`page_reconstructor/AI_MASTER_PROMPT.md`](page_reconstructor/AI_MASTER_PROMPT.md) قرار دارد.

### پرامپت آماده برای بازسازی دقیق ۱ به ۱ یک صفحه PDF (فارسی)
```text
طبق دستورالعمل فایل page_reconstructor/AI_MASTER_PROMPT.md
صفحه 6 از فایل "مسیر/فایل/شما.pdf" رو با بالاترین کیفیت برداری و بدون هیچ تغییری بازسازی کن
و هر سه خروجی PDF چاپی، فایل لایه‌دار Adobe Illustrator (SVG) و پروژه PageStudio رو تحویل بده.
```

### پرامپت آماده برای انتقال مطالب یک PDF به قالب مجله‌ای (Redesign)
```text
طبق دستورالعمل فایل page_reconstructor/AI_MASTER_PROMPT.md (بخش Workflow B)
مطالب و نمودارهای صفحات 8 تا 10 فایل "source.pdf" رو بدون حذف متن و بدون المان‌های مصنوعی هوش‌مصنوعی‌طور،
با تایپوگرافی چاپی (Source Sans 3 + Jost) در قالب مجله ۲ صفحه‌ای طراحی کن و خروجی PDF + بسته لایه‌دار Illustrator تحویل بده.
```

### English Copy-Paste Prompt for Any Coding Agent
```text
Follow page_reconstructor/AI_MASTER_PROMPT.md strictly.
Reconstruct page 6 of "/path/to/document.pdf" at print-grade vector quality with zero content changes,
and deliver the print PDF, Adobe Illustrator layered SVG (+ fonts), and editable .pagesstudio project.
```

---

## طریقه ویرایش خروجی در Adobe Illustrator

1. ابتدا پوشه `fonts/` کنار فایل‌های `.svg` (یا داخل فایل `.zip` خروجی) را باز کنید، همه فایل‌های `.ttf` را انتخاب کرده و **راست‌کلیک ← Install** بزنید (فقط یک بار لازم است).
2. هر فایل `Page_01.svg` / `*_Illustrator.svg` را در **Adobe Illustrator** با **File → Open** باز کنید.
3. از منوی **Window → Layers** لایه‌های جداگانه را ببینید:
   - `Layer_Background` (پس‌زمینه کاغذ)
   - `Layer_Shapes_and_Panels` (باکس‌ها و خطوط)
   - `Layer_Images_and_Charts` (عکس‌ها و نمودارها — با یک کلیک از پنل Links قابل جایگزینی با **Relink**)
   - `Layer_Vector_Graphics` (آیکون‌ها، نوارها و وکتورهای مستقل)
   - `Layer_Typography` (متن‌های کاملاً قابل تایپ و ویرایش)
4. پس از ویرایش می‌توانید مستقیم با **File → Save As → `.ai`** ذخیره کنید.

---

## اجرای تست‌های خودکار (Automated Tests)

```powershell
# اجرا روی ویندوز، مک و لینوکس (شامل تست بک‌اند، خروجی PDF، خروجی Illustrator SVG، تایپ‌چک و Vitest)
node scripts/run-tests.mjs
```

---

## ساختار مخزن (Repository Structure)

```text
├── AGENTS.md                        # راهنمای خودکار برای همه ایجنت‌های هوش مصنوعی
├── README.md                        # مستندات کامل دوزبانه (فارسی + انگلیسی)
├── start.ps1 / setup.sh             # اجرا و نصب تک‌دستوره (Windows / macOS & Linux)
├── page_reconstructor/              # کیت بازسازی کم‌توکن برای ایجنت‌ها
│   ├── AI_MASTER_PROMPT.md          # مسترپرامپت اصلی و استاندارد
│   ├── analyze_page.py              # تحلیلگر محلی ۰ توکن (OpenCV + PyMuPDF)
│   ├── render_page.py               # موتور رندر ۰ توکن (--auto-fit + PDF + Illustrator SVG)
│   ├── examples/                    # نمونه واقعی page_spec.json
│   └── templates/                   # قالب‌های برداری SVG قابل استفاده مجدد
├── backend/                         # سرویس محلی FastAPI + موتورهای PDF / Illustrator SVG / Import
│   ├── app/
│   │   ├── pdf_exporter.py          # خروجی PDF چاپی قطعی با کرومیوم محلی
│   │   ├── svg_exporter.py          # خروجی لایه‌دار Adobe Illustrator با اندازه‌گیری دقیق خطوط
│   │   ├── fonts_service.py         # مدیریت فونت‌های چاپی و بررسی لایسنس Embed
│   │   ├── importer.py              # ورود PDF / DOCX / Images / TXT / OCR محلی
│   │   └── storage.py               # ذخیره‌سازی محلی و بسته‌بندی .pagesstudio
│   └── assets/fonts/                # فونت‌های آفلاین SIL-OFL (Source Sans 3, Jost, Source Serif 4, Vazirmatn, Inter)
├── frontend/                        # استودیوی گرافیکی React 19 + TypeScript + Vite + Zustand
├── samples/generate_samples.py      # تولیدکننده خودکار فایل‌های نمونه تست
├── tests/                           # مجموعه تست‌های خودکار (pytest)
└── docs/ARCHITECTURE.md             # مستندات کامل معماری
```
