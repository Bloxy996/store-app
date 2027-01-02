package com.bloxy996.storesparks

import android.app.Activity
import android.app.PendingIntent
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.widget.Toast
import androidx.browser.customtabs.CustomTabsIntent

// ---------------------------------------------------------------------------
// The web capture sheet (Find, edit, screenshots), reached from the
// floating panel's More button and the home-screen widget's spark rows. Invisible itself: it opens the PWA's
// capture form (`?embed=spark`) as a *partial Custom Tab* — a Chrome
// bottom sheet drawn over whatever app you're in. A Custom Tab shares
// Chrome's cookies and storage, so it's already signed in with your vault
// chosen, and it's the real form (a WebView couldn't sign in: Google blocks
// OAuth in embedded WebViews). Browsers without partial-tab support show
// the same page full-screen instead (min. height is 50%; Chrome 107+).
//
// The page talks back through storesparks:// links (declared in the
// manifest, this activity is singleTask so they land in onNewIntent):
//   storesparks://done  -> close the sheet
//   storesparks://open  -> open the full PWA, close the sheet
//   storesparks://link?key=..&api=..&state=..  -> the key for the native panel's
//       saves (SparkQueue.link), sent by the page's "Link phone" button
// Closing the tab with its own X/back lands in onResume, which also closes
// this (otherwise-blank) activity.
// ---------------------------------------------------------------------------
class SparkCaptureActivity : Activity() {

    private var tabLaunched = false
    private var tabPaused = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        route(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        route(intent)
    }

    override fun onPause() {
        super.onPause()
        if (tabLaunched) tabPaused = true
    }

    override fun onResume() {
        super.onResume()
        if (tabLaunched && tabPaused) finish()
    }

    private fun route(intent: Intent) {
        when (intent.data?.host) {
            "done" -> finish()
            "open" -> {
                withAppUrl { site ->
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(site)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                    finish()
                }
            }
            "link" -> {
                val linked = SparkQueue.link(this, intent.data?.getQueryParameter("key"), intent.data?.getQueryParameter("api"), intent.data?.getQueryParameter("state"))
                Toast.makeText(this, if (linked) R.string.link_done else R.string.link_failed, Toast.LENGTH_LONG).show()
                if (linked) startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP))
                finish()
            }
            else -> withAppUrl { site -> if (!isFinishing) launchSheet(site) }
        }
    }

    private fun launchSheet(site: String) {
        val openApp = PendingIntent.getActivity(
            this,
            1,
            Intent(this, SparkCaptureActivity::class.java).setData(Uri.parse("storesparks://open")),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        val tab = CustomTabsIntent.Builder()
            .setInitialActivityHeightPx((resources.displayMetrics.heightPixels * 0.65).toInt(), CustomTabsIntent.ACTIVITY_HEIGHT_ADJUSTABLE)
            .setToolbarCornerRadiusDp(16)
            .setShareState(CustomTabsIntent.SHARE_STATE_OFF)
            .setUrlBarHidingEnabled(true)
            .addMenuItem(getString(R.string.open_full_app), openApp)
            .build()
        tabPaused = false
        tabLaunched = true
        // Chrome only honours the partial height when the tab is started with
        // startActivityForResult (or a bound session); launchUrl() would open
        // it full-screen. Results are unused — closing is handled in onResume.
        @Suppress("DEPRECATION")
        val mode = if (intent.getStringExtra("sheetMode") == "find") "&mode=find" else ""
        startActivityForResult(tab.intent.setData(Uri.parse("$site?embed=spark$mode")), 0)
    }
}
