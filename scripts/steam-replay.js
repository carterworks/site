// Paste into the console of store.steampowered.com/replay/<steamid64>/<year>, signed in.
// Saves only that year's yearinreview object, so nothing else on the page leaves the browser.
(() => {
  const config = document.querySelector("#application_config");
  const key = Object.keys(config?.dataset ?? {}).find((name) =>
    /^yearinreview_\d+_\d{4}$/.test(name),
  );
  if (!key)
    throw new Error("No Year in Review on this page: open it signed in");
  const raw = config.dataset[key];
  const data = typeof raw === "string" ? JSON.parse(raw) : raw;
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
  );
  const link = Object.assign(document.createElement("a"), {
    href: url,
    download: `steam-replay-${key.slice(key.lastIndexOf("_") + 1)}.json`,
  });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return data;
})();
