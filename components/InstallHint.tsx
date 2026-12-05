"use client";

import { useEffect, useState } from "react";

type BeforeInstall = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

function standalone(): boolean {
  if (typeof window === "undefined") return false;
  const ios = (navigator as Navigator & { standalone?: boolean }).standalone;
  return window.matchMedia("(display-mode: standalone)").matches || ios === true;
}

export function InstallHint() {
  const [hidden, setHidden] = useState(true);
  const [ios, setIos] = useState(false);
  const [promptEvent, setPromptEvent] = useState<BeforeInstall | null>(null);

  useEffect(() => {
    if (standalone()) return;
    if (localStorage.getItem("ies-install-hide") === "1") return;
    const apple = /iphone|ipad|ipod/i.test(navigator.userAgent);
    setIos(apple);
    setHidden(false);
    const onPrompt = (event: Event) => {
      event.preventDefault();
      setPromptEvent(event as BeforeInstall);
      setHidden(false);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    return () => window.removeEventListener("beforeinstallprompt", onPrompt);
  }, []);

  if (hidden) return null;

  return (
    <div className="bg-sun text-ink px-4 py-3 safe-top" data-testid="install-hint">
      <div className="flex items-start gap-3 max-w-lg mx-auto">
        <div className="flex-1">
          <p className="font-bold leading-tight">Install on your phone</p>
          {promptEvent ? (
            <p className="text-sm mt-1">Add Infinity Test to your home screen. It opens full screen, like any other app.</p>
          ) : ios ? (
            <p className="text-sm mt-1">On iPhone: tap Share, then Add to Home Screen. The camera still works from the icon.</p>
          ) : (
            <p className="text-sm mt-1">In Chrome: tap Install app, or the menu, then Install app.</p>
          )}
        </div>
        <div className="flex flex-col gap-2">
          {promptEvent && (
            <button
              type="button"
              className="tap bg-ink text-sun font-bold px-3 rounded-lg"
              onClick={async () => {
                await promptEvent.prompt();
                setHidden(true);
              }}
            >
              Install app
            </button>
          )}
          <button
            type="button"
            className="text-sm underline font-bold"
            onClick={() => {
              localStorage.setItem("ies-install-hide", "1");
              setHidden(true);
            }}
          >
            Not now
          </button>
        </div>
      </div>
    </div>
  );
}
