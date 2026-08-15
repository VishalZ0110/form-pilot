const fillBtn = document.getElementById("fill") as HTMLButtonElement;
const statusEl = document.getElementById("status") as HTMLParagraphElement;
const optionsLink = document.getElementById("options") as HTMLAnchorElement;

function setState(state: "idle" | "working" | "error", message: string): void {
  if (state === "working") {
    fillBtn.disabled = true;
    fillBtn.classList.add("is-loading");
    fillBtn.querySelector(".btn-label")?.replaceChildren("Filling…");
    statusEl.textContent = "Contacting the page. A loading indicator will appear there, then the review panel opens.";
    statusEl.className = "status-info";
  } else if (state === "error") {
    fillBtn.disabled = true;
    fillBtn.querySelector(".btn-label")?.replaceChildren("Fill this form");
    statusEl.textContent = message;
    statusEl.className = "status-error";
  } else {
    fillBtn.disabled = false;
    fillBtn.querySelector(".btn-label")?.replaceChildren("Fill this form");
  }
}

fillBtn?.addEventListener("click", async () => {
  setState("working", "");
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) throw new Error("No active tab to fill.");
    // Fire the fill request; the page shows its own loading indicator and then
    // opens the review panel. We keep the popup open so the user gets feedback.
    const resp = await chrome.tabs.sendMessage(tab.id, { type: "START_FILL" });
    if (resp && (resp as { ok?: boolean }).ok === false) {
      const err = (resp as { error?: string }).error;
      setState("error", err || "The page could not be filled.");
      return;
    }
    // Success: the page now shows the review panel (or a message if there was
    // nothing to fill). Keep the popup open briefly to confirm it was sent.
    statusEl.textContent = "Sent. The review panel is now on the page.";
    statusEl.className = "status-ok";
  } catch (e) {
    const msg = (e as Error).message;
    setState(
      "error",
      msg.includes("Receiving end does not exist")
        ? "Open a page with a form and try again."
        : msg
    );
    return;
  }
  // Give the user a moment to see the confirmation, then close.
  setTimeout(() => window.close(), 1200);
});

optionsLink?.addEventListener("click", (e) => {
  e.preventDefault();
  chrome.runtime.openOptionsPage();
});
