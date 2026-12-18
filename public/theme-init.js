(function () {
  try {
    var saved = JSON.parse(localStorage.getItem("melojam.appearance") || "{}");
    var themes = ["graphite", "tide", "ember", "iris", "moss", "paper"];
    var theme = themes.indexOf(saved.theme) >= 0 ? saved.theme : "graphite";
    var mode = saved.mode === "light" || saved.mode === "dark" ? saved.mode : "system";
    var resolved = mode === "system"
      ? (window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark")
      : mode;
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.mode = resolved;
    document.documentElement.dataset.modePreference = mode;
  } catch (_) {}
})();
