const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createKvantRuntime, identityAnswer } = require("../runtime");
const projectAgent = require("../project-agent");

process.env.TELEGRAM_API_ID = "123456";
process.env.TELEGRAM_API_HASH = "0123456789abcdef0123456789abcdef";

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "kvant-runtime-test-"));
  fs.mkdirSync(path.join(root, "node"));
  fs.writeFileSync(path.join(root, "node", "package.json"), '{"name":"runtime-test"}');
  fs.writeFileSync(path.join(root, "node", "style.css"), "html { display: block; }");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function excelOperation(directory, data = {}) {
  return {
    type: "create_file",
    app: "excel",
    query: "Mahsulotlar",
    directory,
    open: false,
    data: {
      title: "Mahsulotlar hisoboti",
      headers: ["Mahsulot", "Soni"],
      rows: [["Olma", 2], ["Banan", 3]],
      ...data,
    },
  };
}

test("Yaratuvchi savollari aniq javob beradi", () => {
  for (const question of ["Seni kim yaratgan?", "Yaratuvching kim?", "Kim yasagan?"]) {
    assert.equal(identityAnswer(question), "Meni Jumanazarov O'rolboy yaratgan.");
  }
});

test("Oddiy savol va o'zini tanishtirish so'rovida yaratuvchi jumlasi qo'shilmaydi", () => {
  assert.equal(identityAnswer("2 + 2 nechchi?"), null);
  assert.equal(identityAnswer("Python'ni kim yaratgan?"), null);
  assert.equal(identityAnswer("Sen kimsan?"), "Men Kvantman.");
  assert.doesNotMatch(identityAnswer("O'zingni tanishtir"), /yaratgan/);
});

test("Runtime Desktop'dagi yangi papkani yaratib, barcha fayllarni ichiga yo'naltiradi", async (t) => {
  const root = fixture(t);
  const executed = [];
  const runtime = createKvantRuntime({
    sessionPath: path.join(root, "missing.session"),
    askKvant: async () => ({
      action: "computer",
      operations: [
        { type: "open_folder", query: "Yangi hisobotlar" },
        { type: "create_file", query: "hisobot.csv", directory: "Desktop", open: false },
        { type: "create_file", query: "jadval.csv", directory: "Desktop", open: false },
      ],
    }),
    computerApi: {
      executeOperations: async (operations) => {
        executed.push(...operations);
        return "Yaratildi.";
      },
    },
  });
  const replies = [];
  await runtime.handleText("Desktop'da Yangi hisobotlar nomli papka och va ichida ikkita fayl yarat", (content) => replies.push(content), "desktop-new-folder");

  const target = path.join("Desktop", "Yangi hisobotlar");
  assert.equal(executed[0].type, "create_folder");
  assert.equal(executed[0].query, "Yangi hisobotlar");
  assert.equal(executed[0].directory, "Desktop");
  assert.equal(executed[0].open, false);
  assert.equal(executed[1].type, "open_folder");
  assert.equal(executed[1].directory, "Desktop");
  assert.deepEqual(executed.filter((operation) => operation.type === "create_file").map((operation) => operation.directory), [target, target]);
  assert.equal(replies.length, 1);
});

test("Runtime yangi papka manzilini Office savol-javobidan keyin ham saqlaydi", async (t) => {
  const root = fixture(t);
  const executed = [];
  const runtime = createKvantRuntime({
    sessionPath: path.join(root, "missing.session"),
    askKvant: async ({ pending }) => {
      if (pending?.askedFor !== "office_details") {
        return {
          action: "ask_user",
          askedFor: "office_details",
          officeDraft: { app: "word", query: "Hisobot", directory: "Desktop", data: { document_type: "report" } },
          reply: "Hisobot mavzusi va matnini ayting.",
        };
      }
      return {
        action: "computer",
        operations: [{
          type: "create_file",
          app: "word",
          query: "Hisobot",
          directory: "Desktop",
          open: false,
          data: { title: "Hisobot", body: "Yangi papkaga saqlanadigan hisobot matni." },
        }],
      };
    },
    computerApi: {
      executeOperations: async (operations) => {
        executed.push(...operations);
        return "Yaratildi.";
      },
    },
  });
  const replies = [];
  await runtime.handleText("Desktop'da Yangi hisobotlar nomli papka och va ichida hisobot yarat", (content) => replies.push(content), "desktop-folder-qa");
  await runtime.handleText("Mavzu: yillik natijalar. Matn tayyor.", (content) => replies.push(content), "desktop-folder-qa");

  const target = path.join("Desktop", "Yangi hisobotlar");
  assert.equal(executed[0].type, "create_folder");
  assert.equal(executed[1].type, "create_file");
  assert.equal(executed[1].directory, target);
  assert.match(replies[0], /mavzusi/i);
  assert.match(replies[1], /Yaratildi/);
});

