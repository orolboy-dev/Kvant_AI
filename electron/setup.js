const api = window.kvantSetup;
const form = document.querySelector("#setupForm");
const error = document.querySelector("#error");
const saveButton = document.querySelector("#saveButton");
const cancelButton = document.querySelector("#cancelButton");
const fields = {
  apiId: document.querySelector("#apiId"),
  apiHash: document.querySelector("#apiHash"),
  phone: document.querySelector("#phone"),
  geminiKey: document.querySelector("#geminiKey"),
  model: document.querySelector("#model"),
};

if (api) {
  api.getConfig().then((config) => {
    for (const [key, element] of Object.entries(fields)) {
      element.value = config[key] || "";
    }
    fields.apiId.focus();
  }).catch((reason) => {
    error.textContent = reason.message;
  });
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!api) return;

  error.textContent = "";
  saveButton.disabled = true;
  const config = Object.fromEntries(Object.entries(fields).map(([key, element]) => [key, element.value]));
  try {
    await api.save(config);
  } catch (reason) {
    error.textContent = String(reason.message || reason).replace(/^Error invoking remote method '[^']+':\s*/, "");
    saveButton.disabled = false;
  }
});

cancelButton.addEventListener("click", () => {
  if (api) api.cancel();
});
