require("dotenv").config();

const readline = require("node:readline/promises");
const { createKvantRuntime } = require("./runtime");

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});
const runtime = createKvantRuntime({
  onStatus: (status) => console.log(status),
  onAuth: async (kind) => {
    const prompts = {
      phoneNumber: "Telefon raqamingiz (+998...): ",
      phoneCode: "Telegram'dan kelgan kod: ",
      password: "Ikki bosqichli parol: ",
    };
    return rl.question(prompts[kind] || "Telegram ma'lumoti: ");
  },
});

let closing = false;

async function shutdown() {
  if (closing) {
    return;
  }
  closing = true;
  try {
    await runtime.stop();
  } finally {
    rl.close();
    process.exitCode = 0;
  }
}

process.once("SIGINT", () => {
  void shutdown();
});

async function main() {
  console.log(runtime.HELP_TEXT);
  await runtime.start();
  console.warn("DIQQAT: .kvant.session fayli akkauntingizga to'liq kirish beradi. Uni hech kimga bermang.");

  while (!closing) {
    let text;
    try {
      text = (await rl.question("\nkvant> ")).trim();
    } catch (error) {
      if (error.code === "ERR_USE_AFTER_CLOSE" || closing) {
        return;
      }
      throw error;
    }
    if (!text) {
      continue;
    }
    if (text.toLowerCase() === "/exit" || text.toLowerCase() === "/quit") {
      return;
    }

    const reply = async (content) => console.log(`\nKvant: ${content}`);
    await runtime.handleText(text, reply);
  }
}

main()
  .catch(async (error) => {
    if (closing) {
      return;
    }
    console.error("Kvant ishlamadi:", error);
    await shutdown();
    process.exitCode = 1;
  })
  .finally(async () => {
    await shutdown();
  });
