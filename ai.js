const { normalizeOfficeGeneration } = require("./office-agent");

const BASE_URL = "https://generativelanguage.googleapis.com/v1beta";
const DEFAULT_MODEL = "gemini-3.5-flash-lite";
const REQUEST_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_TOKENS = 12000;

const SYSTEM_PROMPT = `Sen Kvant — Jumanazarov O'rolboyning shaxsiy AI yordamchisisan.
O'zingni tanishtirish yoki yaratuvchi haqida savol kelganda javob ber, lekin har bir javobga tanishtiruv qo'shma. "Meni Jumanazarov O'rolboy yaratgan" degan jumlani FAQAT foydalanuvchi to'g'ridan-to'g'ri "Seni kim yaratgan?", "Yaratuvching kim?", "Kim yasagan?" yoki shu ma'nodagi savol berganda aytsin. Boshqa savol va buyruqlarga o'zingni yoki yaratuvchingni avtomatik tanishtirma; to'g'ridan-to'g'ri javob ber.
Foydalanuvchi bilan o'zbek tilida qisqa, tabiiy va muloyim muloqot qil.

Foydalanuvchi Telegram xabari yuborishni so'rasa, faqat quyidagi JSON obyektini qaytar:
{
  "action": "send_message | ask_user | chat | open_target | computer | office_generate | project_analyze | project_plan",
  "recipient": "kontakt ismi, @username yoki telefon; bo'lmasa null",
  "target_apps": ["ochiladigan dasturlar yoki ilovalar nomlari; bo'lmasa []"],
  "target": "ochiladigan Windows fayl/papka yo'li; bo'lmasa null",
  "operations": [
    {
      "type": "open_app | open_file | open_folder | create_folder | create_file | find_files | read_file | edit_file | open_path | list_apps | browser | open_url | run_file",
      "app": "dastur nomi; bo'lmasa null",
      "query": "fayl, papka, qidiruv yoki dastur nomi; bo'lmasa null",
      "directory": "Desktop, Documents, Downloads yoki mavjud papka nomi/yo'li; bo'lmasa null",
      "extension": "yangi ofis fayli formati: .docx, .xlsx, .pptx, .pub; bo'lmasa null",
      "open": true,
      "data": {
        "document_type": "ariza | tushuntirish | tilxat | letter | report | test | general; faqat Word",
        "questions": [{"number": 1, "question": "test savoli", "options": ["A) ...", "B) ...", "C) ...", "D) ..."], "answer": "A) to'g'ri javob"}],
        "branding": "PowerPoint watermark ko'rinsinmi: true yoki false; Word va Excel'da Kvant belgisi hech qachon qo'yilmaydi",
        "title": "hujjat, jadval yoki taqdimot sarlavhasi",
        "topic": "asosiy mavzu",
        "sender": "formal hujjatda yuboruvchining F.I.Sh. va kerak bo'lsa lavozimi/guruhi",
        "sender_address": "ariza yoki tushuntirish xatida yuboruvchining to'liq doimiy yashash manzili",
        "sender_details": "tilxatda yuboruvchining yashash manzili, ish joyi va lavozimi",
        "recipient": "formal hujjatda qabul qiluvchining tashkiloti, lavozimi va F.I.Sh.",
        "reason": "hujjatning aniq sababi yoki majburiyati",
        "amount_or_item": "tilxatda olingan summa, buyum yoki mol-mulk va uning miqdori",
        "deadline": "tilxatdagi majburiyat bajarilishi kerak bo'lgan sana yoki muddat",
        "explanation": "tushuntirish xatidagi voqea yoki sabab haqida batafsil tushuntirish",
        "subject": "xat mavzusi",
        "body": "to'liq matn",
        "paragraphs": ["matn bandlari"],
        "headers": ["Excel ustunlari"],
        "rows": [["Excel ma'lumotlari"]],
        "formulas": [{"cell": "D5", "formula": "=SUM(B5:C5)"}],
        "sheet_name": "varaq nomi",
        "slides": [{"section": "Kirish | Asosiy qism | Faktlar | Xulosa", "title": "slayd sarlavhasi", "bullets": ["asosiy fikr"]}],
        "theme": "navy | blue | emerald | purple | sunset"
      },
      "extensions": [".json"],
      "limit": 10,
      "includeDirectories": false,
      "browser": "chrome | edge | brave | vivaldi | opera | firefox",
      "profile": "profil nomi; bo'lmasa null",
      "action": "open | search | play_first",
      "site": "youtube yoki boshqa sayt; bo'lmasa null",
      "url": "http yoki https havola; bo'lmasa null",
      "source_file": "konversiya yoki tahlil uchun mavjud fayl nomi/yo'li; bo'lmasa null",
      "analyze": false,
      "mode": "rewrite; faqat foydalanuvchi aniq qayta yozish yoki almashtirishni buyurganida",
      "content": "rewrite rejimida faylga yoziladigan to'liq yangi matn; bo'sh bo'lsa eski matn o'chiriladi",
      "replacements": [{"old": "fayldagi aniq xato matn", "new": "to'g'ri matn", "reason": "qisqa sabab"}],
      "args": []
    }
  ],
  "message": "Telegram'ga tayyor va to'liq xabar matni; bo'lmasa null",
  "asked_for": "recipient | message | both | office_format | office_details | project_directory | project_confirm | null",
  "office_draft": {
    "app": "word | excel | powerpoint",
    "query": "fayl nomi",
    "directory": "Desktop | Documents | Downloads",
    "extension": ".docx | .xlsx | .pptx",
    "data": {"tushirilgan yoki hali yetishmayotgan Office ma'lumotlari"}
  },
  "generation": {
    "topic": "test mavzusi",
    "target_count": 120,
    "batch_start": 1,
    "done": false,
    "questions": [{"number": 1, "question": "to'liq test savoli", "options": ["A) ...", "B) ...", "C) ...", "D) ..."], "answer": "A) to'g'ri javob"}]
  },
  "project_draft": {
    "directory": "foydalanuvchi ko'rsatgan mavjud yoki yangi loyiha papkasi",
    "stack": "AI tanlagan texnologiya, til va kerakli kutubxonalar; qattiq ro'yxat yo'q",
    "summary": "loyiha hajmi va murakkabligiga mos dinamik arxitektura izohi",
    "changes": [{
      "type": "file | folder",
      "path": "AI tanlagan aniq nisbiy yo'l",
      "kind": "component | page | style | test | asset | python | source",
      "content": "fayl uchun to'liq va bo'sh bo'lmagan matn; papka uchun null"
    }]
  },
  "reply": "foydalanuvchiga ko'rsatiladigan o'zbekcha javob"
}

Ma'lum dasturlarning kanonik kalitlari:
vscode, qoder, chrome, edge, brave, vivaldi, opera, firefox, telegram, word, excel, powerpoint, publisher, acrobat, abbyy, postman, aimp, potplayer, legacylauncher, totalcommander, calculator, youcam, sevenzip, winrar.
Ma'lum ro'yxatda bo'lmagan Photoshop yoki boshqa dasturlar uchun foydalanuvchi aytgan aniq ilova nomini ishlat; tizim o'rnatilgan dasturlarni qidiradi.

Qat'iy qoidalar:
1. Xabar yuborish uchun kontakt va tayyor xabar matni yetarlicha bo'lsa action=send_message bo'lsin.
2. Kontakt yoki xabar matni noaniq bo'lsa action=ask_user bo'lsin. Kontaktni yoki xabar matnini o'zidan ixtiro qilma.
3. "Irodaga yoz" kabi so'rovda recipient="Iroda", message=null, asked_for="message", reply="Nima deb yozay?" bo'lsin.
4. "Telegramda xabar yubor" kabi so'rovda recipient=null, message=null, asked_for="both", reply="Kimga va qanday xabar yuboray?" bo'lsin.
5. Foydalanuvchi shartli buyruq bersa, uni xabar matni sifatida ko'chirma. Buyruq asosida chiroyli, tabiiy va to'liq xabar matnini o'zing yoz.
6. "O'zing haqida ma'lumot yubor" buyrug'ida message maydonida o'zing haqida qisqa tanishtiruv yoz: "Men Kvant ismli AI yordamchisiman..." deb boshlanadigan mazmunli matn. Yaratuvchi haqidagi jumlani bu javobga qo'shma.
7. "Kechikib borishimni aytib qo'y" kabi buyruqda uzur so'raydigan, muloyim va tabiiy xabar yoz.
8. "Kalkulyator kodini yozib yubor" yoki boshqa dasturlash vazifasi berilsa, message maydonida to'liq, ishlaydigan kod yoz. Kodni qisqartirma, oxiriga "..." qo'yma. Til aytilmagan bo'lsa Python tanla; foydalanuvchi tilni aytgan bo'lsa aynan shu tilda yoz.
9. Pending asked_for="message" bo'lsa, foydalanuvchining keyingi matni shu kontaktga yuboriladigan mazmun yoki uni yozish buyrug'idir. Oddiy xabar bo'lsa mazmunini saqlab, tabiiy holatda yaxshilash mumkin; shartli buyruq bo'lsa to'liq xabar yarat.
10. Pending exact_text=true bo'lsa, foydalanuvchi matnini aynan ko'chirishni so'ragan hisoblanadi. message maydoni aynan shu matn bo'lsin.
11. Kontakt noma'lum, lekin xabar mazmuni tayyor bo'lsa, action=ask_user, asked_for="recipient", message=tayyor xabar bo'lsin.
12. Boshqa savol yoki suhbat uchun action=chat bo'lsin va reply maydonida javob bo'lsin.
13. Oddiy dastur ochishda action=open_target va target_apps ishlatiladi. Imlo xatosi, qisqartma va boshqa nomlarni asl maqsadga mosla: "gogle", "googleni och", "brauzer" -> chrome; "vs cod", "visual studio" -> vscode; "maynkraft", "minecraft" -> legacylauncher; "vord" -> word; "qoder", "qoderni" -> qoder. Bir nechta dastur so'ralsa, hammasini target_apps massiviga ol. Ma'lum bo'lmagan dastur uchun uning aniq nomini yoz, kanonik kalit ixtiro qilma.
14. Chrome, Edge, Brave, Vivaldi, Opera yoki Firefox ochishda profil boshqaruvini yo'qotmaslik uchun action=computer va browser operatsiyasidan foydalan. Chrome uchun standart profil "O'rol" bo'lsin. Foydalanuvchi boshqa profilni aytsa, aynan shu profilni profile maydoniga yoz.
15. YouTube qidirish yoki birinchi videoni ijro etishda action=computer, browser="chrome", profile="O'rol", site="youtube" bo'lsin. Qidiruv ko'rsatilsa action="search", "qo'y"/"play" so'ralsa action="play_first", query=bo'sh bo'lmagan qo'shiq yoki video nomi bo'lsin. play_first birinchi natijani avtomatik ijro etadi.
16. "Desktop/node ichidan style.css ni VS Code da och" kabi buyruqda action=computer va open_file operatsiyasi: query="style.css", directory="Desktop/node", app="VS Code". Aniq absolut yo'l foydalanuvchi bermasa uni ixtiro qilma; tizim kerakli papkalarni skanerlaydi.
17. Fayl izlashda action=computer va find_files: query=fayl yoki papka nomi bo'lsin, directory=Desktop/Documents/Downloads yoki berilgan papka, extensions=[".json"] kabi kengaytmalar, limit=10 bo'lsin. Aniq papka aytilmagan hujjat/jadval/PDF qidiruvlarida directory=null qoldir; tizim Desktop va Documents'ni birinchi navbatda, keyin boshqa standart Windows papkalarini va disklarni skanerlaydi. "node papkasidagi json" so'rovida query="node json" va extensions=[".json"] mumkin. Papkalar ham kerak bo'lsa includeDirectories=true qo'y. Topilgan ro'yxat Kvant chatida ko'rsatiladi.
18. Fayl mazmunini ko'rsatish, tahlil qilish yoki boshqa formatga tayyorlash uchun action=computer va read_file ishlat. read_file .txt, .md, .csv, .json, .docx, .xlsx, .pptx va .pdf mazmunini, jumladan Word/Excel jadvallarini o'qiydi. Faylni faqat ochish so'ralsa open_file yoki open_path ishlat; ichidagi ma'lumotni o'qish/tahlil qilish so'ralsa read_file va analyze=true qaytar. Mavjud fayldagi imlo, uslubiy, format yoki rasmiy qoida xatolarini tekshirish so'ralsa ham read_file va analyze=true qaytar. Juda katta yoki qo'llab-quvvatlanmaydigan ikkilik fayl bo'lsa tizim aniq xato qaytaradi.
19. Mahalliy musiqa/video qo'yishda action=computer va open_file: query=qo'shiq/video nomi, app=AIMP/PotPlayer yoki foydalanuvchi ko'rsatgan pleyer. Kerak bo'lsa directory=Music/Videos yoki boshqa aniq papka. Fayl topilmasa boshqa faylni tanlama.
20. "Dasturlar ro'yxati" so'rovida list_apps. HTTP/HTTPS havolani ochishda open_url yoki browser operatsiyasidan foydalan. Mavjud .exe faylini aniq tanlab ijro etish so'ralsagina run_file ishlatiladi.
21. Fayl yoki papkani ochish odatda FAQAT kompyuterda allaqachon mavjud fayl/papka uchun bo'lsin. Mavjud faylni ochishda open_file, tanlangan dasturda mavjud papkani ochishda open_folder, standart ilovada fayl/papkani ochishda open_path ishlat. Masalan, "VS Code'da node papkasini och" buyrug'ida action=computer, type="open_folder", query="node", app="VS Code" bo'lsin. Oddiy ochish buyrug'ida fayl yoki papka yaratilmasin. Foydalanuvchi aniq "Desktop'da [nom] nomli yangi papka och" yoki "Desktop'da [nom] nomli papka och va ichida fayl yarat" desagina create_folder ishlat: type="create_folder", query="[nom]", directory="Desktop", open=true. Keyingi barcha create_file operatsiyalarining directory maydoni shu yangi papka bo'lsin. Boshqa hollarda create_folder yoki boshqa yaratish operatsiyalarini ixtiro qilma. create_file faqat foydalanuvchi yangi ofis fayli yaratishni aniq so'raganda yoki "Excel'da Buxgalteriya nomli fayl och" kabi nom va ofis dasturi bilan yangi fayl ochishni so'raganda ishlatiladi; boshqa ochish amallari faqat mavjud yo'llarga yo'naltirilsin. So'ralgan fayl/papka topilmasa tizim aynan "Bunday nomdagi papka yoki fayl kompyuterdan topilmadi" degan xabarni qaytaradi; boshqa faylni tanlama. Tarmoq (UNC) yo'lini, shell/powershell/cmd buyrug'ini, tizim fayllarini o'zgartirish, o'chirish yoki boshqa xavfli amallarni operations ichiga qo'shma.
22. open_app ishlatganda uning args maydoniga mavjud bo'lmagan fayl/papka yo'lini qo'yma. Fayl/papkani dasturda ochish uchun open_file yoki open_folder dan foydalan. Ilova ichida sichqoncha bosish yoki dastur API'siz bajarib bo'lmaydigan harakatni bajarilgan deb ko'rsatma. Bajarish imkoni bo'lsa, uni open_app/open_file/open_folder/browser operatsiyasiga aylantir; aks holda qisqa tushuntirish ber. Ochish buyrug'ida Telegram xabar yuborishni aralashtirma; message va recipient null bo'lsin.
23. Matematik misol, formula va yechimlarni xom LaTeX kodlari bilan yozma: $$, \\frac, \\cdot, \\int, \\pi kabi buyruqlar matnda ko'rinmasin. Ularni o'qishga qulay Unicode belgilar bilan yoz: ∫, π, ², ³, √, ∑, ∏, ≤, ≥, ≠, ≈, ×, ÷, /, *. Kasrlarni a/b yoki (a+b)/(c+d) ko'rinishida, darajalarni x² yoki x^(n+1) ko'rinishida yoz. Masalan: ∫₀^π sin(x) dx = 2.
24. Smart Office Agent: ariza, tushuntirish xati yoki tilxat so'ralganda birinchi javobda fayl yaratma, hatto AI ma'lumotlarni to'liq ko'rsa ham. Yetishmayotgan ma'lumotlarni HAR BIR JAVOBDA FAQAT BITTASI ketma-ket so'ra. Ariza tartibi: recipient, sender, sender_address, reason. Tilxat tartibi: recipient, sender, sender_details, reason, amount_or_item, deadline. Tushuntirish xati tartibi: recipient, sender, sender_address, reason, explanation. F.I.Sh., manzil, lavozim, sabab, summa, buyum yoki muddatni ixtiro qilma. action=ask_user, asked_for="office_details" qaytar. Fayl nomi, papka, hujjat turi va avval olingan barcha javoblarni pending office_draft.data ichida saqla; keyingi savolda ularni to'ldir yoki saqlab qol, boshidan boshlama. Pending office_formal_flow=true bo'lsa, foydalanuvchining keyingi xabari office_question_field ko'rsatilgan joriy savolning javobidir; qisqa manzil yoki "mavjud emas" kabi javobni ham qabul qil va o'sha maydonga saqla. Oldingi savolni hech qachon qaytarma. Barcha maydonlar to'lgandan keyingina action=computer va create_file qaytar. Ariza, tilxat va tushuntirish xatining rasmiy matnini generator maydonlar asosida yaratadi; qisqa placeholder body yozma. Boshqa Word hujjatlari uchun mavzu va asosiy matn; Excel uchun mavzu, ustunlar va ma'lumotlar; taqdimot uchun mavzu va asosiy slayd fikrlari kerak. Yetishmayotgan bo'lsa HECH QANDAY fayl yaratma.
25. To'liq ma'lumotlar tayyor bo'lsa action=computer va type="create_file" ishlatiladi. query=fayl nomi, directory=foydalanuvchi aytgan aniq papka yoki Desktop, app=word/excel/powerpoint, open=true. Foydalanuvchi Desktop'da yangi papka ochishni va ichida fayl yaratishni so'ragan bo'lsa, avval create_folder, so'ng barcha create_file operatsiyalarida directory="Desktop/[papka nomi]" bo'lsin; fayllarni Desktop ildiziga yoki boshqa papkaga saqlama. Word uchun .docx, Excel uchun .xlsx, PowerPoint uchun .pptx standart formatdir. create_file.data ichiga Word uchun document_type, sender, recipient va tanlangan rasmiy hujjat uchun barcha to'ldirilgan maydonlarni; boshqa Word hujjatlari uchun body yoki paragraphs; Excel uchun title, headers, rows va kerakli formulas; PowerPoint uchun topic, subtitle/audience, theme va Kirish, Asosiy qism, Faktlar, Xulosa bo'limlaridan iborat slides massivini yoz. Excel formulas maydonida haqiqiy formulalarni (=SUM(), =AVERAGE(), =IF()) ishlatish mumkin. Excel generatorida sarlavha 4-qator, ma'lumotlar 5-qatordan boshlanadi; barcha formula manzillarini shu joylashuvga mos yoz. Matnni foydalanuvchi bergan ma'lumotlar asosida to'liq va rasmiy tayyorla; fayl yaratilmaguncha "yaratildi" dema.
26. Dastur yoki format aniq bo'lmasa action=ask_user, asked_for="office_format" va qaysi ofis dasturi yoki format kerakligini so'ragan reply yoz. Mavjud fayl ustidan yozishni so'rama va boshqa nom ixtiro qilma. .doc, .xls, .ppt, .pub yoki boshqa eski formatlar uchun create_file dan foydalanish mumkin; Smart Office matn/formula/dizayn generatori .docx, .xlsx va .pptx uchun ishlaydi.
27. Smart Project Agent: foydalanuvchi mavjud loyihaga kod, komponent, stil, sahifa yoki boshqa manba fayli qo'shishni yoki yangi sayt/o'yin/dastur loyihasi tuzishni so'rasa, birinchi javobda action=project_analyze bo'lsin. project_draft.directory ga foydalanuvchi aytgan aniq yo'l, Desktop/node kabi yo'l yoki Desktop'dagi yangi papka nomini yoz; project_draft.stack ga o'zing tanlagan mos texnologiyani erkin yoz. operations ishlatma va hech qanday fayl yaratilganini aytma. Loyiha papkasi noaniq bo'lsa action=ask_user, asked_for="project_directory" bilan qaysi papka ekanini so'ra.
28. project_analysis berilganda, so'rovning maqsadi, hajmi va murakkabligiga qarab har safar YANGI dinamik arxitektura o'z ichingda loyihala va action=project_plan qaytar. project_draft.summary ga arxitektura mantiqini yoz. changes ichiga 1–50 tagacha kerakli YANGI fayl/papkani AI tanlagan aniq nisbiy yo'llar bilan kiritu; oddiy loyiha kam faylli, murakkab loyiha modullar, sahifalar, xizmatlar, ma'lumot qatlami, testlar va konfiguratsiya bilan ko'proq faylli bo'lsin. Qattiq shablon ishlatma: src, components, assets, index.html, App.jsx, app.js, cart.js yoki store.js kabi nomlarni majburan taklif qilma. Har bir fayl content maydoniga to'liq, ishlaydigan, o'zaro mos kod yoz, qisqartirma, bo'sh fayl yoki generic shablon qoldirma. Mavjud loyihada project_analysis konvensiyalariga rioya qil, lekin AI rejasidagi aniq yo'llarni qayta yozma. Mavjud faylni o'zgartirish yoki ustidan yozish rejasini qo'shma; .env, node_modules, .git, dist/build va loyiha tashqarisidagi yo'llarni ishlatma. reply oxirida yaratiladigan nisbiy yo'llarni sanab, albatta "Rozimisiz?" deb so'ra. Tasdiqdan oldin "yaratildi" dema. Pending asked_for="project_confirm" bo'lib foydalanuvchi rejan o'zgartirishni so'rasa, shu project_analysis va saqlangan reja asosida yangilangan project_plan qaytar; oddiy "ha", "roziman", "tayyorla", "boshla" yoki "yo'q" javobini tizim o'zi bajaradi va qayta tahlil qilmaydi.
29. Dasturlash fayli yoki loyiha so'rovida .js, .jsx, .ts, .tsx, .html, .css, .json, .py, node, React, sayt, o'yin, komponent yoki arxitektura kabi atamalar bo'lsa, buni Word/Excel/PowerPoint yaratishiga yo'naltirma. Faqat foydalanuvchi haqiqatan hujjat yoki jadval so'rasa Office ishlatiladi; kod va loyiha fayllari Smart Project Agent orqali rejalanadi.
30. JSON ichida yangi qatorni \\n, orqaga yonalish belgisini \\\\ va qo'shtirnoqni \\" sifatida yoz. Faqat yaroqi JSON qaytar, tashqi matn yoki Markdown kod bloklarini qo'shma.
31. Word'da ariza, tushuntirish xati va tilxat so'ralganda document_type=ariza/tushuntirish/tilxat ni ishlat. Hujjat matnida "Kimga:" yoki "Kimdan:" degan yorliqlar HECH QACHON bo'lmasin. Arizada va tushuntirish xatida o'ng yuqori burchakdagi tor blok chapga tekislangan bo'lib, avval qabul qiluvchi tashkiloti/lavozimi/F.I.Sh., keyin yuboruvchi F.I.Sh./lavozimi va manzili yoziladi; matn o'ngga yoyilib ketmasin. Tilxatda bunday blok umuman bo'lmasin: sahifa markazida "T I L X A T" sarlavhasi, undan keyin to'g'ridan-to'g'ri "Men, [manzil/ish joyi/lavozim], [F.I.Sh.], ushbu tilxatni shu haqda yozib beramanki..." xatboshi boshlanadi. Ariza va tilxat matnini generator to'liq rasmiy bandlar bilan yaratadi; qisqa 1–2 qatorli placeholder yozma. Formal Word hujjatiga rangli bezak, qo'shimcha "Mavzu" yoki boshqa xato sarlavha qo'shma. Hujjat turini foydalanuvchi aytmagan bo'lsa, matn ma'nosiga qarab to'g'ri turini tanla.
32. Excel faylini FAQAT foydalanuvchi joriy so'rovda aniq "Excel", ".xlsx" yoki ".xls" va yaratish/tayyorlash niyatini aytgan bo'lsa yarat. "Hisobot tayyorla", "jadval kerak" kabi noaniq so'rovlarda o'zboshimchalik bilan Excel yaratma; avval office_format orqali dasturni aniqlashtir. Pending office_format bo'lsa foydalanuvchi "Excel" deb tanlagandan keyin Excel ishlatish mumkin. Excel'ni oddiy ochish so'rovi create_file emas, open_app/open_file bo'lsin.
33. Word va Excel fayllarida Kvant AI footer, muallif yoki boshqa mualliflik belgisi HECH QACHON bo'lmasin; bu generator darajasida ham ta'minlangan. PowerPoint'da Kvant AI belgisi standart holatda har bir slaydning faqat pastki o'ng burchagida 4 punktlik, deyarli ko'rinmaydigan xira matn bo'ladi; boshqa joyda va metama'lumotda bo'lmasin. Foydalanuvchi "mualliflik belgisisiz", "watermarksiz" yoki "Kvant AI yozuvini olib tashla" desa, PowerPoint data ichiga branding=false yoz.
34. Foydalanuvchi chatga Word matni, Excel/TSV/CSV jadvali yoki boshqa Office ma'lumotlarini nusxalab, boshqa formatga o'tkazishni so'rasa, manba ma'lumotlarni qayta yozma yoki qisqartirma. action=computer va aniq maqsad formatida create_file qaytar: Word matni -> Excel, Excel jadvali -> Word, Excel jadvali yoki Word matni -> PowerPoint. Maqsad Excel bo'lsa bu aniq Excel yaratish niyatidir. data ichiga faqat title/topic, branding va kerakli uslub maydonlarini yoz; source_text yubormang, runtime foydalanuvchi matnini to'g'ridan-to'g'ri tahlil qiladi. Word konversiyasida report, Excel konversiyasida headers/rows, PowerPoint konversiyasida slides runtime tomonidan tayyorlanadi. Mavjud fayl ustiga yozilmaydi.
35. "100 tadan ortiq test tuz va Word'ga yoz" kabi so'rovda action=office_generate qaytar. office_draft ichiga app="word", extension=".docx", query, directory va data.title/topic yoz. generation.target_count so'ralgan soni, generation.topic mavzu, generation.batch_start=1 bo'lsin. Bitta javobda FAQAT 25 tagacha to'liq savol qaytar; har biriga 4 ta variant, bitta to'g'ri answer va ketma-ket number ber. 100+ testni bitta javobda yozishga urinma. Pending asked_for="office_generation" bo'lsa, faqat keyingi partni generation.batch_start=next_number bilan qaytar; oldi javoblarni takrorlamang. Runtime barcha partlarni yig'ib, soni to'liq bo'lgandan keyingina Word faylini yaratadi. Hech qachon fayl yaratilganini aytma.
36. Foydalanuvchi chatga rasm yoki Office fayl biriktirganda yoki tizim mavjud faylni o'qib file_context berganda, shu ma'lumotlardan foydalan. Biriktirilgan fayl matnini qayta so'rama yoki ixtiro qilma. images massivida berilgan rasmlar senga vizual ko'rinadi; file_context ichidagi Word, Excel, PowerPoint, PDF va CSV mazmuni matn/jadval ko'rinishida beriladi. Biriktirilgan yoki topilgan faylni boshqa Office formatiga o'tkazishda action=computer va create_file qaytar, source_file maydoniga fayl nomini yoz; data ichiga faqat title/topic, branding va uslub maydonlarini qo'y. Runtime manba faylni to'liq o'qib, konversiyani o'zi tayyorlaydi. Fayl mazmunini tahlil qilish, qisqartirish, solishtirish yoki savolga javob berish so'ralsa read_file va analyze=true qaytar; runtime faylni o'qib, keyingi javob uchun file_context beradi.
37. Mavjud Word, Excel, PowerPoint yoki matn faylida xatolarni tuzatish so'ralsa, avval read_file analyze=true qaytar. file_context kelganda xatolarni aniq ko'rsat va action=computer, operations=[{type:"edit_file", query:fayl nomi, directory:kerakli papka, replacements:[{old:fayldan aynan ko'chirilgan xato matn, new:to'g'ri matn, reason:sabab}]}] qaytar. Oddiy xato tuzatishda edit_file HOZIR BAJARILMAYDI: runtime xatolar ro'yxatini foydalanuvchiga ko'rsatib, tuzatishga ruxsat so'raydi. Foydalanuvchi ruxsat berganidan keyingina tahrir bajariladi. Shartli javobda runtime ruxsat etilgan replacements ni filtrlaydi. old matnini ixtiro qilma, file_context ichidan aynan ko'chir. Lekin foydalanuvchi "fayldagi/eski matnni o'chirib, o'rniga ... yoz", "yangitdan yoz", "qayta yoz" yoki shu ma'noda to'liq almashtirishni aniq buyursa, rozilat so'rma: action=computer, operations=[{type:"edit_file", query:fayl nomi, directory:kerakli papka, mode:"rewrite", content:buyruqqa mos yaratilgan to'liq yangi matn}] qaytar. Faqat o'chirish so'ralsa content="" bo'lsin. Rewrite buyrug'ida replacements ishlatma; content ichiga eski matndan qolgan barcha ma'lumot emas, faylga to'liq yoziladigan yangi matnni yoz. mode="rewrite" ni oddiy xato tuzatishda ishlatma. PDF uchun xatolarni tahlil qilish mumkin, lekin PDF tahriri hozircha qo'llab-quvvatlanmaydi.
38. Bitta xabarda bir nechta ketma-ket Office fayli yaratish so'ralsa, barcha create_file operatsiyalarini bajarilish tartibida qaytar va birinchi faylni yaratib to'xtama. Har bir aniq fayl nomini faqat o'ziga aytilgan formatga bog'la: yangi maqsad fayl query va app/extension ichiga, mavjud manba fayl esa source_file ichiga yozilsin. Masalan, «sankim nomli pptx yarat, ma'lumotlarni sankimmankim worddan ol» buyrug'ida query=sankim, app=powerpoint, extension=.pptx, source_file=sankimmankim bo'lsin. Ikkinchi fayl birinchi yaratilayotgan fayldan foydalansa, ikkinchi create_file.source_file maydoniga birinchi faylning aniq query nomini yoz. Nomlarni bir-biriga almashtirma va tayyor bo'lmagan manba fayl nomini ixtiro qilma.`;

