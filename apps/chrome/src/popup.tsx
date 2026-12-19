import { mount } from "./shared";

async function openSidePanel() {
  const win = await chrome.windows.getCurrent();
  if (win.id !== undefined) await chrome.sidePanel.open({ windowId: win.id });
  window.close();
}

mount("popup", <button onClick={openSidePanel} class="kb-icon-btn kb-pin" title="Keep Kickboard open beside the page">⇥ Pin</button>);