test("/find buyrug'i fayl ro'yxatini chatga qaytaradi", async (t) => {
  const root = fixture(t);
  const runtime = createKvantRuntime({ sessionPath: path.join(root, "missing.session") });
  const replies = [];
  await runtime.handleText(`/find ${root} node .json`, (content) => replies.push(content), "test-find");

  assert.equal(replies.length, 1);
  assert.match(replies[0], /package\.json/);
});

test("/find papkalarni ham topadi va yo'q narsa uchun aniq xabar beradi", async (t) => {
  const root = fixture(t);
  const runtime = createKvantRuntime({ sessionPath: path.join(root, "missing.session") });
  const replies = [];
  await runtime.handleText(`/find ${root} node`, (content) => replies.push(content), "test-folder");
  await runtime.handleText(`/find ${root} mavjud-bo'lmagan-nom-74921`, (content) => replies.push(content), "test-missing");

  assert.match(replies[0], /node.*\(papka\)/);
  assert.equal(replies[1], "Bunday nomdagi papka yoki fayl kompyuterdan topilmadi");
});

test("/read buyrug'i fayl mazmunini chatga qaytaradi", async (t) => {
  const root = fixture(t);
  const runtime = createKvantRuntime({ sessionPath: path.join(root, "missing.session") });
  const replies = [];
  await runtime.handleText(`/read ${path.join(root, "node")} package.json`, (content) => replies.push(content), "test-read");

  assert.equal(replies.length, 1);
  assert.match(replies[0], /runtime-test/);
});

test("/help yangi universal buyruqlarni ko'rsatadi", async (t) => {
  const root = fixture(t);
  const runtime = createKvantRuntime({ sessionPath: path.join(root, "missing.session") });
  const replies = [];
  await runtime.handleText("/help", (content) => replies.push(content), "test-help");

  assert.match(replies[0], /\/apps/);
  assert.match(replies[0], /\/find/);
  assert.match(replies[0], /\/read/);
  assert.match(replies[0], /\/youtube/);
});

test("Office savollari ketma-ket beriladi, draft saqlanadi va javobgacha fayl yaratilmaydi", async (t) => {
  const root = fixture(t);
  const pendingSeen = [];
  const executed = [];
  let turn = 0;
  const runtime = createKvantRuntime({
    sessionPath: path.join(root, "missing.session"),
    askKvant: async ({ pending }) => {
      pendingSeen.push(pending);
      turn += 1;
      if (turn === 1) {
        return {
          action: "ask_user",
          askedFor: "office_details",
          officeDraft: {
            app: "word",
            query: "Tilxat",
            directory: root,
            data: { document_type: "letter", recipient: "Iroda", reason: "Kechikishim" },
          },
          reply: "Tilxat kimdan bo'ladi?",
        };
      }
      if (turn === 2) {
        return {
          action: "ask_user",
          askedFor: "office_details",
          officeDraft: { data: { recipient: "Iroda", sender: "O'rolboy" } },
          reply: "Sababi nima?",
        };
      }
      return {
        action: "computer",
        operations: [{
          type: "create_file",
          app: "word",
          query: "Tilxat",
          directory: root,
          open: false,
          data: {
            document_type: "letter",
            sender: "O'rolboy",
            recipient: "Iroda",
            reason: "Kechikishim",
            body: "Bugun kechikaman. Kechikishim uchun uzr so'rayman.",
          },
        }],
      };
    },
    computerApi: {
      executeOperations: async (operations) => {
        executed.push(operations);
        return "Yaratildi va ochildi.";
      },
    },
  });
  const replies = [];

  await runtime.handleText("Irodaga kechikishim sabab xat yarat", (content) => replies.push(content), "office-flow");
  assert.match(replies[0], /Kimga yozyapsiz/);
  assert.doesNotMatch(replies[0], /Kimdan yozilyapti|maqsadi va sababi/);
  assert.equal(executed.length, 0);

  await runtime.handleText("Iroda", (content) => replies.push(content), "office-flow");
  assert.match(replies[1], /Xat maqsadi va sababi/);
  assert.equal(executed.length, 0);

  await runtime.handleText("Ish jamg'armasi uzaygani", (content) => replies.push(content), "office-flow");
  assert.equal(pendingSeen[2].askedFor, "office_details");
  assert.equal(pendingSeen[2].officeFormalFlow, true);
  assert.equal(pendingSeen[2].officeDraft.query, "Tilxat");
  assert.equal(pendingSeen[2].officeDraft.data.document_type, "letter");
  assert.equal(pendingSeen[2].officeDraft.data.recipient, "Iroda");
  assert.equal(pendingSeen[2].officeDraft.data.sender, "O'rolboy");
  assert.equal(executed.length, 1);
  assert.equal(executed[0][0].data.sender, "O'rolboy");
  assert.equal(replies[2], "Yaratildi va ochildi.");
});

