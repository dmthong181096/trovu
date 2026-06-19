/** @module CallHandler */
import Env from "./Env";
import GitLogger from "./GitLogger";
import ShortcutFinder from "./ShortcutFinder";
import UrlProcessor from "./UrlProcessor";
import type { EnvLike, RedirectResponse, Shortcut } from "../types";

/** Handle a call. */

export default class CallHandler {
  /**
   * The 'main' function of this class.
   */
  static async handleCall() {
    const targetDomain = document.querySelector<HTMLElement>("#target-domain");
    if (!targetDomain) {
      throw new Error('Missing element "#target-domain".');
    }
    targetDomain.textContent = "";

    const env = new Env({ context: "process" });
    const params = Env.getParamsFromUrl();
    await env.populate(params);
    new GitLogger(env.gitInfo).logVersion();

    if (env.debug) {
      env.logger.showLog();
    }

    let redirectUrl: string;

    const response = this.getRedirectResponse(env);

    if (response.status === "found") {
      redirectUrl = response.redirectUrl as string;
    } else {
      redirectUrl = this.getRedirectUrlToHome(env, response);
    }

    targetDomain.textContent = typeof response.redirectUrl === "string" ? response.redirectUrl : "";

    env.logger.info("Redirect to:   " + redirectUrl);

    if (env.debug) {
      return;
    }

    if (env.isRunningStandalone() && response.status === "found") {
      this.openExternalUrlInStandalone(redirectUrl);
      return;
    }

    window.location.replace(redirectUrl);
  }

  static getBrowserPackage(userAgent: string): string | null {
    if (/comet/i.test(userAgent)) {
      return "ai.perplexity.comet";
    }
    if (/samsungbrowser/i.test(userAgent)) {
      return "com.sec.android.app.sbrowser";
    }
    if (/firefox|fennec/i.test(userAgent)) {
      return "org.mozilla.firefox";
    }
    if (/opera|opr/i.test(userAgent)) {
      return "com.opera.browser";
    }
    if (/brave/i.test(userAgent)) {
      return "com.brave.browser";
    }
    if (/edge/i.test(userAgent)) {
      return "com.microsoft.emmx";
    }
    if (/vivaldi/i.test(userAgent)) {
      return "com.vivaldi.browser";
    }
    if (/duckduckgo/i.test(userAgent)) {
      return "com.duckduckgo.mobile.android";
    }
    if (/chrome|chromium/i.test(userAgent)) {
      return "com.android.chrome";
    }
    return null;
  }

  /**
   * Navigate to a URL.
   *
   * For `intent:` URLs (used on Android to escape the PWA shell and open the
   * system browser), we synthesize and click a hidden anchor instead of
   * assigning `window.location.href`. From a standalone PWA, Chrome intercepts
   * a location change to an `intent:` URL and reuses the Chrome Custom Tab
   * (CCT) surface — the thin "custom bar" that requires a tap to reach the
   * real browser. Per Chrome's docs, an intent will only launch an external
   * app when initiated from a user gesture; an anchor click counts as one,
   * whereas a bare `location.href =` assignment after async work does not.
   * This routes the intent through Chrome's normal browser launch path so the
   * `package` parameter resolves to the full browser instead of the Custom Tab.
   */
  static navigate(url: string) {
    if (/^intent:/i.test(url)) {
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.rel = "noopener";
      anchor.style.display = "none";
      document.body.appendChild(anchor);
      anchor.click();
      window.setTimeout(() => anchor.remove(), 0);
      return;
    }
    window.location.href = url;
  }

