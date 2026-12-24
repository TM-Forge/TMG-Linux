// Owner: Time And Time Studio

#ifndef TMA_BROWSER_TMA_SPOTIFY_LOGIN_FILTER_H_
#define TMA_BROWSER_TMA_SPOTIFY_LOGIN_FILTER_H_

#include "base/memory/weak_ptr.h"
#include "content/public/browser/web_contents_observer.h"

namespace content {
class NavigationHandle;
class WebContents;
}  // namespace content

namespace tma {

// Hides Spotify social sign-in choices and sign-up links on the
// embedded login page. The email/password form and Spotify OAuth flow remain
// available. This is deliberately limited to accounts.spotify.com.
class TmaSpotifyLoginFilter : public content::WebContentsObserver {
 public:
  explicit TmaSpotifyLoginFilter(content::WebContents* web_contents);
  TmaSpotifyLoginFilter(const TmaSpotifyLoginFilter&) = delete;
  TmaSpotifyLoginFilter& operator=(const TmaSpotifyLoginFilter&) = delete;
  ~TmaSpotifyLoginFilter() override;

  void DidFinishNavigation(
      content::NavigationHandle* navigation_handle) override;

 private:
  base::WeakPtr<content::WebContents> opener_;
  bool is_spotify_login_flow_ = false;
};

}  // namespace tma

#endif  // TMA_BROWSER_TMA_SPOTIFY_LOGIN_FILTER_H_