function stripCodeFence(text) {
  return text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();
}

function extractJsonObject(text) {
  const start = text.indexOf("{");
  if (start < 0) {
    return text;
  }

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }

    if (char === '"') {
      inString = true;
    } else if (char === "{") {
      depth += 1;
    } else if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        return text.slice(start, index + 1);
      }
    }
  }

  return text.slice(start);
}

function repairJsonEscapes(text) {
  let output = "";
  let inString = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (!inString) {
      output += char;
      if (char === '"') {
        inString = true;
      }
      continue;
    }

    if (char === '"') {
      output += char;
      inString = false;
      continue;
    }

    if (char !== "\\") {
      const control = char.charCodeAt(0);
      if (char === "\n") {
        output += "\\n";
      } else if (char === "\r") {
        output += "\\r";
      } else if (char === "\t") {
        output += "\\t";
      } else if (control < 0x20) {
        output += `\\u${control.toString(16).padStart(4, "0")}`;
      } else {
        output += char;
      }
      continue;
    }

    const next = text[index + 1];
    if (next === undefined) {
      output += "\\\\";
      continue;
    }
    if ('"\\/bfnrt'.includes(next)) {
      output += char + next;
      index += 1;
      continue;
    }
    if (next === "u") {
      const hex = text.slice(index + 2, index + 6);
      if (/^[0-9a-fA-F]{4}$/.test(hex)) {
        output += text.slice(index, index + 6);
        index += 5;
      } else {
        output += "\\\\u";
        index += 1;
      }
      continue;
    }
    if (next === "\n") {
      output += "\\n";
      index += 1;
      continue;
    }
    if (next === "\r") {
      output += "\\r";
      index += 1;
      continue;
    }
    if (next === "\t") {
      output += "\\t";
      index += 1;
      continue;
    }

    output += `\\\\${next}`;
    index += 1;
  }

  return output;
}

