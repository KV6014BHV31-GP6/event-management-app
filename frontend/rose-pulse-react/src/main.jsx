import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import { createRuntime } from "./service.js";
import "./styles.css";
import ShellUpdate from "./pwa/ShellUpdate.jsx";

createRoot(document.getElementById("root")).render(
  <>
    <ShellUpdate />
    <App runtime={createRuntime()} />
  </>,
);
