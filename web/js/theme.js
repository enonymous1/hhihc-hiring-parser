// Light / Dark / Auto theme. Loaded in <head> (blocking) so the right
// theme applies before first paint. Only the theme *mode* is stored,
// in localStorage; candidate data is never stored here.
(function () {
  var KEY = "hhihc-hiring-board-theme";
  var media = window.matchMedia("(prefers-color-scheme: dark)");

  function storedMode() {
    try {
      var value = window.localStorage.getItem(KEY);
      return value === "light" || value === "dark" || value === "auto" ? value : "auto";
    } catch (err) {
      return "auto";
    }
  }

  function resolve(mode) {
    return mode === "auto" ? (media.matches ? "dark" : "light") : mode;
  }

  function apply() {
    var mode = storedMode();
    document.documentElement.dataset.themeMode = mode;
    document.documentElement.dataset.theme = resolve(mode);
  }

  window.__hiringBoardTheme = {
    getMode: storedMode,
    setMode: function (mode) {
      try {
        window.localStorage.setItem(KEY, mode);
      } catch (err) {
        /* storage unavailable: theme still applies for this visit */
      }
      apply();
    },
  };

  media.addEventListener("change", function () {
    if (storedMode() === "auto") apply();
  });

  apply();
})();