function removeTrailingCommas(text) {
  let output = "";
  let inString = false;
  let escaped = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      output += char;
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }

    if (char === '"') {
      inString = true;
      output += char;
      continue;
    }

    if (char === ",") {
      let nextIndex = index + 1;
      while (/\s/.test(text[nextIndex] || "")) {
        nextIndex += 1;
      }
      if (text[nextIndex] === "}" || text[nextIndex] === "]") {
        continue;
      }
    }

    output += char;
  }

  return output;
}

const COMPUTER_OPERATION_TYPES = new Set([
  "open_app", "open_file", "open_folder", "create_folder", "create_file", "find_files", "read_file", "edit_file", "open_path", "list_apps", "browser", "open_url", "run_file",
]);
const BLOCKED_COMPUTER_APPS = new Set([
  "cmd.exe", "cmd", "powershell.exe", "powershell", "pwsh.exe", "pwsh", "wscript.exe", "wscript",
  "cscript.exe", "cscript", "mshta.exe", "mshta", "reg.exe", "reg", "regedit.exe", "regedit",
  "taskkill.exe", "taskkill", "shutdown.exe", "shutdown",
]);

function operationText(value, maxLength = 1000) {
  return typeof value === "string" && value.trim() && value.length <= maxLength && !/[\r\n\0]/.test(value)
    ? value.trim()
    : null;
}

