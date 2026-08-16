import React from "react";
import { createRoot } from "react-dom/client";
import TrainingLog from "./App.jsx";

createRoot(document.getElementById("root")).render(<TrainingLog />);

/* ---------- service worker + update flow ----------
   A new deploy installs in the background; when it's ready we raise
   `sw-update-ready` and the app shows its "Update ready" banner.
   Tapping the banner messages the waiting worker, which takes over,
   and the controllerchange reload boots the new version. */

if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", async () => {
    try {
      const reg = await navigator.serviceWorker.register("./sw.js");

      const announce = (worker) => {
        if (!worker) return;
        window.dispatchEvent(new CustomEvent("sw-update-ready", { detail: worker }));
      };

      // an update already sitting there from a previous visit
      if (reg.waiting && navigator.serviceWorker.controller) announce(reg.waiting);

      reg.addEventListener("updatefound", () => {
        const nw = reg.installing;
        if (!nw) return;
        nw.addEventListener("statechange", () => {
          if (nw.state === "installed" && navigator.serviceWorker.controller) announce(nw);
        });
      });

      // iOS only re-checks the SW on cold launch; nudge it whenever
      // the app comes back to the foreground too
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") reg.update().catch(() => {});
      });

      let reloading = false;
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (reloading) return;
        reloading = true;
        location.reload();
      });
    } catch (e) {}
  });
}
