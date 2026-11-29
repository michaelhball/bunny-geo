package me.mhsb.geo;

import android.app.Activity;
import android.net.Uri;
import android.os.Bundle;
import androidx.browser.customtabs.CustomTabsIntent;

/** adb reverse connects this device-local address to the developer's server. */
public final class StudyActivity extends Activity {
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (state == null) {
            new CustomTabsIntent.Builder().build()
                .launchUrl(this, Uri.parse("http://127.0.0.1:4387/"));
        }
        finish();
    }
}