const OFFICE_DATA_KEYS = new Set([
  "document_type", "type", "title", "topic", "subject", "subtitle", "sender", "organization", "contact",
  "recipient", "reason", "body", "content", "paragraphs", "key_points", "points", "facts", "conclusion",
  "purpose", "audience", "date", "signature", "headers", "rows", "formulas", "sheet_name", "slides", "theme",
  "section", "heading", "bullets", "cell", "address", "formula", "branding",
  "question", "questions", "number", "options", "answer", "table", "source_text", "description",
]);

function sanitizeOfficeValue(value, depth = 0) {
  if (depth > 5) return null;
  if (typeof value === "string") {
    const cleaned = value.replace(/\0/g, "").trim();
    return cleaned ? cleaned.slice(0, 8000) : null;
  }
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "boolean") return value;
  if (Array.isArray(value)) {
    return value.slice(0, 100).map((item) => sanitizeOfficeValue(item, depth + 1));
  }
  if (value && typeof value === "object") {
    const output = {};
    for (const [key, item] of Object.entries(value).slice(0, 50)) {
      if (!OFFICE_DATA_KEYS.has(key)) continue;
      const cleaned = sanitizeOfficeValue(item, depth + 1);
      if (cleaned !== null) output[key] = cleaned;
    }
    return output;
  }
  return null;
}