test("AI to'liq bo'lmagan create_file qaytarsa runtime aniqlashtiruvchi savol beradi", async (t) => {
  const root = fixture(t);
  let executions = 0;
  const runtime = createKvantRuntime({
    sessionPath: path.join(root, "missing.session"),
    askKvant: async () => ({
      action: "computer",
      operations: [{
        type: "create_file",
        app: "word",
        query: "Tilxat",
        directory: root,
        data: { document_type: "letter", sender: "O'rolboy" },
      }],
      reply: "Yaratildi.",
    }),
    computerApi: {
      executeOperations: async () => {
        executions += 1;
        return "Yaratildi.";
      },
    },
  });
  const replies = [];

  await runtime.handleText("Tilxat yarat", (content) => replies.push(content), "office-guard");
  assert.equal(executions, 0);
  assert.match(replies[0], /Kimga yozyapsiz/);
  assert.doesNotMatch(replies[0], /Kimdan yozilyapti|maqsadi va sababi/);
  assert.doesNotMatch(replies[0], /Yaratildi/);
  assert.deepEqual(fs.readdirSync(root), ["node"]);
});

test("AI formal Word draft qaytarmasa ham ariza uchun majburiy savollar beriladi", async (t) => {
  const root = fixture(t);
  let executions = 0;
  const runtime = createKvantRuntime({
    sessionPath: path.join(root, "missing.session"),
    askKvant: async () => ({
      action: "ask_user",
      askedFor: "office_details",
      reply: "Qo'shimcha ma'lumot kerak.",
    }),
    computerApi: {
      executeOperations: async () => {
        executions += 1;
        return "Yaratildi.";
      },
    },
  });
  const replies = [];

  await runtime.handleText("Ariza yoz", (content) => replies.push(content), "ariza-no-draft");
  assert.equal(executions, 0);
  assert.match(replies[0], /Arizani kimga yubormoqchisiz/);
  assert.doesNotMatch(replies[0], /Ariza beruvchining|doimiy yashash manzili|Arizaning aniq sababi/);
});

test("AI to'liq ariza qaytarsa ham birinchi savol-javobsiz fayl yaratilmaydi", async (t) => {
  const root = fixture(t);
  const pendingSeen = [];
  const executed = [];
  let turn = 0;
  const completeOperation = {
    type: "create_file",
    app: "word",
    query: "Ariza",
    directory: root,
    open: false,
    data: {
      document_type: "ariza",
      sender: "Ozodbek Karimov, 2-kurs talabasi",
      sender_address: "Toshkent viloyati, Zangiota tumani, Qipchoq MFY, Navoiy ko'chasi, 12-uy",
      recipient: "Ahmadjon Aliyev, kafedra mudiri",
      reason: "Ta'til olish",
      body: "Ta'til olish uchun ariza.",
    },
  };
  const runtime = createKvantRuntime({
    sessionPath: path.join(root, "missing.session"),
    askKvant: async ({ pending }) => {
      pendingSeen.push(pending);
      turn += 1;
      return turn === 2
        ? {
            action: "computer",
            operations: [{
              ...completeOperation,
              data: { ...completeOperation.data, sender: "Ozodbek Karimov, 2-kurs talabasi" },
            }],
          }
        : { action: "computer", operations: [completeOperation] };
    },
    computerApi: {
      executeOperations: async (operations) => {
        executed.push(operations);
        return "Ariza yaratildi va ochildi.";
      },
    },
  });
  const replies = [];

  await runtime.handleText("Ariza yoz", (content) => replies.push(content), "ariza-questionnaire");
  assert.equal(executed.length, 0);
  assert.match(replies[0], /Arizani kimga yubormoqchisiz/);
  assert.doesNotMatch(replies[0], /Ariza beruvchining|doimiy yashash manzili|Arizaning aniq sababi/);

  const fullAnswer = "Kimga: Ahmadjon Aliyev, kafedra mudiri. Kimdan: Ozodbek Karimov, 2-kurs talabasi. Manzil: Toshkent viloyati, Zangiota tumani, Qipchoq MFY, Navoiy ko'chasi, 12-uy. Maqsad: ta'til olish.";
  await runtime.handleText(
    fullAnswer,
    (content) => replies.push(content),
    "ariza-questionnaire",
  );
  assert.equal(pendingSeen[1].officeFormalFlow, true);
  assert.equal(pendingSeen[1].officeDraft.data.recipient, fullAnswer);
  assert.equal(pendingSeen[1].officeDraft.data.sender_address, undefined);
  assert.equal(executed.length, 1);
  assert.equal(executed[0][0].data.recipient, "Ahmadjon Aliyev, kafedra mudiri");
  assert.equal(executed[0][0].data.reason, "Ta'til olish");
  assert.equal(executed[0][0].data.sender_address, "Toshkent viloyati, Zangiota tumani, Qipchoq MFY, Navoiy ko'chasi, 12-uy");
  assert.equal(replies[1], "Ariza yaratildi va ochildi.");
});

