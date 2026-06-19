import CallHandler from "./CallHandler";
import Env from "./Env";
import ShortcutFinder from "./ShortcutFinder";
import { createLogger } from "../../../tests/createLogger";
import type { Shortcut } from "../types";

describe("CallHandler", () => {
  test("getAlternative", async () => {
    const shortcut = {
      deprecated: {
        alternative: {
          query: "gm b,<1>",
        },
      },
    };
    const env = {
      args: ["brandenburger tor"],
    };
    expect(CallHandler.getAlternative(shortcut, env)).toEqual("gm b,brandenburger tor");
  });
  test("getRedirectUrlToHome", async () => {
    Env.getUrlHash = () => {
      return "country=at&language=de&query=reload";
    };
    const response = {
      status: "reloaded",
    };
    expect(CallHandler.getRedirectUrlToHome(new Env(), response)).toStrictEqual(
      "../index.html#country=at&language=de&status=reloaded",
    );
  });
  test("getRedirectUrlToHome keeps the populated query over the stale URL query", async () => {
    Env.getUrlHash = () => {
      return "country=gb&language=de&query=google&status=not_found";
    };
    const response = {
      status: "not_found",
    };
    expect(CallHandler.getRedirectUrlToHome(new Env({ query: "wikipedia" }), response)).toStrictEqual(
      "../index.html#country=gb&language=de&query=wikipedia&status=not_found",
    );
  });
  test("isSafeRedirectUrl allows http, https and mailto", () => {
    expect(CallHandler.isSafeRedirectUrl("http://example.com")).toBe(true);
    expect(CallHandler.isSafeRedirectUrl("https://example.com")).toBe(true);
    expect(CallHandler.isSafeRedirectUrl("mailto:test@example.com")).toBe(true);
  });
  test("isSafeRedirectUrl blocks unsupported protocols", () => {
    expect(CallHandler.isSafeRedirectUrl("javascript:alert(1)")).toBe(false);
  });
  test("isSafeRedirectUrl blocks unparseable URLs", () => {
    expect(CallHandler.isSafeRedirectUrl("not a url")).toBe(false);
  });
  test("getRedirectResponse returns suspicious for blocked redirect URLs", () => {
    const shortcutSpy = jest.spyOn(ShortcutFinder, "findShortcut").mockReturnValue({
      url: "javascript:alert(1)",
      reachable: true,
    } as Shortcut);
    const env = {
      query: "evil",
      args: [],
      language: "en",
      country: "us",
      logger: createLogger(),
    };

    expect(CallHandler.getRedirectResponse(env)).toMatchObject({
      status: "suspicious",
      redirectUrl: "javascript:alert(1)",
    });

    shortcutSpy.mockRestore();
  });
  describe("getBrowserPackage", () => {
    test("detects Chrome", () => {
      const ua =
        "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";
      expect(CallHandler.getBrowserPackage(ua)).toBe("com.android.chrome");
    });
    test("detects Firefox", () => {
      const ua = "Mozilla/5.0 (Android 10; Mobile; rv:120.0) Gecko/120.0 Firefox/120.0";
      expect(CallHandler.getBrowserPackage(ua)).toBe("org.mozilla.firefox");
    });
    test("detects Samsung Internet", () => {
      const ua =
        "Mozilla/5.0 (Linux; Android 10; SAMSUNG SM-G960F) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/15.0 Chrome/90.0.4430.210 Mobile Safari/537.36";
      expect(CallHandler.getBrowserPackage(ua)).toBe("com.sec.android.app.sbrowser");
    });
    test("returns null for unknown user agent", () => {
      expect(CallHandler.getBrowserPackage("some random agent")).toBeNull();
    });
  });

  describe("openExternalUrlInStandalone", () => {
    let originalUserAgent: string;
    let originalPlatform: string;
    let originalMaxTouchPoints: number;
    let navigateSpy: jest.SpyInstance;
    let openSpy: jest.SpyInstance;

    beforeAll(() => {
      originalUserAgent = navigator.userAgent;
      originalPlatform = navigator.platform;
      originalMaxTouchPoints = navigator.maxTouchPoints;
    });

    beforeEach(() => {
      navigateSpy = jest.spyOn(CallHandler, "navigate").mockImplementation(() => {});
      openSpy = jest.spyOn(window, "open").mockImplementation(() => null);
    });

    afterEach(() => {
      Object.defineProperty(navigator, "userAgent", {
        value: originalUserAgent,
        writable: true,
        configurable: true,
      });
      Object.defineProperty(navigator, "platform", {
        value: originalPlatform,
        writable: true,
        configurable: true,
      });
      Object.defineProperty(navigator, "maxTouchPoints", {
        value: originalMaxTouchPoints,
        writable: true,
        configurable: true,
      });
      jest.restoreAllMocks();
    });

    test("Android Chrome user agent triggers intent with launchFlags via navigate", () => {
      Object.defineProperty(navigator, "userAgent", {
        value: "Mozilla/5.0 (Linux; Android 10; SM-G960F) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36",
        writable: true,
        configurable: true,
      });

      const handled = CallHandler.openExternalUrlInStandalone("https://www.google.com/search?q=test");
      expect(handled).toBe(true);
      expect(navigateSpy).toHaveBeenCalledWith(
        expect.stringContaining("intent://www.google.com/search?q=test#Intent;scheme=https;action=android.intent.action.VIEW;category=android.intent.category.BROWSABLE;launchFlags=0x10000000;package=com.android.chrome;S.browser_fallback_url=https%3A%2F%2Fwww.google.com%2Fsearch%3Fq%3Dtest;end")
      );
    });

    test("Android Firefox user agent triggers intent targeting firefox package with launchFlags", () => {
      Object.defineProperty(navigator, "userAgent", {
        value: "Mozilla/5.0 (Android 10; Mobile; rv:120.0) Gecko/120.0 Firefox/120.0",
        writable: true,
        configurable: true,
      });

      const handled = CallHandler.openExternalUrlInStandalone("https://www.google.com/search?q=test");
      expect(handled).toBe(true);
      expect(navigateSpy).toHaveBeenCalledWith(
        expect.stringContaining("intent://www.google.com/search?q=test#Intent;scheme=https;action=android.intent.action.VIEW;category=android.intent.category.BROWSABLE;launchFlags=0x10000000;package=org.mozilla.firefox;S.browser_fallback_url=https%3A%2F%2Fwww.google.com%2Fsearch%3Fq%3Dtest;end")
      );
    });

    test("Android Comet user agent triggers intent targeting perplexity comet package with launchFlags", () => {
      Object.defineProperty(navigator, "userAgent", {
        value: "Mozilla/5.0 (Linux; Android 10; Comet/1.0)",
        writable: true,
        configurable: true,
      });

      const handled = CallHandler.openExternalUrlInStandalone("https://www.google.com/search?q=test");
      expect(handled).toBe(true);
      expect(navigateSpy).toHaveBeenCalledWith(
        expect.stringContaining("intent://www.google.com/search?q=test#Intent;scheme=https;action=android.intent.action.VIEW;category=android.intent.category.BROWSABLE;launchFlags=0x10000000;package=ai.perplexity.comet;S.browser_fallback_url=https%3A%2F%2Fwww.google.com%2Fsearch%3Fq%3Dtest;end")
      );
    });

    test("Android Samsung Internet user agent triggers standard intent with launchFlags via navigate", () => {
      Object.defineProperty(navigator, "userAgent", {
        value: "Mozilla/5.0 (Linux; Android 10; SAMSUNG SM-G960F) AppleWebKit/537.36 SamsungBrowser/15.0 Chrome/90.0.4430.210 Mobile Safari/537.36",
        writable: true,
        configurable: true,
      });

      const handled = CallHandler.openExternalUrlInStandalone("https://www.google.com/search?q=test");
      expect(handled).toBe(true);
      expect(navigateSpy).toHaveBeenCalledWith(
        expect.stringContaining("intent://www.google.com/search?q=test#Intent;scheme=https;action=android.intent.action.VIEW;category=android.intent.category.BROWSABLE;launchFlags=0x10000000;package=com.sec.android.app.sbrowser;S.browser_fallback_url=https%3A%2F%2Fwww.google.com%2Fsearch%3Fq%3Dtest;end")
      );
    });

    test("iOS user agent triggers safari redirect via navigate", () => {
      Object.defineProperty(navigator, "userAgent", {
        value: "Mozilla/5.0 (iPhone; CPU iPhone OS 15_0 like Mac OS X) AppleWebKit/605.1.15",
        writable: true,
        configurable: true,
      });

      const handled = CallHandler.openExternalUrlInStandalone("https://www.google.com/search?q=test");
      expect(handled).toBe(true);
      expect(navigateSpy).toHaveBeenCalledWith("x-safari-https://www.google.com/search?q=test");
    });

    test("Desktop standalone uses window.open if no newWindow provided", () => {
      Object.defineProperty(navigator, "userAgent", {
        value: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        writable: true,
        configurable: true,
      });

      const handled = CallHandler.openExternalUrlInStandalone("https://www.google.com/search?q=test");
      expect(handled).toBe(true);
      expect(openSpy).toHaveBeenCalledWith("https://www.google.com/search?q=test", "_blank");
    });

    test("Desktop standalone uses provided newWindow instead of window.open", () => {
      Object.defineProperty(navigator, "userAgent", {
        value: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        writable: true,
        configurable: true,
      });

      const mockWindow = {
        location: {
          href: ""
        }
      } as unknown as Window;

      const handled = CallHandler.openExternalUrlInStandalone("https://www.google.com/search?q=test", mockWindow);
      expect(handled).toBe(true);
      expect(openSpy).not.toHaveBeenCalled();
      expect(mockWindow.location.href).toBe("https://www.google.com/search?q=test");
    });
  });

  describe("navigate", () => {
    let createdAnchors: any[];

    beforeEach(() => {
      createdAnchors = [];

      jest.spyOn(document, "createElement").mockImplementation((tagName: string) => {
        if (tagName.toLowerCase() === "a") {
          const anchor: any = {
            tagName: "A",
            href: "",
            rel: "",
            style: { display: "" },
            click: jest.fn(),
          };
          createdAnchors.push(anchor);
          return anchor;
        }
        return { setAttribute() {} } as any;
      });
      jest.spyOn(document.body, "appendChild").mockImplementation(() => null as any);
      jest.spyOn(document.body, "removeChild").mockImplementation(() => null as any);
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    test("intent: URL is dispatched via a hidden anchor click (preserves user gesture)", () => {
      const intentUrl =
        "intent://example.com#Intent;scheme=https;package=com.android.chrome;launchFlags=0x10000000;end";

      CallHandler.navigate(intentUrl);

      expect(createdAnchors.length).toBe(1);
      const anchor = createdAnchors[0];
      expect(anchor.href).toBe(intentUrl);
      expect(anchor.rel).toBe("noopener");
      expect(anchor.style.display).toBe("none");
      expect(anchor.click).toHaveBeenCalledTimes(1);
      // The anchor is appended so the click is part of the document.
      expect(document.body.appendChild).toHaveBeenCalledWith(anchor);
    });

    test("non-intent URL does not synthesize an anchor", () => {
      // jsdom throws when assigning a cross-origin location.href; swallow it.
      try {
        CallHandler.navigate("https://example.com/page");
      } catch {
        // Expected in jsdom; the assertion below is what matters.
      }
      // The anchor path must NOT have been taken for a normal https URL.
      expect(createdAnchors.length).toBe(0);
    });
  });
});