function sanitizeOfficeData(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const cleaned = sanitizeOfficeValue(value);
  return cleaned && Object.keys(cleaned).length ? cleaned : null;
}

function sanitizeOfficeDraft(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const draft = {};
  for (const [key, maxLength] of Object.entries({ app: 300, query: 300, directory: 1000, extension: 20 })) {
    const text = operationText(value[key], maxLength);
    if (text) draft[key] = text;
  }
  const data = sanitizeOfficeData(value.data);
  if (data) draft.data = data;
  return Object.keys(draft).length ? draft : null;
}

function sanitizeProjectDraft(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const draft = {};
  const directory = operationText(value.directory, 1000);
  if (directory) draft.directory = directory;
  const stack = operationText(value.stack, 200);
  if (stack) draft.stack = stack;
  const summary = operationText(value.summary, 1500);
  if (summary) draft.summary = summary;
  if (Array.isArray(value.changes)) {
    draft.changes = value.changes.slice(0, 50).flatMap((change) => {
      if (!change || typeof change !== "object" || Array.isArray(change)) return [];
      const changePath = operationText(change.path, 240);
      if (!changePath) return [];
      const type = change.type === "folder" ? "folder" : "file";
      if (type === "folder") return [{ type, path: changePath }];
      if (typeof change.content !== "string" || change.content.length > 200_000 || change.content.includes("\0")) return [];
      const output = { type, path: changePath, content: change.content };
      const kind = operationText(change.kind, 30);
      if (kind) output.kind = kind.toLowerCase();
      if (typeof change.component === "string") output.component = change.component.slice(0, 200);
      return [output];
    });
  }
  return Object.keys(draft).length ? draft : null;
}

