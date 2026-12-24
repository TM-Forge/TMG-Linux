// Owner: Time And Time Studio

#include <string_view>

#include "tma/browser/tma_spotify_login_filter.h"

#include "base/functional/callback_helpers.h"
#include "base/strings/utf_string_conversions.h"
#include "content/public/browser/navigation_handle.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/web_contents.h"
#include "content/public/common/isolated_world_ids.h"
#include "url/gurl.h"

namespace tma {
namespace {

constexpr char kHideSocialSignInOptions[] = R"JS(
(() => {
  const matchesProvider = /\b(google|facebook|apple)\b/i;
  const matchesSignup = /\b(sign[\s-]?up|create(?:\s+your)?\s+account)\b/i;
  const alreadyFiltered = 'data-tmg-social-login-hidden';
  const welcomeMarker = 'data-tmg-welcome-heading-hidden';

  function hideProviderButtons(root) {
    const candidates = root.querySelectorAll('button, a, [role="button"]');
    for (const candidate of candidates) {
      if (candidate.hasAttribute(alreadyFiltered)) continue;
      const label = [candidate.innerText, candidate.getAttribute('aria-label'),
        candidate.getAttribute('title')].filter(Boolean).join(' ');
      if (!matchesProvider.test(label) && !matchesSignup.test(label)) continue;

      candidate.setAttribute(alreadyFiltered, '');
      candidate.style.setProperty('display', 'none', 'important');
      candidate.setAttribute('aria-hidden', 'true');
    }
  }

  function hideWelcomeBack(root) {
    const headings = root.querySelectorAll('h1, h2, [role="heading"]');
    for (const heading of headings) {
      if (heading.hasAttribute(welcomeMarker)) continue;
      const text = (heading.innerText || '').replace(/\s+/g, ' ').trim();
      if (!/^welcome back[.!]?$/i.test(text)) continue;
      heading.setAttribute(welcomeMarker, '');
      heading.style.setProperty('display', 'none', 'important');
      heading.setAttribute('aria-hidden', 'true');
    }
  }

  function filterLoginElements(root) {
    hideProviderButtons(root);
    hideWelcomeBack(root);
  }

  const root = document.documentElement;
  if (!root) return;

  const previousVisibility = root.style.getPropertyValue('visibility');
  const previousVisibilityPriority = root.style.getPropertyPriority('visibility');
  root.style.setProperty('visibility', 'hidden', 'important');
  root.dataset.tmgSocialLoginPending = 'true';

  // Fail open if filtering throws before the normal reveal timer is installed.
  window.setTimeout(() => {
    if (root.dataset.tmgSocialLoginPending === 'true') {
      root.style.removeProperty('visibility');
      delete root.dataset.tmgSocialLoginPending;
    }
  }, 2500);

  let domReady = document.readyState !== 'loading';
  let revealTimer = 0;
  let revealed = false;
  function revealPage() {
    if (revealed) return;
    revealed = true;
    hideProviderButtons(document);
    if (previousVisibility) {
      root.style.setProperty('visibility', previousVisibility,
        previousVisibilityPriority);
    } else {
      root.style.removeProperty('visibility');
    }
    delete root.dataset.tmgSocialLoginPending;
    root.dataset.tmgSocialLoginReady = 'true';
  }
  function scheduleReveal() {
    if (!domReady || revealed) return;
    window.clearTimeout(revealTimer);
    revealTimer = window.setTimeout(revealPage, 300);
  }

  filterLoginElements(document);
  const observer = new MutationObserver(records => {
    for (const record of records) {
      if (record.type === 'childList') {
        for (const node of record.addedNodes) {
          if (node.nodeType === Node.TEXT_NODE) {
            filterLoginElements(node.parentElement || document);
            continue;
          }
          if (node.nodeType !== Node.ELEMENT_NODE) continue;
          if (node.matches('button, a, [role="button"]') &&
              !node.hasAttribute(alreadyFiltered)) {
            filterLoginElements(node.parentElement || document);
          } else {
            filterLoginElements(node);
          }
        }
      } else {
        const target = record.target.nodeType === Node.ELEMENT_NODE
          ? record.target : record.target.parentElement;
        if (target) filterLoginElements(target);
      }
    }
    scheduleReveal();
  });
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['aria-label', 'title', 'role']
  });
  if (domReady) {
    scheduleReveal();
  } else {
    document.addEventListener('DOMContentLoaded', () => {
      domReady = true;
      scheduleReveal();
    }, {once: true});
  }
  window.setTimeout(revealPage, 2500);
})()
)JS";

}  // namespace

TmaSpotifyLoginFilter::TmaSpotifyLoginFilter(
    content::WebContents* web_contents)
    : content::WebContentsObserver(web_contents) {
  content::WebContents* opener =
      web_contents->GetFirstWebContentsInLiveOriginalOpenerChain();
  if (opener) opener_ = opener->GetWeakPtr();
}

TmaSpotifyLoginFilter::~TmaSpotifyLoginFilter() {
  if (!is_spotify_login_flow_ || !opener_) return;

  content::RenderFrameHost* opener_frame = opener_->GetPrimaryMainFrame();
  if (!opener_frame) return;
  opener_frame->ExecuteJavaScriptInIsolatedWorld(
      base::UTF8ToUTF16(std::string_view(
          "document.dispatchEvent(new Event('tmg-spotify-login-cancelled', "
          "{bubbles: true}));")),
      base::DoNothing(), content::ISOLATED_WORLD_ID_CONTENT_END);
}

void TmaSpotifyLoginFilter::DidFinishNavigation(
    content::NavigationHandle* navigation_handle) {
  if (!navigation_handle->HasCommitted() ||
      !navigation_handle->IsInPrimaryMainFrame()) {
    return;
  }

  const GURL& url = navigation_handle->GetURL();
  if (url.path() == "/spotify-login.html" ||
      url.host() == "accounts.spotify.com") {
    is_spotify_login_flow_ = true;
  }

  if (url.host() != "accounts.spotify.com" ||
      (url.path().find("login") == std::string::npos &&
       url.path().find("authorize") == std::string::npos)) {
    return;
  }

  content::RenderFrameHost* frame = web_contents()->GetPrimaryMainFrame();
  if (!frame) return;
  frame->ExecuteJavaScriptInIsolatedWorld(
      base::UTF8ToUTF16(std::string_view(kHideSocialSignInOptions)),
      base::DoNothing(),
      content::ISOLATED_WORLD_ID_CONTENT_END);
}

}  // namespace tma