  /**
   * Open an external URL from standalone PWA mode in the system browser when possible.
   *
   * Android uses an intent URL. iOS 17+ can use the undocumented x-safari-https/http
   * scheme; window.open alone opens the PWA in-app browser without Safari UI.
   *
   * @return {boolean} True if navigation was handled here.
   */
  static openExternalUrlInStandalone(redirectUrl: string, newWindow: Window | null = null): boolean {
    const isAndroid = /android/i.test(navigator.userAgent);
    const isIOS =
      /iPad|iPhone|iPod/i.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

    if (isAndroid) {
      try {
        const targetUrl = new URL(redirectUrl);
        const scheme = targetUrl.protocol.replace(/:$/, "");
        if (scheme === "https" || scheme === "http") {
          const rest = redirectUrl.substring(targetUrl.protocol.length + 2);
          const pkg = this.getBrowserPackage(navigator.userAgent);

          // Target the active browser's package explicitly so the intent
          // resolves to that browser rather than staying inside the PWA shell.
          // We deliberately do NOT set `component`: Chrome strips it from
          // untrusted web intents for security, and leaving `package` alone
          // gives the most reliable resolution. The real key to escaping the
          // Chrome Custom Tab ("custom bar") is that this intent is dispatched
          // via an anchor click (see `navigate()`), which preserves the user
          // gesture that Chrome requires to launch the full browser app.
          let intentParams = ";launchFlags=0x10000000";
          if (pkg) {
            intentParams += `;package=${pkg}`;
          }

          const fallbackUrlParam = `;S.browser_fallback_url=${encodeURIComponent(redirectUrl)}`;
          const intentUrl = `intent://${rest}#Intent;scheme=${scheme};action=android.intent.action.VIEW;category=android.intent.category.BROWSABLE${intentParams}${fallbackUrlParam};end`;

          this.navigate(intentUrl);
          return true;
        }
        this.navigate(redirectUrl);
        return true;
      } catch {
        return false;
      }
    }

    if (isIOS) {
      try {
        const targetUrl = new URL(redirectUrl);
        const protocol = targetUrl.protocol.replace(/:$/, "");
        if (protocol === "https" || protocol === "http") {
          const safariUrl = redirectUrl.replace(/^(https?):/, "x-safari-$1:");
          this.navigate(safariUrl);
          return true;
        }
        this.navigate(redirectUrl);
        return true;
      } catch {
        return false;
      }
    }

    if (newWindow) {
      newWindow.location.href = redirectUrl;
      return true;
    }

    window.open(redirectUrl, "_blank");
    return true;
  }

  /**
   * Given the environment, get a response object, incl. redirect URL.
   *
   * @param {object} env        - The environment.
   *
   * @return {object} response  - Contains redirect URL, status.
   */
  static getRedirectResponse(env: EnvLike): RedirectResponse {
    if (env.reload && !env.query) {
      return { status: "reloaded" };
    }

    if (!env.query) {
      return { status: "not_found", redirectUrl: false };
    }

    const shortcut = ShortcutFinder.findShortcut(env);

    if (!shortcut) {
      return { status: "not_found" };
    }

    if (shortcut.deprecated) {
      return {
        status: "deprecated",
        alternative: this.getAlternative(shortcut, env),
      };
    }

    if (shortcut.removed) {
      return {
        status: "removed",
        key: shortcut.key,
      };
    }

    if (!shortcut.reachable) {
      return {
        status: "not_reachable",
        namespace: shortcut.namespace,
      };
    }

    let redirectUrl = shortcut.url || "";

    env.logger.info("Used template: " + redirectUrl);

    redirectUrl = UrlProcessor.replaceVariables(redirectUrl, {
      language: env.language,
      country: env.country,
    });
    redirectUrl = UrlProcessor.replaceArguments(redirectUrl, env.args, env);

    if (!this.isSafeRedirectUrl(redirectUrl)) {
      return {
        status: "suspicious",
        redirectUrl,
      };
    }

    return {
      status: "found",
      redirectUrl,
    };
  }

  static getAlternative(shortcut: Shortcut, env: Pick<EnvLike, "args">): string {
    let alternative = shortcut.deprecated.alternative.query;
    for (const i in env.args) {
      alternative = alternative.replace("<" + (parseInt(i) + 1) + ">", env.args[i]);
    }
    return alternative;
  }

  static isSafeRedirectUrl(redirectUrl: string): boolean {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(redirectUrl);
    } catch {
      return false;
    }
    return ["http:", "https:", "mailto:"].includes(parsedUrl.protocol);
  }

  /**
   * Redirect in case a shortcut was not found.
   *
   * @param {string} status       - The status of the call.
   *
   * @return {string} redirectUrl - Redirect URL to the homepage, with parameters.
   */
  static getRedirectUrlToHome(env: Pick<Env, "buildUrlParamStr">, response: RedirectResponse): string {
    const params = Env.getParamsFromUrl();
    delete params.query;
    for (const property of ["alternative", "key", "namespace", "status"]) {
      if (response[property]) {
        params[property] = response[property];
      }
    }
    const paramStr = env.buildUrlParamStr(params);
    const redirectUrl = "../index.html#" + paramStr;
    return redirectUrl;
  }
}