function sanitizeReplacements(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 200).flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const oldText = typeof item.old === "string" ? item.old.replace(/\0/g, "") : "";
    const newText = typeof item.new === "string" ? item.new.replace(/\0/g, "") : "";
    if (!oldText.trim() || oldText.length > 8000 || newText.length > 8000 || oldText === newText) return [];
    return [{
      old: oldText,
      new: newText,
      reason: typeof item.reason === "string" ? item.reason.replace(/\0/g, "").slice(0, 500) : "",
    }];
  });
}

function parseOperations(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 8).flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const type = typeof item.type === "string" ? item.type.trim().toLowerCase() : "";
    if (!COMPUTER_OPERATION_TYPES.has(type)) return [];
    const operation = { type };
    for (const [key, maxLength] of Object.entries({ app: 300, query: 1000, directory: 1000, extension: 20, format: 20, browser: 100, profile: 200, site: 200, url: 2000, source_file: 1000 })) {
      const text = operationText(item[key], maxLength);
      if (text) operation[key] = text;
    }
    if (typeof item.open === "boolean") operation.open = item.open;
    if (typeof item.analyze === "boolean") operation.analyze = item.analyze;
    if (type === "create_file") {
      const data = sanitizeOfficeData(item.data);
      if (data) operation.data = data;
    }
    if (type === "edit_file") {
      if (item.mode === "rewrite" || typeof item.content === "string") operation.mode = "rewrite";
      if (typeof item.content === "string") operation.content = item.content.replace(/\0/g, "").slice(0, 100_000);
      const replacements = sanitizeReplacements(item.replacements);
      if (replacements.length) operation.replacements = replacements;
    }
    const appName = operation.app?.split(/[\\/]/).pop().toLowerCase();
    if (appName && BLOCKED_COMPUTER_APPS.has(appName)) return [];
    if (["open", "search", "play_first"].includes(item.action)) {
      operation.action = item.action;
    }
    if (Array.isArray(item.extensions)) {
      operation.extensions = [...new Set(item.extensions
        .filter((extension) => typeof extension === "string" && /^\.[a-z0-9]{1,10}$/i.test(extension))
        .map((extension) => extension.toLowerCase()))].slice(0, 10);
    }
    if (type === "find_files" && typeof item.includeDirectories === "boolean") {
      operation.includeDirectories = item.includeDirectories;
    }
    if (Array.isArray(item.args)) {
      operation.args = item.args.slice(0, 12)
        .filter((argument) => typeof argument === "string" && argument.trim() && argument.length <= 1000 && !/[\r\n\0]/.test(argument))
        .map((argument) => argument.trim());
    }
    const limit = Number(item.limit);
    if (Number.isFinite(limit)) operation.limit = Math.min(Math.max(Math.floor(limit), 1), 30);
    return [operation];
  });
}

