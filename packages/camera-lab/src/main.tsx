import "./index.css";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./App";
import { applyThemeAttribute, parseUrlHash } from "./urlState";

const initialState = parseUrlHash(window.location.hash);
applyThemeAttribute(initialState.theme ?? "dark", false);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App initialState={initialState} />
  </StrictMode>,
);