test("Ariza va tilxat javoblari ketma-ket saqlanadi va barcha maydonlar to'lgach yaratiladi", async (t) => {
  const root = fixture(t);
  const cases = [
    {
      type: "ariza",
      query: "Ta'til arizasi",
      command: "Ariza yoz",
      fields: ["recipient", "sender", "sender_address", "reason"],
      values: ["Ahmadjon Aliyev, kafedra mudiri", "Ozodbek Karimov, 2-kurs talabasi", "Toshkent viloyati, Zangiota tumani, Qipchoq MFY, Navoiy ko'chasi, 12-uy", "ta'til olish"],
      questions: [/Arizani kimga yubormoqchisiz/, /Ariza beruvchining F\.I\.Sh\./, /doimiy yashash manzili/, /Arizaning aniq sababi/],
    },
    {
      type: "tilxat",
      query: "Qarz tilxati",
      command: "Tilxat yoz",
      fields: ["recipient", "sender", "sender_details", "reason", "amount_or_item", "deadline"],
      values: ["IIB Innovatsion banki", "O'rolboy Jumanazarov", "Toshkent shahari, Yunusobod tumani, muhandis", "qarzni qaytarish", "5 000 000 so'm", "2027-yil 1-martga"],
      questions: [/Tilxat kimga yoki qaysi tashkilotga/, /Tilxat beruvchining F\.I\.Sh\./, /yashash manzili, ish joyi va lavozimi/, /qanday majburiyat yoki holat/, /Qancha summa yoki qaysi buyum/, /qaysi sana yoki muddatgacha/],
    },
  ];

  for (const spec of cases) {
    const pendingSeen = [];
    const executed = [];
    let turn = 0;
    const data = { document_type: spec.type };
    spec.fields.forEach((field, index) => { data[field] = spec.values[index]; });
    const runtime = createKvantRuntime({
      sessionPath: path.join(root, "missing.session"),
      askKvant: async ({ pending }) => {
        pendingSeen.push(pending);
        if (turn === 0) {
          turn += 1;
          return {
            action: "ask_user",
            askedFor: "office_details",
            officeDraft: { app: "word", query: spec.query, directory: root, data: { document_type: spec.type } },
          };
        }
        const index = turn - 1;
        turn += 1;
        if (index < spec.fields.length - 1) {
          return {
            action: "ask_user",
            askedFor: "office_details",
            officeDraft: { data: { [spec.fields[index]]: spec.values[index] } },
          };
        }
        return {
          action: "computer",
          operations: [{ type: "create_file", app: "word", query: spec.query, directory: root, open: false, data: { ...data } }],
        };
      },
      computerApi: {
        executeOperations: async (operations) => {
          executed.push(operations);
          return "Yaratildi va ochildi.";
        },
      },
    });
    const replies = [];
    const session = `formal-${spec.type}`;

    await runtime.handleText(spec.command, (content) => replies.push(content), session);
    assert.match(replies[0], spec.questions[0]);
    assert.equal(executed.length, 0);

    for (let index = 0; index < spec.fields.length; index += 1) {
      await runtime.handleText(spec.values[index], (content) => replies.push(content), session);
      const saved = pendingSeen[index + 1].officeDraft;
      assert.equal(saved.query, spec.query);
      assert.equal(saved.data.document_type, spec.type);
      for (let previous = 0; previous < index; previous += 1) {
        assert.equal(saved.data[spec.fields[previous]], spec.values[previous]);
      }
      if (index < spec.fields.length - 1) {
        assert.match(replies[index + 1], spec.questions[index + 1]);
        assert.equal(executed.length, 0);
      }
    }

    assert.equal(executed.length, 1);
    assert.deepEqual(executed[0][0].data, data);
  }
});