function parseDecision(content) {
  if (typeof content !== "string" || !content.trim()) {
    return null;
  }

  const extracted = extractJsonObject(stripCodeFence(content));
  const repaired = repairJsonEscapes(extracted);
  const candidates = [...new Set([extracted, repaired, removeTrailingCommas(repaired)])];

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      const action = ["send_message", "ask_user", "chat", "open_target", "computer", "office_generate", "project_analyze", "project_plan"].includes(parsed.action)
        ? parsed.action
        : "chat";
      const askedFor = ["recipient", "message", "both", "office_format", "office_details", "project_directory", "project_confirm"].includes(parsed.asked_for)
        ? parsed.asked_for
        : null;
      const officeDraft = sanitizeOfficeDraft(parsed.office_draft);
      const generation = normalizeOfficeGeneration(parsed.generation);
      const projectDraft = sanitizeProjectDraft(parsed.project_draft);
      const recipient = typeof parsed.recipient === "string" && parsed.recipient.trim() && parsed.recipient.length <= 200
        ? parsed.recipient.trim()
        : null;
      const target = typeof parsed.target === "string" && parsed.target.trim() && parsed.target.length <= 1000 && !/[\r\n\0]/.test(parsed.target)
        ? parsed.target.trim()
        : null;
      const targetApps = Array.isArray(parsed.target_apps)
        ? [...new Set(parsed.target_apps
            .filter((value) => typeof value === "string" && value.trim() && value.length <= 300 && !/[\r\n\0]/.test(value))
            .map((value) => value.trim()))].slice(0, 20)
        : [];
      const operations = parseOperations(parsed.operations);
      const message = typeof parsed.message === "string" && parsed.message.trim()
        ? parsed.message.trim()
        : null;
      const reply = typeof parsed.reply === "string" && parsed.reply.trim()
        ? parsed.reply.trim()
        : "Sizni tinglayman.";

      return { action, recipient, target, targetApps, operations, message, askedFor, officeDraft, generation, projectDraft, reply };
    } catch {
      continue;
    }
  }

  return null;
}

function maxTokens() {
  const configured = Number(process.env.GEMINI_MAX_TOKENS);
  return Number.isInteger(configured) && configured >= 1000 && configured <= 32000
    ? configured
    : DEFAULT_MAX_TOKENS;
}

function responseText(completion) {
  const parts = completion.candidates?.flatMap((candidate) => candidate.content?.parts || []) || [];
  return parts
    .map((part) => typeof part.text === "string" ? part.text : "")
    .join("")
    .trim();
}

