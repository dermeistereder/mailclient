import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import MessageWindow from "./MessageWindow";
import "./styles.css";

// Eigene Mail-Fenster werden mit ?message=<id> geöffnet
const messageId = Number(new URLSearchParams(window.location.search).get("message"));

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>{messageId > 0 ? <MessageWindow id={messageId} /> : <App />}</React.StrictMode>,
);