test("Ariza javoblari AI takrorlasa ham bir marta saqlanadi va hujjat darhol yaratiladi", async (t) => {
  const root = fixture(t);
  const fields = ["recipient", "sender", "sender_address", "reason"];
  const questions = [
    /Arizani kimga yubormoqchisiz/,
    /Ariza beruvchining F\.I\.Sh\./,
    /doimiy yashash manzili/,
    /Arizaning aniq sababi/,
  ];

  for (const address of ["Qipchoq", "Mavjud emas"]) {
    const pendingSeen = [];
    const executed = [];
    const replies = [];
    let turn = 0;
    const runtime = createKvantRuntime({
      sessionPath: path.join(root, `missing-${address}.session`),
      askKvant: async ({ pending }) => {
        pendingSeen.push(JSON.parse(JSON.stringify(pending)));
        turn += 1;
        if (turn === 1) {
          return {
            action: "ask_user",
            askedFor: "office_details",
            officeDraft: { app: "word", query: "Ariza", directory: root, data: { document_type: "ariza" } },
          };
        }
        return {
          action: "ask_user",
          askedFor: "office_details",
          officeDraft: { data: { recipient: "", sender: "", sender_address: "", reason: "" } },
          reply: "Arizani kimga yubormoqchisiz?",
        };
      },
      computerApi: {
        executeOperations: async (operations) => {
          executed.push(operations);
          return "Ariza yaratildi va ochildi.";
        },
      },
    });
    const session = `ariza-no-loop-${address}`;
    const answers = ["Ahmadjon Aliyev", "Ozodbek Karimov", address, "Ta'til olish"];

    await runtime.handleText("Ariza yoz", (content) => replies.push(content), session);
    assert.match(replies[0], questions[0]);

    for (let index = 0; index < answers.length; index += 1) {
      await runtime.handleText(answers[index], (content) => replies.push(content), session);
      assert.equal(pendingSeen[index + 1].officeDraft.data[fields[index]], answers[index]);
      if (index < questions.length - 1) {
        assert.match(replies[index + 1], questions[index + 1]);
        assert.doesNotMatch(replies[index + 1], questions[index]);
        assert.equal(executed.length, 0);
      }
    }

    assert.equal(executed.length, 1);
    assert.deepEqual(executed[0][0].data, {
      document_type: "ariza",
      recipient: answers[0],
      sender: answers[1],
      sender_address: address,
      reason: answers[3],
    });
    assert.equal(replies.at(-1), "Ariza yaratildi va ochildi.");
    assert.equal(new Set(replies.slice(0, -1)).size, 4);
  }
});

