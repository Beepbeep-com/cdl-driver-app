CDL-A Driver Application (Railway Ready)
========================================

Sadržaj paketa:
- package.json              -> Zero-dependency Node.js konfiguracija za Railway
- server.js                 -> Backend server (servira formu + šalje prijave na email/Google Sheet)
- public/index.html         -> Aplikaciona forma (EN/ES, praznični dizajn, snijeg, mobilni prikaz)
- google-apps-script/Code.gs -> Kod za Google Sheets + dizajniran HTML mejl preko tvog Gmail-a

Kratki koraci za postavljanje na Railway:
1. Otpakuj ovaj ZIP folder na računar.
2. Napravi novi privatni GitHub repozitorij i ubaci unutra sve fajlove
   (package.json, server.js, .gitignore, folder public/, folder google-apps-script/).
3. Na Railway napravi novi projekat -> Deploy from GitHub repo -> izaberi taj repozitorij.
4. U Railway servisu otvori Variables i dodaj:
   - APPS_SCRIPT_URL = tvoj /exec link iz Google Apps Script-a
   - COMPANY_NAME    = ime tvoje firme (opcionalno)
   - HOLIDAY_THEME   = true  (promijeni na false kad prođu praznici)
   (Alternativa umjesto Apps Script-a: RESEND_API_KEY, RESEND_FROM, RECIPIENT_EMAILS)
5. U Railway servisu otvori Settings -> Networking -> Generate Domain
   (ili poveži svoj custom domen).
6. Provjeri /health (npr. https://tvoj-link.up.railway.app/health) i pošalji jednu testnu prijavu!