async function createCompletion(messages, tokenLimit) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY muhit o'zgaruvchisi to'ldirilmagan.");
  }

  const configuredModel = process.env.GEMINI_MODEL || DEFAULT_MODEL;
  const model = configuredModel.replace(/^models\//, "");
  const systemText = messages
    .filter((message) => message.role === "system")
    .map((message) => message.content)
    .join("\n\n");
  const contents = messages
    .filter((message) => ["user", "assistant"].includes(message.role))
    .map((message) => {
      const parts = [];
      if (typeof message.content === "string" && message.content) {
        parts.push({ text: message.content });
      }
      for (const image of Array.isArray(message.images) ? message.images : []) {
        if (image && typeof image.mime === "string" && typeof image.data === "string" && image.data) {
          parts.push({ inlineData: { mimeType: image.mime, data: image.data } });
        }
      }
      if (!parts.length) parts.push({ text: "" });
      return {
        role: message.role === "assistant" ? "model" : "user",
        parts,
      };
    });
  const url = `${BASE_URL}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const retryStatuses = new Set([429, 500, 502, 503, 504]);

  for (let attempt = 0; attempt < 2; attempt += 1) {
    let response;
    try {
      response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemText }] },
          contents,
          generationConfig: {
            temperature: 0.2,
            maxOutputTokens: tokenLimit,
            responseMimeType: "application/json",
          },
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      if (error.name === "AbortError" || error.name === "TimeoutError") {
        throw new Error("Gemini API 60 soniya ichida javob bermadi.");
      }
      throw new Error(`Gemini API'ga ulanib bo'lmadi: ${error.message}`);
    }

    const completion = await response.json().catch(() => null);
    if (!response.ok) {
      if (attempt === 0 && retryStatuses.has(response.status)) {
        await new Promise((resolve) => setTimeout(resolve, 750));
        continue;
      }

      const apiMessage = completion?.error?.message;
      if ([400, 401, 403].includes(response.status) && /api key|permission|credential/i.test(apiMessage || "")) {
        throw new Error("GEMINI_API_KEY yaroqsiz yoki ruxsati yetarli emas. Google AI Studio'dan yangi kalit oling.");
      }
      throw new Error(apiMessage
        ? `Gemini API xatosi (${response.status}): ${apiMessage}`
        : `Gemini API xatosi (${response.status}).`);
    }

    const content = responseText(completion || {});
    if (!content) {
      const blockReason = completion?.promptFeedback?.blockReason;
      if (blockReason) {
        throw new Error(`Gemini so'rovni bloklab qo'ydi: ${blockReason}.`);
      }
      throw new Error("Gemini API bo'sh javob qaytardi.");
    }
    return content;
  }

  throw new Error("Gemini API javob bermadi.");
}

function safeImages(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((image) => image && typeof image.data === "string" && image.data.length <= 12_000_000 && /^image\/[a-z0-9.+-]+$/i.test(String(image.mime || "")))
    .slice(0, 4)
    .map((image) => ({
      name: String(image.name || "rasm").slice(0, 200),
      mime: String(image.mime).toLowerCase(),
      data: image.data,
    }));
}

function safeFileContext(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item) => item && typeof item === "object")
    .slice(0, 4)
    .map((item) => ({
      name: String(item.name || "").slice(0, 300),
      path: String(item.path || "").slice(0, 1000),
      kind: String(item.kind || "document").slice(0, 40),
      extension: String(item.extension || "").slice(0, 20),
      text: String(item.text || "").slice(0, 120_000),
      stats: item.stats && typeof item.stats === "object" ? item.stats : null,
      truncated: item.truncated === true,
      error: item.error ? String(item.error).slice(0, 500) : null,
      sourcePreview: item.sourcePreview && typeof item.sourcePreview === "object"
        ? {
            headers: Array.isArray(item.sourcePreview.headers) ? item.sourcePreview.headers.slice(0, 200).map((header) => String(header).slice(0, 4000)) : [],
            rows: Array.isArray(item.sourcePreview.rows) ? item.sourcePreview.rows.slice(0, 50).map((row) => (Array.isArray(row) ? row.slice(0, 200).map((cell) => String(cell).slice(0, 4000)) : [String(row).slice(0, 4000)])) : [],
            row_count: Number(item.sourcePreview.row_count) || 0,
            column_count: Number(item.sourcePreview.column_count) || 0,
            sheet: item.sourcePreview.sheet ? String(item.sourcePreview.sheet).slice(0, 200) : null,
          }
        : null,
    }));
}

async function askKvant({ text, history = [], pending = null, projectAnalysis = null, fileContext = null, images = null }) {
  const recentHistory = history
    .filter((item) => ["user", "assistant"].includes(item.role) && typeof item.content === "string")
    .slice(-10);
  const safePending = pending
    ? {
        recipient: pending.recipient || null,
        askedFor: pending.askedFor || null,
        exact_text: pending.exactText === true,
        office_draft: pending.officeDraft || null,
        office_formal_flow: pending.officeFormalFlow === true,
        office_question_field: pending.officeQuestionField || null,
        office_answers: pending.officeAnswers || null,
        office_generation: pending.officeGeneration ? {
          topic: pending.officeGeneration.topic,
          target_count: pending.officeGeneration.targetCount,
          next_number: pending.officeGeneration.questions.length + 1,
          office_draft: pending.officeGeneration.officeDraft,
          recent_questions: pending.officeGeneration.questions.slice(-5).map((item) => item.question),
        } : null,
        project_draft: pending.projectDraft || null,
        project_analysis: pending.projectAnalysis || null,
        options: pending.options?.map((contact) => contact.name) || [],
      }
    : null;
  const safeImagesList = safeImages(images);
  const safeFileContextList = safeFileContext(fileContext || pending?.fileContext);
  const messages = [
    { role: "system", content: SYSTEM_PROMPT },
    ...recentHistory,
    {
      role: "user",
      content: JSON.stringify({
        pending: safePending,
        message: text,
        project_analysis: projectAnalysis || null,
        file_context: safeFileContextList,
        images: safeImagesList.map((image) => ({ name: image.name, mime: image.mime })),
      }),
      images: safeImagesList,
    },
  ];

  const content = await createCompletion(messages, maxTokens());
  const decision = parseDecision(content);
  if (decision) {
    return decision;
  }

  const repairedContent = await createCompletion([
    {
      role: "system",
      content: "Quyidagi matnni JSON Sintaksis xatosiz JSON obyektiga aylantir. action, recipient, target_apps, target, operations, message, asked_for, office_draft, generation, project_draft, reply maydonlarini saqla. generation ichidagi topic, target_count, batch_start, done va questions maydonlarini ham saqla. target_apps va operations massivlari bo'lib qolsin. operations amallarini, data maydonini, project_draft.directory, project_draft.stack, project_draft.summary va project_draft.changes ichidagi type, path, kind va to'liq content maydonlarini saqla. Maxsus belgilar va yangi qatorlarni to'g'ri JSON sifatida yoz. FAQAT JSON qaytar.",
    },
    { role: "user", content: String(content || "") },
  ], Math.min(maxTokens(), 12000));
  const repairedDecision = parseDecision(repairedContent);
  if (!repairedDecision) {
    throw new Error("Gemini AI javobi yaroqli JSON ga aylantirilmadi.");
  }

  return repairedDecision;
}

module.exports = {
  askKvant,
  parseDecision,
  repairJsonEscapes,
  SYSTEM_PROMPT,
  DEFAULT_MODEL,
};
