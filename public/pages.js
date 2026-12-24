// Language switch for the policy pages. Each page holds its text in both languages; one is shown at a time.
(() => {
  const translations = window.shaktiTranslations;
  let language = localStorage.getItem("shakti-language") === "kn" ? "kn" : "en";

  function t(key) {
    return translations[language].ui[key] || translations.en.ui[key] || key;
  }

  function apply() {
    document.documentElement.lang = language;
    document.title = `${t(document.body.dataset.titleKey)} — Shakti Spandana`;
    document.querySelectorAll("[data-i18n]").forEach((element) => {
      element.textContent = t(element.dataset.i18n);
    });
    document.querySelectorAll("[data-i18n-aria]").forEach((element) => {
      element.setAttribute("aria-label", t(element.dataset.i18nAria));
    });
    document.querySelectorAll("[data-lang]").forEach((element) => {
      element.hidden = element.dataset.lang !== language;
    });
    const toggle = document.querySelector("#language-toggle");
    toggle.textContent = language === "en" ? "ಕನ್ನಡ" : "English";
    toggle.lang = language === "en" ? "kn" : "en";
    toggle.setAttribute("aria-label", t(language === "en" ? "switchToKannada" : "switchToEnglish"));
  }

  // The contact page links to WhatsApp only when a number is set.
  const whatsappUrl = window.shaktiSite.whatsappUrl();
  document.querySelectorAll("[data-whatsapp-link]").forEach((link) => {
    if (whatsappUrl) link.href = whatsappUrl;
    else link.closest("[data-whatsapp-row]").hidden = true;
  });
  document.querySelectorAll("[data-whatsapp-missing]").forEach((element) => {
    element.hidden = Boolean(whatsappUrl);
  });

  document.querySelector("#language-toggle").addEventListener("click", () => {
    language = language === "en" ? "kn" : "en";
    localStorage.setItem("shakti-language", language);
    apply();
  });
  document.querySelector("#year").textContent = String(new Date().getFullYear());
  apply();
})();