test("AI aniq Excel buyrug'isiz Excel faylini yaratib yubormaydi", async (t) => {
  const root = fixture(t);
  let executions = 0;
  const runtime = createKvantRuntime({
    sessionPath: path.join(root, "missing.session"),
    askKvant: async () => ({ action: "computer", operations: [excelOperation(root)], reply: "Yaratildi." }),
    computerApi: {
      executeOperations: async () => {
        executions += 1;
        return "Yaratildi.";
      },
    },
  });
  const replies = [];

  await runtime.handleText("Mahsulotlar hisobotini tayyorla", (content) => replies.push(content), "excel-implicit");

  assert.equal(executions, 0);
  assert.match(replies[0], /faqat aniq buyruq bilan yarataman/i);
  assert.match(replies[0], /Excel'da mahsulotlar jadvalini yarat/);
  assert.equal(fs.existsSync(path.join(root, "Mahsulotlar.xlsx")), false);
});

test("Aniq Excel jadval yaratish buyrug'i bajariladi", async (t) => {
  const root = fixture(t);
  const executed = [];
  const runtime = createKvantRuntime({
    sessionPath: path.join(root, "missing.session"),
    askKvant: async () => ({ action: "computer", operations: [excelOperation(root)], reply: "Yaratildi." }),
    computerApi: {
      executeOperations: async (operations) => {
        executed.push(operations);
        return "Yaratildi.";
      },
    },
  });
  const replies = [];

  await runtime.handleText("Excel'da mahsulotlar jadvalini formula bilan yarat", (content) => replies.push(content), "excel-explicit");

  assert.equal(executed.length, 1);
  assert.equal(executed[0][0].app, "excel");
  assert.equal(replies[0], "Yaratildi.");
});

test("Office formati savoldan keyin foydalanuvchi Excel deb tanlashi ruxsat etiladi", async (t) => {
  const root = fixture(t);
  let turn = 0;
  let executions = 0;
  const runtime = createKvantRuntime({
    sessionPath: path.join(root, "missing.session"),
    askKvant: async ({ pending }) => {
      turn += 1;
      if (turn === 1) {
        return { action: "ask_user", askedFor: "office_format", reply: "Qaysi Office dasturi kerak?" };
      }
      assert.equal(pending.askedFor, "office_format");
      return { action: "computer", operations: [excelOperation(root)], reply: "Yaratildi." };
    },
    computerApi: {
      executeOperations: async () => {
        executions += 1;
        return "Yaratildi.";
      },
    },
  });
  const replies = [];

  await runtime.handleText("Hisobot tayyorla", (content) => replies.push(content), "excel-format");
  await runtime.handleText("Excel", (content) => replies.push(content), "excel-format");

  assert.equal(executions, 1);
  assert.equal(replies.length, 2);
});

test("Noaniq so'rovda AI tanlagan Excel draft ham saqlanmaydi", async (t) => {
  const root = fixture(t);
  let executions = 0;
  const runtime = createKvantRuntime({
    sessionPath: path.join(root, "missing.session"),
    askKvant: async () => ({
      action: "ask_user",
      askedFor: "office_details",
      officeDraft: { app: "excel", query: "Mahsulotlar", directory: root, data: { title: "Mahsulotlar" } },
      reply: "Ustunlar va ma'lumotlarni ayting.",
    }),
    computerApi: {
      executeOperations: async () => {
        executions += 1;
        return "Yaratildi.";
      },
    },
  });
  const replies = [];

  await runtime.handleText("Jadval tayyorla", (content) => replies.push(content), "excel-draft-blocked");

  assert.equal(executions, 0);
  assert.match(replies[0], /Hech qanday fayl yaratilmadi/);
});

test("Aniq Excel buyrug'idagi keyingi ma'lumot javobi qayta ruxsat so'ramasdan qabul qilinadi", async (t) => {
  const root = fixture(t);
  let turn = 0;
  const executed = [];
  const runtime = createKvantRuntime({
    sessionPath: path.join(root, "missing.session"),
    askKvant: async ({ pending }) => {
      turn += 1;
      if (turn === 1) {
        return { action: "computer", operations: [excelOperation(root, { rows: [] })], reply: "Yaratildi." };
      }
      assert.equal(pending.officeExplicit, true);
      assert.equal(pending.officeDraft.app, "excel");
      return { action: "computer", operations: [excelOperation(root)], reply: "Yaratildi." };
    },
    computerApi: {
      executeOperations: async (operations) => {
        executed.push(operations);
        return "Yaratildi.";
      },
    },
  });
  const replies = [];

  await runtime.handleText("Excel'da mahsulotlar jadvalini yarat", (content) => replies.push(content), "excel-followup");
  assert.equal(executed.length, 0);
  assert.match(replies[0], /ma'lumotlar/i);

  await runtime.handleText("Olma 2, Banan 3", (content) => replies.push(content), "excel-followup");
  assert.equal(executed.length, 1);
});

test("Mualliflik belgisisiz so'rovi Office operatsiyasiga deterministik qo'llanadi", async (t) => {
  const root = fixture(t);
  const executed = [];
  const runtime = createKvantRuntime({
    sessionPath: path.join(root, "missing.session"),
    askKvant: async () => ({
      action: "computer",
      operations: [{
        type: "create_file",
        app: "word",
        query: "Xat",
        directory: root,
        open: false,
        data: { document_type: "letter", sender: "Ozod", recipient: "Ahmad", reason: "Ta'til", body: "Ta'til olish uchun ariza." },
      }],
      reply: "Yaratildi.",
    }),
    computerApi: {
      executeOperations: async (operations) => {
        executed.push(operations);
        return "Yaratildi.";
      },
    },
  });
  const replies = [];

  await runtime.handleText("Word'da xat yarat, mualliflik belgisisiz", (content) => replies.push(content), "office-no-brand");
  assert.equal(executed.length, 0);
  assert.match(replies[0], /Kimga yozyapsiz/);

  await runtime.handleText("Ahmadga, Ozoddan, ta'til olish uchun", (content) => replies.push(content), "office-no-brand");
  assert.equal(executed.length, 1);
  assert.equal(executed[0][0].data.branding, false);
});

function projectAiFixture(directory, calls, options = {}) {
  let turn = 0;
  return {
    calls,
    askKvant: async (request) => {
      turn += 1;
      calls.push(request);
      if (turn === 1 && !options.skipAnalysis) {
        return {
          action: "project_analyze",
          projectDraft: { directory, stack: options.stack || "Vanilla JS / HTML / CSS" },
          reply: "Tahlil qilyapman.",
        };
      }
      if (turn === (options.skipAnalysis ? 1 : 2) || options.revise && turn === 3) {
        return {
          action: "project_plan",
          projectDraft: {
            directory,
            stack: options.stack || "Vanilla JS / HTML / CSS",
            summary: options.summary || "AI tanlagan sahifa, stil va skript modullari.",
            changes: options.changes || (options.revise && turn === 3
              ? [{ path: "style.scss", content: "body { margin: 0; }" }]
              : [
                  { path: "index.html", content: "<!doctype html>\n<main>Salom</main>" },
                  { path: "style.css", content: "body { margin: 0; }" },
                  { path: "script.js", content: "console.log('ready');" },
                  { path: "package.json", content: JSON.stringify({ name: path.basename(directory), private: true }, null, 2) },
                ]),
          },
          reply: "Bajarildi!",
        };
      }
      if (options.failReplan) throw new Error("AI vaqtincha ishlamayapti");
      return { action: "project_analyze", projectDraft: { directory }, reply: "Tahlilni boshlayman." };
    },
  };
}

for (const confirmation of ["ha", "roziman", "tayyorla", "boshla"]) {
  test(`"${confirmation}" tasdig'i qayta tahlilsiz haqiqiy loyiha fayllarini yaratadi`, async (t) => {
    const root = fixture(t);
    const directory = path.join(root, "confirmed-site");
    const calls = [];
    let analyses = 0;
    let applies = 0;
    const ai = projectAiFixture(directory, calls);
    const runtime = createKvantRuntime({
      sessionPath: path.join(root, "missing.session"),
      askKvant: ai.askKvant,
      projectApi: {
        analyzeProjectTarget: async (...args) => {
          analyses += 1;
          return projectAgent.analyzeProjectTarget(...args);
        },
        applyProjectPlan: async (...args) => {
          applies += 1;
          return projectAgent.applyProjectPlan(...args);
        },
      },
    });
    const replies = [];

    await runtime.handleText(`${directory} manzilida sayt loyihasini tuz`, (content) => replies.push(content), `project-${confirmation}`);
    assert.equal(calls.length, 2);
    assert.equal(analyses, 1);
    assert.equal(applies, 0);
    assert.equal(fs.existsSync(directory), false);
    assert.match(replies[0], /rozimisiz\?/i);
    assert.doesNotMatch(replies[0], /Bajarildi/);
    assert.equal(calls[1].projectAnalysis.exists, false);

    await runtime.handleText(confirmation, (content) => replies.push(content), `project-${confirmation}`);
    assert.equal(calls.length, 2);
    assert.equal(analyses, 1);
    assert.equal(applies, 1);
    assert.ok(fs.statSync(directory).isDirectory());
    assert.match(fs.readFileSync(path.join(directory, "index.html"), "utf8"), /Salom/);
    assert.ok(fs.readFileSync(path.join(directory, "package.json"), "utf8").trim().length > 0);
    assert.match(replies[1], /Bajarildi/);
    assert.ok(replies[1].includes(path.join(directory, "index.html")));
  });
}

test("AI to'g'ridan reja qaytarsa ham aynan uning dinamik yo'llari saqlanadi", async (t) => {
  const root = fixture(t);
  const directory = path.join(root, "dynamic-game");
  const calls = [];
  const runtime = createKvantRuntime({
    sessionPath: path.join(root, "missing.session"),
    askKvant: async (request) => {
      calls.push(request);
      return {
        action: "project_plan",
        projectDraft: {
          directory,
          stack: "Phaser 3 + TypeScript",
          summary: "O'yin sikli, to'qnashuv va obyektlar alohida tizimlarga ajratiladi.",
          changes: [
            { path: "game/systems/collision.ts", content: "export const collides = (a: number, b: number) => a === b;" },
            { path: "game/entities/player.ts", content: "export class Player { health = 100; }" },
          ],
        },
        reply: "Bajarildi!",
      };
    },
  });
  const replies = [];

  await runtime.handleText(`${directory} manzilida oddiy o'yin yarat`, (content) => replies.push(content), "project-direct-plan");
  assert.equal(calls.length, 1);
  assert.equal(fs.existsSync(directory), false);
  assert.match(replies[0], /game\/systems\/collision\.ts/);
  assert.match(replies[0], /game\/entities\/player\.ts/);
  assert.match(replies[0], /O'yin sikli/);
  assert.doesNotMatch(replies[0], /src\/components|App\.jsx|index\.html/);
  assert.match(replies[0], /yaratishga rozimisiz\?/i);
  assert.doesNotMatch(replies[0], /Bajarildi/);

  await runtime.handleText("ha", (content) => replies.push(content), "project-direct-plan");
  assert.equal(calls.length, 1);
  assert.ok(fs.existsSync(path.join(directory, "game", "systems", "collision.ts")));
  assert.equal(fs.existsSync(path.join(directory, "src", "components")), false);
});

test("Onlayn do'kon arxitekturasi AI rejasidan tasdiqdan keyin yaratiladi", async (t) => {
  const root = fixture(t);
  const directory = path.join(root, "online-store");
  const calls = [];
  const changes = [
    { path: "src/pages/index.astro", content: "---\nimport ProductCard from '../components/ProductCard.astro';\n---\n<ProductCard name=\"Olma\" />" },
    { path: "src/components/ProductCard.astro", content: "---\nconst { name } = Astro.props;\n---\n<article>{name}</article>" },
    { path: "src/lib/cart.ts", content: "export const cart: string[] = [];\nexport function add(item: string) { cart.push(item); }" },
    { path: "src/styles/store.css", content: "body { font-family: system-ui; margin: 0; }" },
    { path: "package.json", content: JSON.stringify({ name: "online-store", scripts: { dev: "astro dev" } }, null, 2) },
  ];
  const ai = projectAiFixture(directory, calls, {
    stack: "Astro + TypeScript",
    summary: "Katalog sahifasi, mahsulot kartasi, savat holati va uslub alohida qatlamlarda turadi.",
    changes,
  });
  const runtime = createKvantRuntime({ sessionPath: path.join(root, "missing.session"), askKvant: ai.askKvant });
  const replies = [];

  await runtime.handleText(`${directory} manzilida onlayn do'kon uchun frontend arxitektura qur`, (content) => replies.push(content), "project-store");
  assert.equal(calls.length, 2);
  assert.equal(calls[1].projectAnalysis.directories.length, 0);
  assert.equal(fs.existsSync(directory), false);
  assert.match(replies[0], /Katalog sahifasi/);
  assert.match(replies[0], /src\/pages\/index\.astro/);
  assert.match(replies[0], /src\/lib\/cart\.ts/);
  assert.doesNotMatch(replies[0], /App\.jsx|app\.js/);
  assert.match(replies[0], /yaratishga rozimisiz\?/i);

  await runtime.handleText("roziman", (content) => replies.push(content), "project-store");
  assert.equal(calls.length, 2);
  for (const change of changes) {
    assert.ok(fs.readFileSync(path.join(directory, ...change.path.split("/")), "utf8").trim().length > 0);
  }
  assert.match(replies[1], /Bajarildi/);
});

test("Loyiha rejasi rad etilsa fayl yaratilmaydi va AI qayta chaqirilmaydi", async (t) => {
  const root = fixture(t);
  const directory = path.join(root, "cancelled-site");
  const calls = [];
  const ai = projectAiFixture(directory, calls);
  const runtime = createKvantRuntime({ sessionPath: path.join(root, "missing.session"), askKvant: ai.askKvant });
  const replies = [];

  await runtime.handleText(`${directory} saytini tuz`, (content) => replies.push(content), "project-cancel");
  await runtime.handleText("yo'q", (content) => replies.push(content), "project-cancel");

  assert.equal(calls.length, 2);
  assert.equal(fs.existsSync(directory), false);
  assert.match(replies[1], /Bekor qilindi/);
});

test("Noaniq tasdiq AI tahlil sikliga qaytsa ham pendingPlan saqlanadi", async (t) => {
  const root = fixture(t);
  const directory = path.join(root, "pending-site");
  const calls = [];
  let analyses = 0;
  const ai = projectAiFixture(directory, calls);
  const runtime = createKvantRuntime({
    sessionPath: path.join(root, "missing.session"),
    askKvant: ai.askKvant,
    projectApi: {
      analyzeProjectTarget: async (...args) => {
        analyses += 1;
        return projectAgent.analyzeProjectTarget(...args);
      },
    },
  });
  const replies = [];

  await runtime.handleText(`${directory} veb-sayt yarat`, (content) => replies.push(content), "project-pending");
  await runtime.handleText("Buni o'ylab ko'raman", (content) => replies.push(content), "project-pending");

  assert.equal(analyses, 1);
  assert.equal(fs.existsSync(directory), false);
  assert.match(replies[1], /Reja saqlanib turibdi/);
  assert.match(replies[1], /Qayta tahlil qilinmaydi/);
});

test("Reja tuzatish tasdiqdan oldin saqlanadi va keyin bajariladi", async (t) => {
  const root = fixture(t);
  const directory = path.join(root, "revised-site");
  const calls = [];
  const ai = projectAiFixture(directory, calls, { revise: true });
  const runtime = createKvantRuntime({ sessionPath: path.join(root, "missing.session"), askKvant: ai.askKvant });
  const replies = [];

  await runtime.handleText(`${directory} saytini yarat`, (content) => replies.push(content), "project-revise");
  await runtime.handleText("CSS o'rniga SCSS ishlat", (content) => replies.push(content), "project-revise");
  assert.equal(fs.existsSync(directory), false);
  assert.match(replies[1], /style\.scss/);
  assert.match(replies[1], /rozimisiz\?/i);

  await runtime.handleText("roziman", (content) => replies.push(content), "project-revise");
  assert.equal(calls.length, 3);
  assert.equal(fs.existsSync(path.join(directory, "style.scss")), true);
  assert.equal(fs.existsSync(path.join(directory, "style.css")), false);
});

test("Dasturlash so'rovi Word yaratishiga yo'naltirilmaydi", async (t) => {
  const root = fixture(t);
  const directory = path.join(root, "not-office-site");
  const calls = [];
  const ai = projectAiFixture(directory, calls, { skipAnalysis: true });
  let officeExecutions = 0;
  const runtime = createKvantRuntime({
    sessionPath: path.join(root, "missing.session"),
    askKvant: async (request) => {
      if (calls.length === 0) {
        calls.push(request);
        return {
          action: "computer",
          operations: [{ type: "create_file", app: "word", query: "index.html", directory: root }],
          reply: "Word yaratildi.",
        };
      }
      return ai.askKvant(request);
    },
    computerApi: {
      executeOperations: async () => {
        officeExecutions += 1;
        return "Word yaratildi.";
      },
    },
  });
  const replies = [];

  await runtime.handleText(`${directory} manzilida index.html sayt faylini yarat`, (content) => replies.push(content), "project-not-office");
  assert.match(replies[0], /rozimisiz\?/i);
  await runtime.handleText("ha", (content) => replies.push(content), "project-not-office");

  assert.equal(officeExecutions, 0);
  assert.ok(fs.existsSync(path.join(directory, "index.html")));
});
