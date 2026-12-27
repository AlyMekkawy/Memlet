import React from "react";
import ReactDOM from "react-dom/client";
import "@fontsource/alegreya/400.css";
import "@fontsource/alegreya/400-italic.css";
import "@fontsource/alegreya/500.css";
import "@fontsource/alegreya/700.css";
import "@fontsource/atkinson-hyperlegible/400.css";
import "@fontsource/atkinson-hyperlegible/400-italic.css";
import "@fontsource/atkinson-hyperlegible/700.css";
import "@fontsource/bricolage-grotesque/400.css";
import "@fontsource/bricolage-grotesque/700.css";
import "@fontsource/bricolage-grotesque/800.css";
import "@fontsource/montserrat/400.css";
import "@fontsource/montserrat/500.css";
import "@fontsource/montserrat/700.css";
import "@fontsource/outfit/400.css";
import "@fontsource/outfit/500.css";
import "@fontsource/outfit/700.css";
import "./styles/tokens.css";
import "./styles/bundle.css";
import "./styles/app.css";
import "./styles/map.css";
import "./styles/inkblot.css";
import "./styles/stub.css";
import "./styles/threads.css";
import App from "./App";
import { onCloseRequested, poppedOut } from "./api/entries";
import Crash from "./components/Crash";
import PopOut from "./pages/PopOut";
import { saveThenClose } from "./state/autosave";
import { closeMain } from "./state/jobs";

const popout = poppedOut();
onCloseRequested(() => void (popout ? saveThenClose() : closeMain()));

const FIELD = `[contenteditable="true"], :is(textarea, input:not([type]), input[type="text"], input[type="search"]):not([readonly], :disabled)`;
const inField = (target: EventTarget | null) => target instanceof Element && target.closest(FIELD) !== null;
const refused = ({ dataTransfer, target }: DragEvent) =>
  dataTransfer?.types.includes("Files") || (dataTransfer?.types.includes("text/uri-list") && !inField(target));

window.addEventListener("contextmenu", (e) => {
  if (!inField(e.target)) e.preventDefault();
});

for (const type of ["dragover", "drop"] as const) {
  window.addEventListener(
    type,
    (e) => {
      if (!e.dataTransfer || !refused(e)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = "none";
    },
    true,
  );
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <Crash onReload={() => window.location.reload()}>{popout ? <PopOut id={popout} /> : <App />}</Crash>
  </React.StrictMode>,
);
