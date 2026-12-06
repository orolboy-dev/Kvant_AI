const api = window.kvantAuth;
const form = document.querySelector("#authForm");
const input = document.querySelector("#authInput");
const title = document.querySelector("#authTitle");
const description = document.querySelector("#authDescription");
const cancelButton = document.querySelector("#cancelButton");

const prompts = {
  phoneNumber: {
    title: "Telefon raqami",
    description: "Telegram hisobingizdagi telefon raqamini +998... formatida kiriting.",
    type: "tel",
    placeholder: "+998901234567",
  },
  phoneCode: {
    title: "Telegram kodi",
    description: "Telegram ilovasiga kelgan besh xonali kirish kodini kiriting.",
    type: "text",
    placeholder: "12345",
  },
  password: {
    title: "Ikki bosqichli parol",
    description: "Hisobingizda ikki bosqichli tasdiqlash yoqilgan bo'lsa, parolni kiriting.",
    type: "password",
    placeholder: "Parol",
  },
};

if (api) {
  api.onPrompt((kind) => {
    const prompt = prompts[kind] || prompts.phoneNumber;
    title.textContent = prompt.title;
    description.textContent = prompt.description;
    input.type = prompt.type;
    input.placeholder = prompt.placeholder;
    input.value = "";
    input.focus();
  });
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const value = input.value.trim();
  if (value && api) api.submit(value);
});

cancelButton.addEventListener("click", () => {
  if (api) api.cancel();
});
