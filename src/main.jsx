import React from "react";
import { createRoot } from "react-dom/client";
import TrainingLog from "./App.jsx";

createRoot(document.getElementById("root")).render(<TrainingLog />);

if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}
